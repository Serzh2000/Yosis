import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/learn/account/api';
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
import type { WireProgress } from '../shared/learn-sync';
import { BENCH_PROJECT, benchStorageKey, migrateBench } from '../src/learn/BenchTask';
import { STORAGE_KEYS } from '../src/lib/storage';
import { AttemptQueue } from '../src/learn/account/attempts';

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
