import { ATTEMPT_CODE_MAX, ATTEMPT_DETAIL_MAX, attemptText } from '../../../shared/learn-attempt';
import { localStore, type KeyValueStore } from '../../lib/storage';
import { learnerScope } from '../progress';
import { api, type Attempt } from './api';

export type AttemptInput = Omit<Attempt, 'id' | 'at' | 'solved'>;
type QueuedAttempt = AttemptInput & { id: string };

export class AttemptQueue {
  private active = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending = new Map<string, QueuedAttempt>();
  private prefix: string;

  constructor(
    private owner: string,
    private send = api.attempt,
    private store: Pick<KeyValueStore, 'keys' | 'getItem' | 'setItem' | 'removeItem'> = localStore,
  ) {
    this.prefix = 'yosis.learn.v3.' + learnerScope(owner) + '.attempt.';
  }

  add(input: AttemptInput) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const attempt = {
      ...input,
      id,
      code: attemptText(input.code, ATTEMPT_CODE_MAX),
      detail: attemptText(input.detail, ATTEMPT_DETAIL_MAX),
      error: attemptText(input.error, ATTEMPT_DETAIL_MAX),
    };
    const key = this.prefix + id;
    this.pending.set(key, attempt);
    this.store.setItem(key, JSON.stringify(attempt));
    void this.flush();
  }

  start() {
    this.active = true;
    void this.flush();
  }

  stop() {
    this.active = false;
    clearTimeout(this.timer);
  }

  flush = async () => {
    if (!this.active || this.running) return;
    clearTimeout(this.timer);
    this.running = true;
    try {
      for (const key of this.store.keys(this.prefix)) {
        const value = this.store.getItem(key);
        if (value === null || this.pending.has(key)) continue;
        try {
          const attempt = JSON.parse(value) as QueuedAttempt | null;
          if (attempt?.id === key.slice(this.prefix.length)) this.pending.set(key, attempt);
        } catch {
          // Keep unreadable data in storage.
        }
      }
      for (const [key, attempt] of this.pending) {
        if (!this.active) break;
        await this.send(attempt, this.owner);
        this.store.removeItem(key);
        this.pending.delete(key);
      }
    } catch {
      if (this.active) this.timer = setTimeout(this.flush, 15_000);
    } finally {
      this.running = false;
    }
  };
}
