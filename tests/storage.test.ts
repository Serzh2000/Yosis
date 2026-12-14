import test from 'node:test';
import assert from 'node:assert/strict';
import { DATABASES, localStore, sessionStore, STORAGE_KEYS } from '../src/lib/storage';
import { currentCourseBackup, restoreCourse, uploadCourse } from '../src/lib/server-sync';

class MemoryStorage {
  entries = new Map<string, string>();
  getItem(key: string) {
    return this.entries.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.entries.set(key, String(value));
  }
  removeItem(key: string) {
    this.entries.delete(key);
  }
}
function install(name: 'localStorage' | 'sessionStorage', value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete (globalThis as Record<string, unknown>)[name];
  };
}

test('the registry keeps the key names and versions of data already stored in browsers', () => {
  assert.deepEqual(
    Object.entries(STORAGE_KEYS).filter(([, value]) => typeof value === 'string'),
    [
      ['theme', 'yosis.theme.v1'],
      ['legacyProjects', 'yosis.projects.v1'],
      ['legacyCurrentProject', 'yosis.current.v1'],
      ['lastBuild', 'yosis.build.v1'],
      ['physicalJob', 'yosis.physical.v1'],
      ['lessons', 'yosis.lessons.v1'],
      ['learningCourse', 'yosis.learning-course.v1'],
      ['learningDrafts', 'yosis.learning-drafts.v1'],
      ['firstMission', 'yosis.first-mission.v1'],
      ['staleExampleDismissed', 'yosis.stale-example.dismissed.v1'],
      ['railNarrow', 'yosis.nav.rail-narrow.v1'],
      ['realBoardTabs', 'yosis.nav.real-board.v1'],
      ['labView', 'yosis.lab.view.v1'],
      ['labPanels', 'yosis.lab.panels.v1'],
      ['symbolStyle', 'yosis.symbol-style.v1'],
      ['language', 'yosis.language.v1'],
      ['hdl', 'yosis.hdl.v1'],
    ],
  );
  assert.equal(STORAGE_KEYS.labLayout('abc'), 'yosis.lab.v1.abc');
  assert.deepEqual(DATABASES, {
    projects: { name: 'yosis.projects.v2', version: 4 },
    debuggerBackups: { name: 'yosis.debugger-backups', version: 1 },
    learnProgress: { name: 'yosis.learn-progress', version: 1 },
  });
});

test('values round-trip through the chosen storage area only', (context) => {
  const local = new MemoryStorage(),
    session = new MemoryStorage();
  context.after(install('localStorage', local));
  context.after(install('sessionStorage', session));
  assert.equal(localStore.writeJson('k', { a: [1, 2] }), true);
  assert.equal(local.getItem('k'), '{"a":[1,2]}');
  assert.equal(session.getItem('k'), null);
  assert.deepEqual(
    localStore.readJson('k', (value) => value, null),
    { a: [1, 2] },
  );
  assert.equal(sessionStore.setItem('s', 'text'), true);
  assert.equal(sessionStore.getItem('s'), 'text');
  localStore.removeItem('k');
  assert.equal(local.getItem('k'), null);
});

test('course restore aborts before writing on read failure and rolls back only completed writes', (context) => {
  const store = new MemoryStorage();
  context.after(install('localStorage', store));
  const incoming = currentCourseBackup();
  const { learningCourse, learningDrafts } = STORAGE_KEYS;
  const original = new Map([
    [learningCourse, 'prior course'],
    [learningDrafts, 'prior drafts'],
  ]);
  store.entries = new Map(original);
  const put = context.mock.method(store, 'setItem', (key: string, value: string) => {
    if (key === learningCourse) throw new Error('quota');
    store.entries.set(key, value);
  });
  for (const blocked of [learningDrafts, learningCourse]) {
    const read = context.mock.method(store, 'getItem', (key: string) => {
      if (key === blocked) throw new Error('denied');
      return store.entries.get(key) ?? null;
    });
    assert.throws(() => restoreCourse(incoming), /denied/);
    assert.equal(put.mock.callCount(), 0);
    assert.deepEqual(store.entries, original);
    read.mock.restore();
  }
  assert.throws(() => restoreCourse(incoming), /quota/);
  assert.deepEqual(store.entries, original);
});

test('a course backup sends no PUT if either localStorage read fails', async (context) => {
  let blocked: string | undefined;
  context.after(
    install('localStorage', {
      getItem(key: string) {
        if (key === blocked) throw new DOMException('denied', 'SecurityError');
        return null;
      },
    }),
  );
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 204 }),
  );
  for (blocked of [STORAGE_KEYS.learningCourse, STORAGE_KEYS.learningDrafts]) {
    await assert.rejects(uploadCourse(), { name: 'SecurityError' });
    assert.equal(fetch.mock.callCount(), 0);
  }
  blocked = undefined;
  await uploadCourse();
  assert.equal(fetch.mock.callCount(), 1);
});

test('missing, damaged or rejected data yields the fallback instead of an exception', (context) => {
  const local = new MemoryStorage();
  context.after(install('localStorage', local));
  assert.equal(
    localStore.readJson('none', () => 'parsed', 'fallback'),
    'fallback',
  );
  local.setItem('broken', '{not json');
  assert.equal(
    localStore.readJson('broken', () => 'parsed', 'fallback'),
    'fallback',
  );
  local.setItem('wrong', '1');
  assert.equal(
    localStore.readJson(
      'wrong',
      () => {
        throw new Error('invalid shape');
      },
      'fallback',
    ),
    'fallback',
  );
});

test('a blocked or full storage never throws from the safe API but strict writes report it', (context) => {
  const blocked = {
    getItem() {
      throw new DOMException('denied', 'SecurityError');
    },
    setItem() {
      throw new DOMException('full', 'QuotaExceededError');
    },
    removeItem() {
      throw new DOMException('denied', 'SecurityError');
    },
  };
  context.after(install('localStorage', blocked));
  assert.equal(localStore.getItem('k'), null);
  assert.equal(localStore.setItem('k', 'v'), false);
  assert.equal(localStore.writeJson('k', 1), false);
  assert.doesNotThrow(() => localStore.removeItem('k'));
  assert.equal(
    localStore.readJson('k', () => 1, 0),
    0,
  );
  assert.throws(() => localStore.setItemStrict('k', 'v'), { name: 'QuotaExceededError' });
});

test('an environment without web storage behaves like an empty one', (context) => {
  context.after(install('localStorage', undefined));
  assert.equal(localStore.getItem('k'), null);
  assert.equal(localStore.setItem('k', 'v'), false);
  assert.throws(() => localStore.setItemStrict('k', 'v'));
  assert.equal(
    localStore.readJson('k', () => 1, 0),
    0,
  );
});

test('values that cannot be serialised are reported, not thrown', (context) => {
  context.after(install('localStorage', new MemoryStorage()));
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.equal(localStore.writeJson('k', cycle), false);
});
