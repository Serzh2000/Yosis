import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { ApiError, api } from '../src/learn/account/api';
import { ProgressSync, stampsKey } from '../src/learn/account/sync';
import { exerciseDraft } from '../src/learn/drafts';
import {
  emptyProgress,
  legacyOwnerKey,
  learnerStorage,
  loadProgress,
  ownerKey,
  saveProgress,
} from '../src/learn/progress';
import { mergeProgress, type WireProgress } from '../shared/learn-sync';
import { BENCH_PROJECT, benchStorageKey, migrateBench } from '../src/learn/BenchTask';
import { STORAGE_KEYS } from '../src/lib/storage';
import { AttemptQueue } from '../src/learn/account/attempts';
import { resumePlace } from '../src/learn/account/cabinet-logic';
import { books } from '../src/learn/content/books';
import { flattenBook } from '../src/learn/content/schema';
import { saveCurrent, savePlace } from '../src/learn/progress';

class Store {
  data = new Map<string, string>();
  blocked = false;
  keys = (prefix: string) => [...this.data.keys()].filter((key) => key.startsWith(prefix));
  getItem = (key: string) => this.data.get(key) ?? null;
  setItem = (key: string, value: string) => {
    if (this.blocked) return false;
    this.data.set(key, value);
    return true;
  };
  removeItem = (key: string) => {
    this.data.delete(key);
  };
}

test('legacy and new drafts follow their owner across sign-out and account changes', () => {
  const store = new Store();
  store.setItem(legacyOwnerKey, JSON.stringify('alice'));
  store.setItem('yosis.learn.v1.draft.page', 'Alice HDL');
  store.setItem('yosis.learn.v1.circuit.page', 'Alice circuit');
  store.setItem(ownerKey, JSON.stringify('bob'));
  for (const [kind, content] of [
    ['draft', 'Alice HDL'],
    ['circuit', 'Alice circuit'],
  ] as const) {
    const guest = exerciseDraft(kind, 'page', null, store);
    const a = exerciseDraft(kind, 'page', 'alice', store);
    const b = exerciseDraft(kind, 'page', 'bob', store);
    assert.equal(guest.load(), null);
    assert.equal(b.load(), null);
    assert.equal(a.load(), content);
    assert.equal(b.save('Bob’s edits'), 'saved');
    assert.equal(a.save(content + '!'), 'saved');
    assert.equal(a.load(), content + '!');
    assert.equal(b.load(), 'Bob’s edits');
    assert.equal(store.getItem('yosis.learn.v1.' + kind + '.page'), null);
  }
});

test('unowned v1 drafts are retained and require explicit, signed-in recovery', () => {
  const store = new Store();
  for (const kind of ['draft', 'circuit'] as const) {
    const legacy = 'yosis.learn.v1.' + kind + '.page';
    store.setItem(legacy, 'unowned draft');
    const guest = exerciseDraft(kind, 'page', null, store);
    const alice = exerciseDraft(kind, 'page', 'alice', store);
    const bob = exerciseDraft(kind, 'page', 'bob', store);
    assert.equal(guest.load(), null);
    assert.equal(guest.recover(), null);
    guest.save('new guest draft');
    guest.clear();
    assert.equal(alice.load(), null);
    assert.equal(bob.load(), null);
    assert.equal(alice.hasRecovery(), true);
    assert.equal(alice.save(alice.recover()!), 'saved');
    assert.equal(alice.load(), 'unowned draft');
    assert.equal(alice.recover(), 'unowned draft');
    assert.match(alice.recoveryFilename, /-old\.(v|ysch)$/);
    assert.equal(bob.load(), null);
    assert.equal(store.getItem(legacy), 'unowned draft');
  }
});

