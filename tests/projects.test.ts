import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteProject,
  duplicateProject,
  getProjectRevision,
  getProjectSnapshot,
  identifyProject,
  listProjects,
  loadProject,
  renameProject,
  saveProject,
  validateProject,
} from '../src/lib/projects';
import { examples } from '../src/lib/examples';
import { createProject } from '../src/lib/project-templates';
import { starterProject } from '../src/lib/starter-project';
import { IDBFactory } from 'fake-indexeddb';
import { DATABASES } from '../src/lib/storage';
import { validateProject as validateServerProject } from '../server/validation';

test('studio startup and IndexedDB revisions work over HTTP without randomUUID', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  const random = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: { getRandomValues: random.getRandomValues.bind(random) },
  });
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor));
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
  const starter = identifyProject(starterProject(), true);
  assert.match(starter.id!, uuid);
  await withStorage(async () => {
    const saved = await saveProject(starter);
    assert.match(getProjectRevision(saved)!, uuid);
    assert.equal((await loadProject(starter.id)).id, starter.id);
    assert.notEqual(identifyProject(starter, true).id, starter.id);
  });
});

test('frontend and backend accept the same source and CST project structure', () => {
  const project = createProject('мой-проект', 'counter');
  project.files.push({ name: 'rtl/include/options.svh', content: '`define WIDTH 8' });
  assert.deepEqual(validateProject(project), validateServerProject(project));
  for (const name of [
    '../pins.cst',
    'C:/pins.cst',
    'pins\\board.cst',
    'dir./board.cst',
    'aux.cst',
    'dir/nul.svh',
    'a/b/c/d/e/f/board.cst',
  ]) {
    const unsafe = { ...project, files: [...project.files, { name, content: '' }] };
    assert.throws(() => validateProject(unsafe), Error, name);
    assert.throws(() => validateServerProject(unsafe), Error, name);
  }
  assert.throws(
    () => validateProject({ ...project, files: [{ name: 'board.cst', content: '' }] }),
    /исходный файл/,
  );
  assert.throws(
    () =>
      validateProject({
        ...project,
        files: [...project.files, { name: 'BOARD.cst', content: '' }],
      }),
    /повторяется/,
  );
  assert.throws(
    () =>
      validateProject({
        ...project,
        files: [{ name: 'top.v', content: ' '.repeat(512 * 1024 + 1) }],
      }),
    /512/,
  );
  for (const files of [
    [
      { name: 'top.v', content: '' },
      { name: 'TOP.v/child.v', content: '' },
    ],
    [
      { name: 'rtl.v/child.v', content: '' },
      { name: 'RTL.v', content: '' },
    ],
  ]) {
    assert.throws(() => validateProject({ ...project, files }), /файл и папка/);
    assert.throws(() => validateServerProject({ ...project, files }), /файл и папка/);
  }
});

test('new project templates include independent source and physical constraints', () => {
  const original = JSON.stringify(examples);
  for (const template of ['blank', 'logic', 'counter'] as const) {
    const project = createProject(`new-${template}`, template);
    assert.equal(project.top, 'top');
    assert.equal(project.files.filter((file) => file.name.endsWith('.cst')).length, 1);
    assert.match(project.files[0].content, /module top/);
    project.files[0].content = 'changed';
  }
  assert.equal(JSON.stringify(examples), original);
  assert.throws(() => createProject('', 'blank'), /Название/);
});

