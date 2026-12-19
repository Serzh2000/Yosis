// The collector of learner actions: one journal per browser tab, sent in batches. A visit is
// named by its id and a random proof; the server keeps only the hash of the proof, so a stolen
// journal file can not be reattached. Built after the Pioneer simulator's collector, lighter:
// no code snapshots, no device metrics, only what the teacher needs to follow a lesson.
import type { TelemetryBatch, TelemetryEvent, TelemetryEventName } from '../../../shared/telemetry';

export type { TelemetryEventName };

/** The browser asked not to be tracked: the collector stays silent. */
export const telemetryDeclined = (): boolean =>
  typeof navigator !== 'undefined' &&
  (navigator.doNotTrack === '1' ||
    (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true);

const MAX_QUEUED = 128;
const BATCH_SIZE = 30;
const DEBOUNCE_MS = 3_000;
const HEARTBEAT_MS = 30_000;

export interface TelemetrySend {
  (batch: TelemetryBatch, owner: string | null): Promise<void>;
}

const uuid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  )
    .join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/**
 * One journal per tab. Events queue in memory (they are not precious: a closed tab loses the
 * unsent tail), batches go every few seconds and on leaving the page.
 */
export class TelemetryQueue {
  private sid = uuid();
  private proof = uuid();
  private seq = 0;
  private queue: TelemetryEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private activeMs = 0;
  private activeSince =
    typeof document !== 'undefined' && document.visibilityState === 'visible' ? Date.now() : 0;
  private sending = false;
  private enabled = !telemetryDeclined();

  constructor(private send: TelemetrySend) {
    if (this.enabled) this.add('session_start', {});
    if (typeof document === 'undefined') return; // Tests run without a browser.
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onLeave);
    window.addEventListener('error', this.onError);
    window.addEventListener('unhandledrejection', this.onRejection);
    if (this.enabled) this.heartbeat = setInterval(() => this.add('heartbeat', {}), HEARTBEAT_MS);
  }

  /** The current claim of the visit, for the sign-in request that turns it into a named one. */
  get visit(): { sid: string; proof: string } {
    return { sid: this.sid, proof: this.proof };
  }

  add(
    name: TelemetryEventName,
    fields: { bookId?: string; pageId?: string; detail?: string } = {},
  ) {
    if (!this.enabled) return;
    this.trackActive();
    const event: TelemetryEvent = { seq: this.seq++, at: Date.now(), name, ...fields };
    // Heartbeats are the first to go when the queue is full.
    if (this.queue.length >= MAX_QUEUED) {
      const spare = this.queue.findIndex((item) => item.name === 'heartbeat');
      if (spare < 0) return;
      this.queue.splice(spare, 1);
    }
    this.queue.push(event);
    this.schedule();
  }

  private trackActive() {
    if (typeof document === 'undefined') return; // Tests run without a browser.
    if (document.visibilityState !== 'visible' || !this.activeSince) return;
    this.activeMs += Date.now() - this.activeSince;
    this.activeSince = Date.now();
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.activeSince = Date.now();
    else {
      this.trackActive();
      this.flushNow();
    }
  };

  private onLeave = () => {
    this.trackActive();
    this.add('leaving', {});
    this.flushNow();
  };

  // Only the kind of the failure: the message may carry what the learner typed.
  private onError = () => this.add('error_browser', { detail: 'script' });
  private onRejection = () => this.add('error_browser', { detail: 'promise' });

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flushNow(), DEBOUNCE_MS);
  }

  private async flushNow(): Promise<void> {
    clearTimeout(this.timer);
    if (this.sending || !this.enabled) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const events = this.queue.slice(0, BATCH_SIZE);
        this.queue = this.queue.slice(events.length);
        try {
          await this.send(this.batch(events), null);
        } catch {
          // The unsent tail is dropped silently: the journal is best effort.
          return;
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private batch(events: TelemetryEvent[]): TelemetryBatch {
    this.trackActive();
    return {
      sid: this.sid,
      proof: this.proof,
      entryPath: typeof location !== 'undefined' ? location.pathname : '',
      activeSeconds: Math.floor(this.activeMs / 1000),
      events,
    };
  }

  stop() {
    clearInterval(this.heartbeat);
    clearTimeout(this.timer);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
      window.removeEventListener('pagehide', this.onLeave);
      window.removeEventListener('error', this.onError);
      window.removeEventListener('unhandledrejection', this.onRejection);
    }
    this.enabled = false;
  }

  /** A new visit in the same tab: after a sign-out, so the next actions start a fresh journal. */
  restart() {
    this.sid = uuid();
    this.proof = uuid();
    this.seq = 0;
    this.activeMs = 0;
    this.queue = [];
    if (this.enabled) this.add('session_start', {});
  }
}