test('stale exercise editors cannot overwrite or remove a newer draft', () => {
  for (const kind of ['draft', 'circuit'] as const) {
    const store = new Store();
    const active = exerciseDraft(kind, 'page', 'alice', store);
    const stale = exerciseDraft(kind, 'page', 'alice', store);
    assert.equal(active.save('new version'), 'saved');
    assert.equal(stale.save('local edit'), 'conflict');
    assert.equal(stale.clear(), false);
    assert.equal(stale.load(), 'new version');
    assert.equal(stale.open(), 'local edit');
    const reopened = exerciseDraft(kind, 'page', 'alice', store);
    assert.equal(reopened.issue(), 'conflict');
    assert.equal(reopened.open(), 'local edit');
    assert.equal(reopened.save('more local edits'), 'conflict');
    assert.equal(reopened.discard(), true);
    assert.equal(reopened.open(), 'new version');
    assert.equal(reopened.save('resolved'), 'saved');
  }
});

test('unsaved edits survive a remount, remain isolated and can be retried', () => {
  const store = new Store();
  const draft = exerciseDraft('draft', 'page', 'alice', store);
  draft.save('old');
  store.blocked = true;
  assert.equal(draft.save('work'), 'unavailable');
  const reopened = exerciseDraft('draft', 'page', 'alice', store);
  assert.equal(reopened.open(), 'work');
  assert.equal(reopened.load(), 'old');
  assert.equal(exerciseDraft('draft', 'page', 'bob', store).open(), null);
  assert.equal(exerciseDraft('draft', 'elsewhere', 'alice', store).open(), null);
  assert.equal(exerciseDraft('circuit', 'page', 'alice', store).open(), null);
  store.blocked = false;
  assert.equal(reopened.save(reopened.open()!), 'saved');
  assert.equal(draft.load(), 'work');
  assert.equal(reopened.issue(), null);
});

test('oversized or failed writes leave the previous draft intact', () => {
  const store = new Store();
  for (const [kind, limit] of [
    ['draft', 100_000],
    ['circuit', 200_000],
  ] as const) {
    const draft = exerciseDraft(kind, 'page', 'alice', store);
    assert.equal(draft.save('complete'), 'saved');
    assert.equal(draft.save('x'.repeat(limit + 1)), 'too-large');
    assert.equal(draft.load(), 'complete');
    store.blocked = true;
    assert.equal(draft.save('new'), 'unavailable');
    assert.equal(draft.load(), 'complete');
    store.blocked = false;
  }
});

test('offline sign-out keeps scoped progress and can be retried', async () => {
  const store = new Store();
  const sync = new ProgressSync(['book'], { sync: async (books) => ({ books }) }, () => store);
  await sync.start('alice');
  sync.recordChange('alice', 'book', emptyProgress(), { ...emptyProgress(), done: ['alice'] });
  await assert.rejects(
    sync.signOut(async () => {
      throw new ApiError(0, 'offline');
    }),
    { status: 0 },
  );
  await sync.signOut(async (owner) => assert.equal(owner, 'alice'));
  assert.deepEqual(
    loadProgress(
      'book',
      learnerStorage('alice', () => store),
    ).done,
    ['alice'],
  );
  assert.deepEqual(
    loadProgress(
      'book',
      learnerStorage(null, () => store),
    ).done,
    [],
  );
});

test('a stalled sync for the previous account does not delay or overwrite the new account', async (t) => {
  const store = new Store();
  let replyToAlice!: (result: { books: WireProgress }) => void;
  const aliceReply = new Promise<{ books: WireProgress }>((resolve) => (replyToAlice = resolve));
  let replyToBob!: (result: { books: WireProgress }) => void;
  const bobReply = new Promise<{ books: WireProgress }>((resolve) => (replyToBob = resolve));
  const sent: (string | undefined)[] = [];
  const sync = new ProgressSync(
    ['book'],
    {
      sync: async (books, _, owner) => {
        sent.push(owner);
        if (owner === 'alice') return aliceReply;
        if (sent.length === 2) return bobReply;
        return { books };
      },
    },
    () => store,
  );
  t.after(() => sync.detach());
  const alice = sync.start('alice');
  const bob = sync.start('bob');
  assert.deepEqual(sent, ['alice', 'bob']);
  replyToAlice({
    books: { book: { done: { alice: { at: 1, by: 'student' } }, skipped: {}, quiz: {} } },
  });
  await alice;
  sync.recordChange('bob', 'book', emptyProgress(), { ...emptyProgress(), done: ['bob'] });
  const flushing = sync.flush();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ['alice', 'bob']);
  replyToBob({ books: {} });
  await Promise.all([bob, flushing]);
  assert.deepEqual(sent, ['alice', 'bob', 'bob']);
  assert.deepEqual(sync.loadBookProgress('alice', 'book').done, []);
  assert.deepEqual(sync.loadBookProgress('bob', 'book').done, ['bob']);
});