async function withStorage(
  run: (entries: Map<string, string>, storage: Pick<Storage, 'getItem'>) => Promise<void>,
) {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
  const properties = ['localStorage', 'indexedDB'] as const;
  const prior = properties.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true });
  try {
    await run(entries, storage);
  } finally {
    properties.forEach((key, index) => {
      if (prior[index]) Object.defineProperty(globalThis, key, prior[index]!);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

test('legacy migration retries when localStorage becomes readable', () =>
  withStorage(async (entries, storage) => {
    const key = 'yosis.projects.v1';
    const project = createProject('old library project', 'logic');
    entries.set(key, JSON.stringify({ old: project }));
    const read = storage.getItem;
    storage.getItem = () => {
      throw new Error('localStorage blocked');
    };
    assert.deepEqual(await listProjects(), []);
    assert.ok(entries.has(key));
    const saved = await saveProject(createProject('current IndexedDB project', 'blank'));
    storage.getItem = read;
    const list = await listProjects();
    assert.deepEqual(list.map(({ name }) => name).sort(), [
      'current IndexedDB project',
      project.name,
    ]);
    assert.equal((await loadProject()).id, saved.id);
    assert.equal(entries.has(key), false);
  }));

test('IndexedDB writes isolate projects with identical names and rename preserves the id', async () =>
  withStorage(async (entries) => {
    const first = await saveProject(identifyProject(createProject('same', 'blank')));
    const second = await saveProject(identifyProject(createProject('same', 'logic')));
    assert.notEqual(first.id, second.id);
    const firstEdited = {
      ...first,
      files: first.files.map((file) => ({ ...file, content: file.content + '\n// edit' })),
    };
    await saveProject(firstEdited, true, getProjectRevision(first));
    assert.deepEqual(await loadProject(second.id), second);
    const renamed = await renameProject(second.id!, '__proto__');
    assert.equal(renamed.id, second.id);
    assert.equal(renamed.name, '__proto__');
    assert.deepEqual(
      await loadProject(),
      firstEdited,
      'renaming another record must preserve the active project',
    );
    const list = await listProjects();
    assert.equal(list.length, 2);
    assert.ok(
      list.every((project) => !('files' in project)),
      'the chooser only reads metadata',
    );
    assert.equal(entries.size, 0, 'new projects never write a localStorage library');
  }));

test('duplicating produces independent files and deleting removes only the selected record', async () =>
  withStorage(async () => {
    const original = await saveProject(createProject('original', 'counter'));
    const copy = await duplicateProject(original.id!, 'copy');
    assert.notEqual(copy.id, original.id);
    assert.deepEqual(copy.files, original.files);
    copy.files[0].content = 'module top; endmodule';
    await saveProject(copy);
    assert.deepEqual((await loadProject(original.id)).files, original.files);
    await deleteProject(copy.id!, getProjectRevision(copy)!);
    await assert.rejects(loadProject(copy.id), /не найден/);
    assert.deepEqual(
      (await listProjects()).map((item) => item.id),
      [original.id],
    );
    await assert.rejects(renameProject(original.id!, ''), /Название/);
    assert.deepEqual(await loadProject(original.id), original);
  }));

test('legacy current and library migrate atomically, once, keeping the latest unsaved source', async () =>
  withStorage(async (entries) => {
    const first = createProject('first', 'blank');
    const second = createProject('second', 'logic');
    const latest = {
      ...second,
      files: second.files.map((file) => ({
        ...file,
        content: file.content + '\n// current edits',
      })),
    };
    entries.set('yosis.projects.v1', JSON.stringify({ first, second }));
    entries.set('yosis.current.v1', JSON.stringify(latest));
    const [current, list] = await Promise.all([loadProject(), listProjects()]);
    assert.deepEqual(current.files, latest.files);
    assert.ok(current.id);
    assert.equal(list.length, 2);
    assert.equal(entries.has('yosis.projects.v1'), false);
    assert.equal(entries.has('yosis.current.v1'), false);
    assert.equal((await listProjects()).length, 2);
    assert.deepEqual(await loadProject(current.id), current);
  }));

test('migration keeps corrupted legacy content available while recovering valid records', async () =>
  withStorage(async (entries, storage) => {
    const first = createProject('valid', 'blank');
    const raw = JSON.stringify({ first, broken: { name: 'broken' } });
    entries.set('yosis.projects.v1', raw);
    entries.set('yosis.current.v1', 'broken-json');
    const library = await listProjects();
    assert.equal(library.length, 1);
    assert.equal(library[0].name, 'valid');
    assert.equal(entries.get('yosis.projects.v1'), raw);
    assert.equal(entries.get('yosis.current.v1'), 'broken-json');
    let reads = 0;
    const read = storage.getItem;
    storage.getItem = (key) => {
      reads++;
      return read(key);
    };
    assert.deepEqual(await listProjects(), library);
    await saveProject(createProject('new', 'logic'));
    assert.equal((await listProjects()).length, 2);
    assert.equal(reads, 0);
    assert.equal(entries.get('yosis.projects.v1'), raw);
  }));

test('unavailable IndexedDB leaves the legacy project untouched', async () =>
  withStorage(async (entries) => {
    const raw = JSON.stringify(createProject('recover-me', 'counter'));
    entries.set('yosis.current.v1', raw);
    Reflect.deleteProperty(globalThis, 'indexedDB');
    await assert.rejects(loadProject(), /IndexedDB/);
    assert.equal(entries.get('yosis.current.v1'), raw);
  }));

test('project snapshots remain fresh across validation and become stale only after an edit', () => {
  const raw = identifyProject(createProject('fresh', 'counter'));
  const before = getProjectSnapshot(raw);
  const validated = validateProject(raw);
  assert.notEqual(
    JSON.stringify(raw),
    JSON.stringify(validated),
    'regression fixture changes id key order',
  );
  assert.equal(before, getProjectSnapshot(validated));
  const reordered = {
    files: raw.files.map((file) => ({ content: file.content, name: file.name })),
    board: raw.board,
    top: raw.top,
    name: raw.name,
    id: raw.id,
  };
  assert.equal(before, getProjectSnapshot(reordered));
  const edited = {
    ...raw,
    files: raw.files.map((file, index) =>
      index === 0 ? { ...file, content: file.content + '\n// source changed' } : file,
    ),
  };
  assert.notEqual(before, getProjectSnapshot(edited));
});

test('competing tabs cannot overwrite a migrated project or recreate a deleted project', async () => {
  await withStorage(async (entries) => {
    entries.set('yosis.current.v1', JSON.stringify(createProject('existing', 'blank')));
    const a = await loadProject();
    const b = await loadProject(a.id);
    const first = { ...a, name: 'saved in A' };
    const second = { ...b, name: 'edited in B' };
    const results = await Promise.allSettled([
      saveProject(first, true, getProjectRevision(a)),
      saveProject(second, true, getProjectRevision(b)),
    ]);
    assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
    const saved = await loadProject(a.id);
    assert.equal(saved.name, results[0].status === 'fulfilled' ? first.name : second.name);
    assert.deepEqual(saved.files, a.files);

    await deleteProject(saved.id!, getProjectRevision(saved)!);
    await assert.rejects(saveProject(saved), /изменён или удалён/);
    assert.deepEqual(await listProjects(), []);
  });
});

test('a stale library confirmation cannot delete a newer revision after upgrading the index', () =>
  withStorage(async () => {
    const A = identifyProject(createProject('revision A', 'blank'));
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(DATABASES.projects.name, 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('projects', { keyPath: 'id' }).put({
          project: A,
          id: A.id,
          updatedAt: 1,
          revision: 'old-revision',
        });
        db.createObjectStore('summaries', { keyPath: 'id' }).put({
          id: A.id,
          name: A.name,
          top: A.top,
          fileCount: A.files.length,
          updatedAt: 1,
        });
        db.createObjectStore('meta').put(A.id, 'current');
      };
      open.onsuccess = () => {
        open.result.close();
        resolve();
      };
      open.onerror = () => reject(open.error);
    });
    const [shown] = await listProjects();
    assert.equal(shown.revision, 'old-revision');
    const B = await saveProject({ ...A, name: 'revision B' }, true, shown.revision);
    await assert.rejects(deleteProject(shown.id, shown.revision), /изменён или удалён/);
    assert.deepEqual(await loadProject(), B);
    const [fresh] = await listProjects();
    assert.equal(fresh.revision, getProjectRevision(B));
    await deleteProject(fresh.id, fresh.revision);
    assert.deepEqual(await listProjects(), []);
  }));
