// The journal of visits: one JSON file per visit, next to the accounts file. A visit records
// the actions of one tab — opened pages, quiz answers, checks, errors — for the teacher's
// cabinet. Guests and signed-in learners share the same store; a visit of a guest who signs in
// is linked to the account and becomes named. Built after the Pioneer simulator's journal.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic-write';
import type { WireDevice, WireVisit } from '../shared/telemetry';
import {
  MAX_EVENTS_PER_VISIT,
  MAX_VISITS,
  RETENTION_MS,
  visitProofHash,
  isMistakeEvent,
  type SanitizedBatch,
  type TelemetryEvent,
  type TelemetryEventName,
} from '../shared/telemetry';

const proofHash = (sid: string, token: string) =>
  visitProofHash(sid, token, (text) => createHash('sha256').update(text).digest('hex'));

interface StoredVisit {
  id: string;
  startedAt: number;
  lastAt: number;
  activeSeconds: number;
  ip: string;
  sourceHost: string;
  entryPath: string;
  device: WireDevice;
  /** Hash of the ownership proof; the proof itself never reaches the disk. */
  proofHash: string;
  userId?: string;
  authAt?: number;
  events: TelemetryEvent[];
  eventCount: number;
  errorCount: number;
  eventCounts: Partial<Record<TelemetryEventName, number>>;
}

/** Events that only say «the tab is alive»: the first to be evicted when the journal is full. */
const LOW_PRIORITY = new Set(['heartbeat', 'page_open']);
const PRIORITY = [
  'error_browser',
  'check_run',
  'quiz_wrong',
  'quiz_right',
  'lesson_done',
  'hint_open',
];
const OPENING_EVENTS = ['session_start', 'page_open', 'heartbeat', 'leaving'];

export interface VisitRecordOptions {
  ip: string;
  sourceHost: string;
  device: WireDevice;
  userId?: string;
  now?: number;
}

export interface VisitListOptions {
  kind: 'guest' | 'user';
  errorsOnly?: boolean;
  showAutomated?: boolean;
}

/**
 * A tab that never really acted: driven by automation, or a guest closed within five seconds
 * with nothing but the opening events. Kept on the disk, hidden from the lists and analytics.
 */
export const isAutomatedVisit = (
  visit: Pick<StoredVisit, 'userId' | 'activeSeconds' | 'events'>,
  device: WireDevice,
): boolean => {
  if (device.automation) return true;
  if (visit.userId) return false;
  if (visit.activeSeconds >= 5) return false;
  return visit.events.every((event) => OPENING_EVENTS.includes(event.name));
};

/** Keeps the journal within its limits: the rarest facts survive, the noise goes first. */
function keepEvents(events: TelemetryEvent[], limit = MAX_EVENTS_PER_VISIT): TelemetryEvent[] {
  if (events.length <= limit) return events;
  const rank = (event: TelemetryEvent) => {
    if (LOW_PRIORITY.has(event.name)) return 0;
    if (event.name === 'session_start') return PRIORITY.length + 1;
    const place = PRIORITY.indexOf(event.name);
    return place < 0 ? 1 : PRIORITY.length - place;
  };
  const sorted = [...events].sort((a, b) => rank(b) - rank(a) || b.seq - a.seq);
  return sorted.slice(0, limit).sort((a, b) => a.seq - b.seq);
}

export class TelemetryJournal {
  private visits = new Map<string, StoredVisit>();
  private restored = false;
  private ioFailedAt = 0;

  constructor(private directory: string) {}

  private file(id: string) {
    return path.join(this.directory, `${id}.json`);
  }