test('two tabs keep edits and migrated timestamps with their respective owners', async () => {
  const area = new Store();
  const storage = () => area;
  area.setItem(ownerKey, JSON.stringify('alice'));
  area.setItem(stampsKey('book'), JSON.stringify({ done: { legacy: 42 } }));
  saveProgress('book', { ...emptyProgress(), done: ['legacy'] }, storage);
  const sent = new Map<string, string[]>();
  const server = {
    sync: async (books: WireProgress, _keepalive?: boolean, owner?: string) => {
      sent.set(owner!, Object.keys(books.book.done).sort());
      return { books };
    },
  };
  const first = new ProgressSync(['book'], server, storage, () => 99);
  const second = new ProgressSync(['book'], server, storage);
  await first.start('alice');
  await second.start('bob');
  const legacy = loadProgress('book', learnerStorage('alice', storage));
  first.recordChange('alice', 'book', legacy, { ...legacy, done: ['legacy', 'alice-only'] });
  second.recordChange('bob', 'book', emptyProgress(), { ...emptyProgress(), done: ['bob-only'] });
  await Promise.all([first.flush(), second.flush()]);
  assert.deepEqual(sent.get('alice'), ['alice-only', 'legacy']);
  assert.deepEqual(sent.get('bob'), ['bob-only']);
  assert.deepEqual(first.loadStamps('book').done, { legacy: 42, 'alice-only': 99 });
  assert.deepEqual(loadProgress('book', learnerStorage(null, storage)).done, []);
  first.detach();
  second.detach();
});

test('two tabs of the same account merge completions, skips and quiz answers before sending', async () => {
  const store = new Store();
  const storage = () => store;
  const sent: WireProgress[] = [];
  const server = {
    sync: async (books: WireProgress) => {
      sent.push(books);
      return { books };
    },
  };
  const a = new ProgressSync(['book'], server, storage, () => 99);
  const b = new ProgressSync(['book'], server, storage, () => 100);
  try {
    await Promise.all([a.start('alice'), b.start('alice')]);
    const stale = emptyProgress();
    a.recordChange('alice', 'book', stale, {
      done: ['a'],
      skipped: ['open-a', 'b'],
      quiz: { a: 1 },
    });
    b.recordChange('alice', 'book', stale, {
      done: ['b'],
      skipped: ['open-b'],
      quiz: { b: 0 },
    });
    await Promise.all([a.flush(), b.flush()]);
    assert.deepEqual(Object.keys(sent.at(-1)!.book.done).sort(), ['a', 'b']);
    assert.deepEqual(loadProgress('book', learnerStorage('alice', storage)), {
      done: ['a', 'b'],
      skipped: ['open-a', 'open-b'],
      quiz: { a: 1, b: 0 },
    });
    assert.deepEqual(a.loadStamps('book').quiz, { a: 99, b: 100 });
  } finally {
    a.detach();
    b.detach();
  }
});

test('a page change is durable before its cross-tab lock is acquired', async (context) => {
  const pending: (() => void)[] = [];
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_key: string, update: () => void) =>
        new Promise<void>((resolve) => {
          pending.push(() => {
            update();
            resolve();
          });
        }),
    },
  });
  context.after(() => Reflect.deleteProperty(navigator, 'locks'));
  const area = new Store();
  const storage = () => area;
  const a = new ProgressSync(['book'], undefined, storage, () => 42);
  const b = new ProgressSync(['book'], undefined, storage, () => 100);
  a.recordChange('alice', 'book', emptyProgress(), { ...emptyProgress(), done: ['page'] });
  assert.equal(pending.length, 1);
  assert.deepEqual(b.loadBookProgress('alice', 'book').done, ['page']);
  assert.deepEqual(b.loadStamps('book', 'alice').done, { page: 42 });
  assert.deepEqual(b.loadBookProgress('bob', 'book').done, []);
  pending[0]();
  await a.flush();
  assert.equal(area.keys('yosis.learn.v3.user:alice.book.book.progress.pending.').length, 0);
  assert.deepEqual(b.loadBookProgress('alice', 'book').done, ['page']);
});

