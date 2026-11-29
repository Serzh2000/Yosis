import { ATTEMPT_CODE_MAX, ATTEMPT_DETAIL_MAX, attemptText } from '../../../shared/learn-attempt';
import { localStore, type KeyValueStore } from '../../lib/storage';
import { learnerScope } from '../progress';
import { ApiError, api, type Attempt } from './api';

export type AttemptInput = Omit<Attempt, 'id' | 'at' | 'receivedAt' | 'solved'>;
type QueuedAttempt = AttemptInput & {
  id: string;
  at?: number;
  rejected?: { status: number; message: string };
};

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
      at: Date.now(),
      code: attemptText(input.code, ATTEMPT_CODE_MAX),
      detail: attemptText(input.detail, ATTEMPT_DETAIL_MAX),
      error: attemptText(input.error, ATTEMPT_DETAIL_MAX),
    };
    const key = this.prefix + id;
    this.pending.set(key, attempt);
    const stored = this.store.setItem(key, JSON.stringify(attempt));
    void this.flush();
    return stored;
  }

  start() {
    this.active = true;
    return this.flush();
  }

  stop() {
    this.active = false;
    clearTimeout(this.timer);
  }

  flush = async () => {
    if (!this.active || this.running) return;
    clearTimeout(this.timer);
    this.running = true;
    let retry = false;
    try {
      for (const key of this.store.keys(this.prefix)) {
        const value = this.store.getItem(key);
        if (value === null || this.pending.has(key)) continue;
        try {
          const attempt = JSON.parse(value) as QueuedAttempt | null;
          if (attempt?.id === key.slice(this.prefix.length) && !attempt.rejected)
            this.pending.set(key, attempt);
        } catch {
          // Keep unreadable data in storage.
        }
      }
      for (const [key, attempt] of this.pending) {
        if (!this.active) break;
        try {
          await this.send(attempt, this.owner);
          this.store.removeItem(key);
        } catch (error) {
          if (!(error instanceof ApiError && [400, 413, 415, 422].includes(error.status))) {
            retry = true;
            if (error instanceof ApiError && [0, 401, 403, 429].includes(error.status)) break;
            continue;
          }
          attempt.rejected = { status: error.status, message: error.message };
          this.store.setItem(key, JSON.stringify(attempt));
        }
        this.pending.delete(key);
      }
    } catch {
      retry = true;
    } finally {
      this.running = false;
      if (retry && this.active) this.timer = setTimeout(this.flush, 15_000);
    }
  };
}
