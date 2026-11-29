import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/learn/account/api';
import { legacyOwnerKey, ownerKey, ProgressSync } from '../src/learn/account/sync';
import { exerciseDraft } from '../src/learn/drafts';

class Store {
  data = new Map<string, string>();
  blocked = false;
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

test('legacy guest drafts remain accessible to the guest after an account is used', () => {
  const store = new Store();
  store.setItem('yosis.learn.v1.draft.page', 'guest draft');
  store.setItem(ownerKey, JSON.stringify('alice'));
  const a = exerciseDraft('draft', 'page', 'alice', store);
  const guest = exerciseDraft('draft', 'page', null, store);
  a.save('Alice draft');
  assert.equal(a.load(), 'Alice draft');
  assert.equal(guest.load(), 'guest draft');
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

test('offline sign-out keeps the progress owner and can be retried', async () => {
  const store = new Store();
  const sync = new ProgressSync(['book'], { sync: async (books) => ({ books }) }, () => store);
  await sync.start('alice');
  await assert.rejects(
    sync.signOut(async () => {
      throw new ApiError(0, 'offline');
    }),
    { status: 0 },
  );
  assert.equal(store.getItem(ownerKey), JSON.stringify('alice'));
  await sync.signOut(async () => {});
  assert.equal(store.getItem(ownerKey), 'false');
});