test('an unavailable lock keeps page changes in the journal, or in memory while writes fail', async (context) => {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: () => Promise.reject(new Error('Unavailable lock')) },
  });
  context.after(() => Reflect.deleteProperty(navigator, 'locks'));
  const store = new Store();
  const storage = () => store;
  const first = new ProgressSync(['book'], undefined, storage);
  const second = new ProgressSync(['book'], undefined, storage);
  const progress = { ...emptyProgress(), done: ['a'] };
  first.recordChange('alice', 'book', emptyProgress(), progress);
  await first.flush();
  assert.deepEqual(loadProgress('book', learnerStorage('alice', storage)).done, []);
  assert.deepEqual(second.loadBookProgress('alice', 'book').done, ['a']);
  store.blocked = true;
  first.recordChange('alice', 'book', progress, { ...progress, done: ['a', 'b'] });
  await first.flush();
  assert.deepEqual(first.loadBookProgress('alice', 'book').done, ['a', 'b']);
  assert.deepEqual(first.loadBookProgress('bob', 'book').done, []);
});

test('only the previous owner inherits the legacy bench', () => {
  const area = new Store();
  const legacy = STORAGE_KEYS.labLayout(BENCH_PROJECT.id!);
  area.setItem(legacy, '{"parts":[],"wires":[]}');
  assert.equal(area.getItem(migrateBench(null, () => area)), null);
  assert.equal(area.getItem(migrateBench('bob', () => area)), null);
  area.setItem(ownerKey, JSON.stringify('alice'));
  assert.equal(area.getItem(migrateBench('alice', () => area)), area.getItem(legacy));
  assert.equal(area.getItem(migrateBench('bob', () => area)), null);
  area.setItem(benchStorageKey('bob'), 'Bob’s bench');
  assert.notEqual(area.getItem(benchStorageKey('alice')), area.getItem(benchStorageKey('bob')));
  assert.equal(area.getItem(legacy), '{"parts":[],"wires":[]}');
});

test('a long offline attempt survives reload and retries under its original owner', async () => {
  const area = new Store();
  const input = {
    bookId: 'book',
    pageId: 'exercise',
    total: 1,
    failed: 0,
    code: '\0'.repeat(40_960),
  };
  const failing = new AttemptQueue(
    'alice',
    async () => {
      throw new ApiError(0, 'offline');
    },
    area,
  );
  failing.add(input);
  const [key, value] = [...area.data.entries()][0];
  const payload = JSON.parse(value);
  assert.ok(Number.isSafeInteger(payload.at));
  assert.equal(payload.code.length, 4000);
  assert.ok(Buffer.byteLength(value) < 32 * 1024);
  failing.start();
  failing.stop();
  let submitted: unknown;
  const send = async (attempt: unknown, owner?: string) => {
    submitted = [attempt, owner];
    return { ok: true as const };
  };
  new AttemptQueue('bob', send, area).start();
  assert.equal(submitted, undefined);
  const reopened = new AttemptQueue('alice', send, area);
  reopened.start();
  assert.deepEqual(submitted, [payload, 'alice']);
  await Promise.resolve();
  assert.equal(area.getItem(key), null);
  reopened.stop();
});

