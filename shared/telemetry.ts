// Actions of a learner as they travel from the browser to the visit journal. Pure functions
// only: the server trusts nothing and rebuilds every event through the same sanitizers the
// client composes with, so a malformed batch can never put free text into the journal.

/** Names of the events the journal understands. Anything else is dropped. */
export const TELEMETRY_EVENTS = [
  'session_start',
  'page_open',
  'quiz_right',
  'quiz_wrong',
  'check_run',
  'lesson_done',
  'book_open',
  'cabinet_open',
  'hint_open',
  'error_browser',
  'heartbeat',
  'leaving',
] as const;
export type TelemetryEventName = (typeof TELEMETRY_EVENTS)[number];

/** What a check came to; the only detail of `check_run`. */
export const CHECK_OUTCOMES = ['pass', 'fail', 'compile', 'service'] as const;
/** A mistake worth the teacher's eye: a check that did not pass, or a broken page. */
export const isMistakeEvent = (name: string, detail?: string): boolean =>
  name === 'error_browser' || (name === 'check_run' && /^(fail|compile)\b/.test(detail ?? ''));

/** Categories of browser errors; the message text never leaves the browser. */
export const ERROR_CATEGORIES = ['page', 'script', 'promise', 'resource'] as const;

/** One action of a visit. `detail` is a whitelisted token, never free text. */
export interface TelemetryEvent {
  seq: number;
  at: number;
  name: TelemetryEventName;
  bookId?: string;
  pageId?: string;
  detail?: string;
}

/** A visit as the client names it: an id of the tab's journal and a random ownership proof. */
export interface TelemetryBatch {
  sid: string;
  proof: string;
  entryPath?: string;
  activeSeconds?: number;
  events: TelemetryEvent[];
}

/** The visit as the client sent it, rebuilt: only well-formed events survive. */
export interface SanitizedBatch {
  sid: string;
  proof: string;
  entryPath: string;
  activeSeconds: number;
  events: TelemetryEvent[];
}

/** One visit of the journal, as stored and as the cabinet reads it. */
export interface WireVisit {
  id: string;
  startedAt: number;
  lastAt: number;
  activeSeconds: number;
  ip: string;
  sourceHost: string;
  entryPath: string;
  device: WireDevice;
  userId?: string;
  userName?: string;
  authAt?: number;
  automated: boolean;
  events: TelemetryEvent[];
  eventCount: number;
  errorCount: number;
  eventCounts: Partial<Record<TelemetryEventName, number>>;
}

export interface WireDevice {
  browser: string;
  os: string;
  deviceType: string;
  automation?: true;
}

/** A successful sign-in or registration, for the «Входы» table of the cabinet. */
export interface AccessEntry {
  userId: string;
  at: number;
  kind: 'login' | 'register';
  login: string;
  ip: string;
  device: WireDevice;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isVisitId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const token = (value: unknown, max: number): string =>
  typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value.slice(0, max) : '';

/** Page ids share the textbook id rules; a page of the cabinet (`ref-sv`) too. */
const pageId = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= 120 && /^[a-z0-9][a-z0-9_-]*$/i.test(value)
    ? value
    : undefined;

/** A detail survives only if it is a short token: `pass`, `compile`, `error.script`, and alike. */
const detail = (value: unknown): string | undefined => {
  const said = token(value, 64);
  return said ? said : undefined;
};

/** Rebuilds one event; an unknown name, a bad id or a missing sequence drops it. */
export function sanitizeEvent(raw: unknown, now: number): TelemetryEvent | null {
  if (!isRecord(raw)) return null;
  const name = raw.name;
  if (typeof name !== 'string' || !(TELEMETRY_EVENTS as readonly string[]).includes(name))
    return null;
  const seq = raw.seq;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || seq > 1_000_000) return null;
  const event: TelemetryEvent = {
    seq,
    at:
      typeof raw.at === 'number' && raw.at > 0 && raw.at <= now + 60_000 ? Math.floor(raw.at) : now,
    name: name as TelemetryEventName,
  };
  const book = pageId(raw.bookId);
  if (book) event.bookId = book;
  const page = pageId(raw.pageId);
  if (page) event.pageId = page;
  const said = detail(raw.detail);
  if (said) event.detail = said;
  return event;
}

export const MAX_EVENTS_PER_BATCH = 30;
export const MAX_EVENTS_PER_VISIT = 200;
export const MAX_VISITS = 1000;
export const RETENTION_DAYS = 7;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** Rebuilds a batch; an empty one is still returned so the visit's clock can move. */
export function sanitizeBatch(raw: unknown, now = Date.now()): SanitizedBatch | null {
  if (!isRecord(raw)) return null;
  if (!isVisitId(raw.sid) || !isVisitId(raw.proof)) return null;
  const events: TelemetryEvent[] = [];
  if (Array.isArray(raw.events))
    for (const item of raw.events.slice(0, MAX_EVENTS_PER_BATCH)) {
      const event = sanitizeEvent(item, now);
      if (event) events.push(event);
    }
  return {
    sid: raw.sid,
    proof: raw.proof,
    entryPath: typeof raw.entryPath === 'string' ? raw.entryPath.slice(0, 200) : '',
    activeSeconds:
      typeof raw.activeSeconds === 'number' && raw.activeSeconds >= 0 && raw.activeSeconds < 86_400
        ? Math.floor(raw.activeSeconds)
        : 0,
    events,
  };
}

/** The client claims a visit by proof; the journal keeps only the hash of it (server-side). */
export const visitProofHash = (
  sid: string,
  proof: string,
  sha256Hex: (text: string) => string,
): string => sha256Hex(`${sid}:${proof}`);
