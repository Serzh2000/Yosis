// Local-first progress: the learner always works on localStorage, as a guest would. With an
// account, the same facts are merged with the server's copy and sent there a moment after every
// change. The pure parts (stamps, conversion to the wire form) are tested on their own.
import {
  emptyWireBook,
  mergeBook,
  sanitizeBook,
  sameBook,
  type WireBook,
  type WireProgress,
} from '../../../shared/learn-sync';
import {
  emptyProgress,
  parseProgress,
  learnerStorage,
  learnerStorageKey,
  progressKey,
  type BookProgress,
  defaultStorage,
  type StorageGetter,
} from '../progress';
import { DATABASES } from '../../lib/storage';
import { ApiError, api } from './api';

/** When each fact happened, kept beside the progress: the plain progress has no times. */
export interface Stamps {
  done: Record<string, number>;
  skipped: Record<string, number>;
  quiz: Record<string, number>;
}
export const emptyStamps = (): Stamps => ({ done: {}, skipped: {}, quiz: {} });

const prefix = 'yosis.learn.v1.';
export const stampsKey = (bookId: string) => `${prefix}book.${bookId}.stamps`;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const numbers = (value: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (isRecord(value))
    for (const [id, at] of Object.entries(value))
      if (typeof at === 'number' && Number.isFinite(at)) out[id] = at;
  return out;
};
export function parseStamps(value: unknown): Stamps {
  if (!isRecord(value)) return emptyStamps();
  return { done: numbers(value.done), skipped: numbers(value.skipped), quiz: numbers(value.quiz) };
}

/**
 * The wire form of local progress. A fact without a stamp (progress made before accounts) is
 * dated `now` if it is a page, and 0 if it is a quiz answer, so any later answer wins over it.
 */
export function toWire(progress: BookProgress, stamps: Stamps, now: number): WireBook {
  const book = emptyWireBook();
  for (const id of progress.done) book.done[id] = { at: stamps.done[id] ?? now, by: 'student' };
  for (const id of progress.skipped)
    if (!book.done[id]) book.skipped[id] = stamps.skipped[id] ?? now;
  for (const [id, choice] of Object.entries(progress.quiz))
    book.quiz[id] = { choice, at: stamps.quiz[id] ?? 0 };
  return book;
}

export function fromWire(book: WireBook): { progress: BookProgress; stamps: Stamps } {
  const progress = emptyProgress();
  const stamps = emptyStamps();
  for (const [id, item] of Object.entries(book.done)) {
    progress.done.push(id);
    stamps.done[id] = item.at;
  }
  for (const [id, at] of Object.entries(book.skipped)) {
    progress.skipped.push(id);
    stamps.skipped[id] = at;
  }
  for (const [id, item] of Object.entries(book.quiz)) {
    progress.quiz[id] = item.choice;
    stamps.quiz[id] = item.at;
  }
  return { progress, stamps };
}

export const DEBOUNCE_MS = 1500;
const RETRY_MS = 15_000;