test('a permanent rejection keeps the attempt and its reason, but subsequent attempts reach the server', async () => {
  const storage = new Store();
  const key = 'yosis.learn.v3.user:alice.attempt.';
  const bad = { id: 'a'.repeat(32), pageId: '' };
  const good = { id: 'b'.repeat(32), bookId: 'book', pageId: 'page', total: 1, failed: 0 };
  storage.setItem(key + bad.id, JSON.stringify(bad));
  storage.setItem(key + good.id, JSON.stringify(good));
  const sent: unknown[] = [];
  const send = async (attempt: { id?: string }) => {
    sent.push(attempt.id);
    if (attempt.id === bad.id) throw new ApiError(400, 'Invalid page');
    return { ok: true as const };
  };
  const queue = new AttemptQueue('alice', send, storage);
  await queue.start();
  queue.stop();
  assert.deepEqual(sent, [bad.id, good.id]);
  assert.deepEqual(JSON.parse(storage.getItem(key + bad.id)!), {
    ...bad,
    rejected: { status: 400, message: 'Invalid page' },
  });
  assert.equal(storage.getItem(key + good.id), null);
  const reopened = new AttemptQueue('alice', send, storage);
  await reopened.start();
  reopened.stop();
  assert.deepEqual(sent, [bad.id, good.id]);
});

test('attempts stay queued until the server acknowledges with ok true', async (t) => {
  const area = new Store();
  const queue = new AttemptQueue('alice', api.attempt, area);
  t.after(() => queue.stop());
  let body = '<html>Sign in</html>';
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 200 }));
  queue.add({ bookId: 'book', pageId: 'page', total: 1, failed: 0, code: 'untouched' });
  const [key, attempt] = [...area.data.entries()][0];
  await queue.start();
  assert.equal(area.getItem(key), attempt);
  body = '{"ok":false}';
  await queue.flush();
  assert.equal(area.getItem(key), attempt);
  body = '{"ok":true}';
  await queue.flush();
  assert.equal(area.getItem(key), null);
});

test('a failed local write is reported and a memory-only attempt can still reach the teacher', async (t) => {
  const area = new Store();
  t.mock.method(area, 'setItem', () => false);
  const sent: string[] = [];
  let online = false;
  const queue = new AttemptQueue(
    'alice',
    async (attempt, owner) => {
      assert.equal(owner, 'alice');
      if (!online) throw new ApiError(0, 'offline');
      sent.push(attempt.id!);
      return { ok: true };
    },
    area,
  );
  t.after(() => queue.stop());
  assert.equal(queue.add({ bookId: 'book', pageId: 'page', total: 1, failed: 0 }), false);
  await queue.start();
  assert.equal(area.data.size, 0);
  assert.deepEqual(sent, []);
  online = true;
  await queue.flush();
  await queue.flush();
  assert.equal(sent.length, 1);
});

test('changing an already recorded quiz answer survives a backwards clock and sync', async () => {
  const area = new Store();
  let now = 86_401_000;
  let server: WireProgress = {};
  const sync = new ProgressSync(
    ['book'],
    { sync: async (books) => ({ books: (server = mergeProgress(server, books)) }) },
    () => area,
    () => now,
  );
  await sync.start('alice');
  try {
    const empty = emptyProgress();
    sync.recordChange('alice', 'book', empty, { ...empty, quiz: { q: 4 } });
    await sync.flush();
    now = 1000;
    const before = sync.loadBookProgress('alice', 'book');
    sync.recordChange('alice', 'book', before, { ...before, quiz: { q: 1 } });
    await sync.flush();
    assert.deepEqual(server.book.quiz.q, { choice: 1, at: 86_401_001 });
    assert.equal(sync.loadBookProgress('alice', 'book').quiz.q, 1);
  } finally {
    sync.detach();
  }
});

test('the cabinet resumes at each learner’s own book and bookmark', () => {
  const store = new Store();
  const storage = () => store;
  const [first, second] = books.filter((book) => book.available);
  const a = flattenBook(first)[1].page.id;
  const b = flattenBook(second)[1].page.id;
  saveCurrent({ bookId: first.id, pageId: a }, storage);
  const alice = learnerStorage('alice', storage);
  const bob = learnerStorage('bob', storage);
  saveCurrent({ bookId: second.id, pageId: 'old-bookmark' }, alice);
  savePlace(second.id, b, alice);
  saveCurrent({ bookId: first.id, pageId: flattenBook(first)[0].page.id }, bob);
  assert.deepEqual(resumePlace('alice', books, storage), { bookId: second.id, pageId: b });
  assert.deepEqual(resumePlace('bob', books, storage), {
    bookId: first.id,
    pageId: flattenBook(first)[0].page.id,
  });
});