  /** Reads the directory once; a failure blocks writes for a minute instead of losing data. */
  private async ensureRestored(): Promise<void> {
    if (this.restored) return;
    const now = Date.now();
    if (this.ioFailedAt && now - this.ioFailedAt < 60_000)
      throw Object.assign(new Error('Журнал визитов недоступен, повторите позже.'), {
        status: 503,
      });
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      for (const name of await readdir(this.directory)) {
        if (!name.endsWith('.json')) continue;
        try {
          const visit = JSON.parse(await readFile(path.join(this.directory, name), 'utf8')) as
            StoredVisit | Record<string, unknown>;
          if (
            typeof (visit as StoredVisit).id === 'string' &&
            Array.isArray((visit as StoredVisit).events) &&
            typeof (visit as StoredVisit).startedAt === 'number'
          )
            this.visits.set((visit as StoredVisit).id, visit as StoredVisit);
        } catch {
          // A torn or legacy file is garbage: drop it and move on.
          await rm(path.join(this.directory, name), { force: true }).catch(() => {});
        }
      }
      await this.sweep(now);
      this.restored = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.restored = true;
        return;
      }
      this.ioFailedAt = now;
      throw error;
    }
  }

  private async sweep(now: number): Promise<void> {
    for (const [id, visit] of this.visits) {
      if (now - visit.startedAt > RETENTION_MS) {
        this.visits.delete(id);
        await rm(this.file(id), { force: true }).catch(() => {});
      }
    }
    // Both pools together share the cap; the oldest go first.
    const oldest = [...this.visits.values()].sort((a, b) => a.startedAt - b.startedAt);
    for (const visit of oldest.slice(0, Math.max(0, this.visits.size - MAX_VISITS))) {
      this.visits.delete(visit.id);
      await rm(this.file(visit.id), { force: true }).catch(() => {});
    }
  }

  private async save(visit: StoredVisit): Promise<void> {
    await atomicWrite(this.file(visit.id), JSON.stringify(visit));
  }

  /** Appends a sanitized batch; an unknown visit starts one. Returns the events accepted. */
  async record(batch: SanitizedBatch, options: VisitRecordOptions): Promise<number> {
    await this.ensureRestored();
    const now = options.now ?? Date.now();
    const proof = proofHash(batch.sid, batch.proof);
    let visit = this.visits.get(batch.sid);
    if (visit && visit.proofHash !== proof)
      throw Object.assign(new Error('Визит принадлежит другой вкладке.'), { status: 409 });
    if (!visit) {
      visit = {
        id: batch.sid,
        startedAt: now,
        lastAt: now,
        activeSeconds: 0,
        ip: options.ip,
        sourceHost: options.sourceHost,
        entryPath: batch.entryPath,
        device: options.device,
        proofHash: proof,
        userId: options.userId,
        authAt: options.userId ? now : undefined,
        events: [],
        eventCount: 0,
        errorCount: 0,
        eventCounts: {},
      };
      this.visits.set(visit.id, visit);
      await this.sweep(now);
    }
    let accepted = 0;
    for (const event of batch.events) {
      if (visit.events.some((have) => have.seq === event.seq)) continue;
      visit.events.push(event);
      visit.eventCount++;
      visit.eventCounts[event.name] = (visit.eventCounts[event.name] ?? 0) + 1;
      if (isMistakeEvent(event.name, event.detail)) visit.errorCount++;
      accepted++;
    }
    visit.events.sort((a, b) => a.seq - b.seq || a.at - b.at);
    visit.activeSeconds = Math.max(visit.activeSeconds, batch.activeSeconds);
    visit.lastAt = now;
    if (options.userId && !visit.userId) {
      visit.userId = options.userId;
      visit.authAt = now;
    }
    // The counters keep what the journal can no longer hold.
    visit.events = keepEvents(visit.events);
    await this.save(visit);
    return accepted;
  }

  /** A guest visit of a tab that signed in becomes named; the proof must still match. */
  async link(userId: string, sid: string, proof: string, now = Date.now()): Promise<void> {
    await this.ensureRestored();
    const visit = this.visits.get(sid);
    if (!visit || visit.userId) return;
    if (visit.proofHash !== proofHash(sid, proof)) return;
    visit.userId = userId;
    visit.authAt = now;
    await this.save(visit);
  }

  private present(visit: StoredVisit, loginOf?: (userId: string) => string | undefined): WireVisit {
    const shown: WireVisit = {
      id: visit.id,
      startedAt: visit.startedAt,
      lastAt: visit.lastAt,
      activeSeconds: visit.activeSeconds,
      ip: visit.ip,
      sourceHost: visit.sourceHost,
      entryPath: visit.entryPath,
      device: visit.device,
      automated: isAutomatedVisit(visit, visit.device),
      events: [...visit.events],
      eventCount: visit.eventCount,
      errorCount: visit.errorCount,
      eventCounts: { ...visit.eventCounts },
    };
    if (visit.userId) {
      shown.userId = visit.userId;
      shown.authAt = visit.authAt;
      shown.userName = loginOf?.(visit.userId);
    }
    return shown;
  }

  /** Visits for the cabinet; automated ones stay hidden unless asked for. */
  async list(
    options: VisitListOptions,
    loginOf: (userId: string) => string | undefined = () => undefined,
  ): Promise<WireVisit[]> {
    await this.ensureRestored();
    await this.sweep(Date.now());
    const out: WireVisit[] = [];
    for (const visit of this.visits.values()) {
      if ((options.kind === 'guest') === Boolean(visit.userId)) continue;
      if (isAutomatedVisit(visit, visit.device) && !options.showAutomated) continue;
      if (options.errorsOnly && visit.errorCount === 0) continue;
      out.push(this.present(visit, loginOf));
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
  }

  async get(
    id: string,
    loginOf?: (userId: string) => string | undefined,
  ): Promise<WireVisit | null> {
    await this.ensureRestored();
    const visit = this.visits.get(id);
    return visit ? this.present(visit, loginOf) : null;
  }

  /** Removes the journals of deleted accounts. */
  async forgetUser(userId: string): Promise<void> {
    for (const [id, visit] of [...this.visits.entries()])
      if (visit.userId === userId) {
        this.visits.delete(id);
        await rm(this.file(id), { force: true }).catch(() => {});
      }
  }
}