// IndexedDB serializes updates on HTTP too, where Web Locks are unavailable.
function progressTransaction(update: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const { name, version } = DATABASES.learnProgress;
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => request.result.createObjectStore('books');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Progress transaction is blocked'));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const transaction = db.transaction('books', 'readwrite');
        transaction.objectStore('books').get(0).onsuccess = update;
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
        transaction.onabort = () => {
          db.close();
          reject(transaction.error);
        };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

export interface SyncServer {
  sync(books: WireProgress, keepalive?: boolean, userId?: string): Promise<{ books: WireProgress }>;
}

/**
 * Keeps one browser's progress and the server's copy in step. Local changes call `touch`; a
 * request goes out after DEBOUNCE_MS of quiet. Whatever the server answers is merged with the
 * current local state again, so a click made while the request was in flight is not lost.
 */
export class ProgressSync {
  private userId: string | null = null;
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private writes = new Map<Promise<void>, string | null>();
  private unsaved = new Map<string, WireBook>();
  private generation = 0;
  private listeners = new Set<(books: string[], owner: string | null) => void>();
  /** Called when the server says the login is over. */
  onSignedOut: (() => void) | null = null;

  constructor(
    private bookIds: string[],
    private server: SyncServer = api,
    private storage: StorageGetter = defaultStorage,
    private clock: () => number = Date.now,
  ) {}

  /** Subscribes to «these books changed in storage»; returns the way out. */
  onApplied(listener: (books: string[], owner: string | null) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private emit(books: string[], owner: string | null) {
    if (books.length) for (const listener of this.listeners) listener(books, owner);
  }

  private read(storage: StorageGetter, key: string): unknown {
    try {
      const text = storage().getItem(key);
      return text === null ? undefined : JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  private write(storage: StorageGetter, key: string, value: unknown) {
    try {
      const result: unknown = storage().setItem(key, JSON.stringify(value));
      return result !== false;
    } catch {
      /* the book works without storage */
      return false;
    }
  }
  loadStamps(bookId: string, owner = this.userId): Stamps {
    return fromWire(this.bookAt(owner, bookId, this.clock()).book).stamps;
  }

  private snapshot(owner: string | null, bookId: string) {
    const storage = learnerStorage(owner, this.storage);
    const snapshot = this.read(storage, progressKey(bookId));
    const stamps = parseStamps(
      (isRecord(snapshot) ? snapshot.stamps : undefined) ?? this.read(storage, stampsKey(bookId)),
    );
    return { progress: parseProgress(snapshot), stamps };
  }

  private updateBook(owner: string | null, bookId: string, update: (locked: boolean) => void) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    const databaseAvailable = typeof indexedDB !== 'undefined';
    if (!locks && !databaseAvailable) {
      update(false);
      return;
    }
    let applied = false;
    const apply = (locked: boolean) => {
      if (applied) return;
      applied = true;
      update(locked);
    };
    const write = (
      locks
        ? locks.request(learnerStorageKey(owner, progressKey(bookId)), () => apply(true))
        : progressTransaction(() => apply(true))
    ).then(
      () => apply(false),
      () => apply(false),
    );
    this.writes.set(write, owner);
    void write.then(
      () => this.writes.delete(write),
      () => this.writes.delete(write),
    );
    return write;
  }

  private bookAt(owner: string | null, id: string, now: number) {
    const storage = learnerStorage(owner, this.storage);
    const keys = storage().keys?.(progressKey(id) + '.pending.') ?? [];
    const pending = keys.map((key) => sanitizeBook(this.read(storage, key), now));
    const { progress, stamps } = this.snapshot(owner, id);
    const snapshot = toWire(progress, stamps, now);
    const unsaved = this.unsaved.get(learnerStorageKey(owner, progressKey(id)));
    if (unsaved) pending.push(unsaved);
    return { book: pending.reduce(mergeBook, snapshot), keys };
  }

  loadBookProgress(owner: string | null, id: string): BookProgress {
    return fromWire(this.bookAt(owner, id, this.clock()).book).progress;
  }

  private journal(owner: string | null, id: string, book: WireBook) {
    if (!this.storage().keys) return false;
    const nonce = crypto.getRandomValues(new Uint32Array(4)).join('-');
    return this.write(
      learnerStorage(owner, this.storage),
      progressKey(id) + '.pending.' + nonce,
      book,
    );
  }

  private remember(owner: string | null, id: string, book: WireBook) {
    const key = learnerStorageKey(owner, progressKey(id));
    this.unsaved.set(key, mergeBook(this.unsaved.get(key) ?? emptyWireBook(), book));
  }

  private storeBook(owner: string | null, id: string, book: WireBook, keys: string[]) {
    const { progress, stamps } = fromWire(book);
    const storage = learnerStorage(owner, this.storage);
    if (!this.write(storage, progressKey(id), { ...progress, stamps })) {
      this.remember(owner, id, book);
      return;
    }
    this.unsaved.delete(learnerStorageKey(owner, progressKey(id)));
    for (const key of keys) storage().removeItem(key);
  }

  recordChange(owner: string | null, bookId: string, before: BookProgress, after: BookProgress) {
    const now = this.clock();
    const changes = emptyWireBook();
    for (const id of after.done)
      if (!before.done.includes(id)) changes.done[id] = { at: now, by: 'student' };
    for (const id of after.skipped) if (!before.skipped.includes(id)) changes.skipped[id] = now;
    const quizChanges = Object.entries(after.quiz).filter(
      ([id, choice]) => before.quiz[id] !== choice,
    );
    if (quizChanges.length) {
      const { book } = this.bookAt(owner, bookId, now);
      for (const [id, choice] of quizChanges)
        changes.quiz[id] = { choice, at: Math.max(now, (book.quiz[id]?.at ?? -1) + 1) };
    }
    // Persist the change before waiting for the lock. Another tab can replay it after a reload.
    if (!this.journal(owner, bookId, changes)) this.remember(owner, bookId, changes);
    const write = this.updateBook(owner, bookId, (locked) => {
      if (!locked && this.storage().keys) return;
      const { book, keys } = this.bookAt(owner, bookId, now);
      this.storeBook(owner, bookId, mergeBook(book, changes), keys);
    });
    if (owner && this.userId === owner) this.touch(bookId);
    if (write)
      void write.then(
        () => this.emit([bookId], owner),
        () => {},
      );
  }

  async start(userId: string): Promise<void> {
    this.detach();
    this.userId = userId;
    this.dirty = new Set(this.bookIds);
    await this.flush();
  }

  /** End local sync only after the server confirms sign-out. */
  async signOut(logout = api.logout): Promise<void> {
    const userId = this.userId;
    const generation = this.generation;
    await this.flush();
    await logout(userId ?? undefined);
    if (this.generation === generation) this.detach();
  }

  /** The login is gone (expired, or another account took the cookie): stop sending, keep what is here. */
  detach() {
    this.generation++;
    this.userId = null;
    this.running = null;
    this.dirty.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  touch(bookId: string) {
    if (!this.userId) return;
    this.dirty.add(bookId);
    this.arm(DEBOUNCE_MS);
  }

  private arm(delay: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  /** Sends the books that changed and merges the answer. Concurrent calls share one request. */
  async flush(keepalive = false): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const owner = this.userId;
    const generation = this.generation;
    while (this.generation === generation) {
      const pending = [...this.writes]
        .filter(([, writer]) => owner === null || writer === owner)
        .map(([write]) => write);
      if (this.running) await this.running;
      else if (pending.length) await Promise.allSettled(pending);
      else break;
    }
    if (this.generation !== generation || !owner || this.dirty.size === 0) return;
    const sending = this.send(keepalive).finally(() => {
      if (this.running === sending) this.running = null;
    });
    this.running = sending;
    await sending;
  }

  private async send(keepalive: boolean) {
    const userId = this.userId!;
    const generation = this.generation;
    const ids = [...this.dirty];
    this.dirty.clear();
    const now = this.clock();
    const payload: WireProgress = {};
    for (const id of ids) payload[id] = this.bookAt(userId, id, now).book;
    try {
      const answer = await this.server.sync(payload, keepalive, userId);
      if (this.generation !== generation) return;
      const changed: string[] = [];
      for (const id of this.bookIds) {
        const remote = answer.books[id];
        if (!remote) continue;
        const downloaded = fromWire(remote);
        const remoteFacts = toWire(downloaded.progress, downloaded.stamps, now);
        await this.updateBook(userId, id, (locked) => {
          if (this.generation !== generation) return;
          const { book: local, keys } = this.bookAt(userId, id, now);
          const merged = mergeBook(local, remoteFacts);
          const updated = !sameBook(merged, local);
          if (locked || !this.storage().keys) {
            if (updated || keys.length) this.storeBook(userId, id, merged, keys);
          } else if (updated && !this.journal(userId, id, remoteFacts)) {
            this.remember(userId, id, remoteFacts);
          }
          if (updated) changed.push(id);
          if (!sameBook(merged, remoteFacts)) this.dirty.add(id);
        });
      }
      if (this.generation !== generation) return;
      this.emit(changed, userId);
      if (this.dirty.size) this.arm(DEBOUNCE_MS);
    } catch (error) {
      if (this.generation !== generation) return;
      if (error instanceof ApiError && error.status === 401) {
        this.detach();
        this.onSignedOut?.();
        return;
      }
      // Offline or a server hiccup: try again later with the same books.
      ids.forEach((id) => this.dirty.add(id));
      this.arm(RETRY_MS);
    }
  }
}
