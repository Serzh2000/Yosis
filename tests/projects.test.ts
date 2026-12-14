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
  loadProjectBench,
  BenchConflictError,
  renameProject,
  saveProject,
  saveProjectBench,
  selectSavedProject,
  validateProject,
} from '../src/lib/projects';
import { examples } from '../src/lib/examples';
import { createProject } from '../src/lib/project-templates';
import { starterProject } from '../src/lib/starter-project';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { DATABASES, STORAGE_KEYS } from '../src/lib/storage';
import { validateProject as validateServerProject } from '../server/validation';
import {
  LAB_LAYOUT_VERSION,
  validateProjectBackup,
  type LabLayout,
} from '../shared/project-backup';
import { BenchSession, projectBackup, registerProjectBench } from '../src/lib/project-bench';
import { UserStore } from '../server/user-store';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    assert.equal((await loadProject()).id, original.id);
    await selectSavedProject(copy.id!);
    assert.equal((await loadProject()).id, copy.id);
    copy.files[0].content = 'module top; endmodule';
    await saveProject(copy);
    assert.deepEqual((await loadProject(original.id)).files, original.files);
    await deleteProject(copy.id!, getProjectRevision(copy)!, null);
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

    await deleteProject(saved.id!, getProjectRevision(saved)!, null);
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
    await assert.rejects(
      deleteProject(shown.id, shown.revision, shown.benchRevision),
      /изменён или удалён/,
    );
    assert.deepEqual(await loadProject(), B);
    const [fresh] = await listProjects();
    assert.equal(fresh.revision, getProjectRevision(B));
    await deleteProject(fresh.id, fresh.revision, fresh.benchRevision);
    assert.deepEqual(await listProjects(), []);
  }));

const bench: LabLayout = {
  version: LAB_LAYOUT_VERSION,
  parts: [{ uid: 'led1', def: 'led', x: 120, y: 20, turn: 0, opts: { color: '#ff5555' } }],
  wires: [{ id: 'w1', from: 'board:75', to: 'led1:A', color: 'red' }],
};

test('a failing bench delete rolls back source deletion and preserves the current project', (t) =>
  withStorage(async () => {
    const project = await saveProject(createProject('delete rollback', 'blank'));
    const id = project.id!;
    const saved = await saveProjectBench(id, bench, null);
    const original = IDBObjectStore.prototype.delete;
    const remove = t.mock.method(
      IDBObjectStore.prototype,
      'delete',
      function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['delete']>) {
        if (this.name === 'benches') throw new DOMException('Storage is unavailable');
        return original.apply(this, args);
      },
    );
    try {
      await assert.rejects(
        deleteProject(id, getProjectRevision(project)!, saved.revision),
        /Storage is unavailable/,
      );
    } finally {
      remove.mock.restore();
    }
    assert.deepEqual(await loadProject(id), project);
    assert.deepEqual(await loadProjectBench(id), saved);
    assert.equal((await listProjects())[0].benchRevision, saved.revision);
    assert.equal((await loadProject()).id, id);
  }));

test('a failing summary lookup rolls back a bench write and allows the same revision to retry', (t) =>
  withStorage(async () => {
    const project = await saveProject(createProject('bench rollback', 'blank'));
    const id = project.id!;
    const saved = await saveProjectBench(id, bench, null);
    const original = IDBObjectStore.prototype.get;
    const read = t.mock.method(
      IDBObjectStore.prototype,
      'get',
      function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
        if (this.name === 'summaries') throw new DOMException('Storage is unavailable');
        return original.apply(this, args);
      },
    );
    const changed = { ...bench, wires: [] };
    try {
      await assert.rejects(saveProjectBench(id, changed, saved.revision), /Storage is unavailable/);
    } finally {
      read.mock.restore();
    }
    assert.deepEqual(await loadProjectBench(id), saved);
    assert.equal((await listProjects())[0].benchRevision, saved.revision);
    const retried = await saveProjectBench(id, changed, saved.revision);
    assert.deepEqual(retried.layout, changed);
    assert.equal((await listProjects())[0].benchRevision, retried.revision);
  }));

test('upgrading a version 3 database adds existing bench revisions to the library', () =>
  withStorage(async () => {
    const project = identifyProject(createProject('existing bench', 'blank'));
    const id = project.id!;
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(DATABASES.projects.name, 3);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('projects', { keyPath: 'id' }).put({
          project,
          id,
          updatedAt: 1,
          revision: 'source-revision',
        });
        db.createObjectStore('summaries', { keyPath: 'id' }).put({
          id,
          name: project.name,
          top: project.top,
          fileCount: project.files.length,
          updatedAt: 1,
          revision: 'source-revision',
        });
        db.createObjectStore('meta').put(true, 'migrated');
        db.createObjectStore('benches', { keyPath: 'id' }).put({
          id,
          revision: 'bench-revision',
          layout: bench,
        });
      };
      open.onsuccess = () => {
        open.result.close();
        resolve();
      };
      open.onerror = () => reject(open.error);
    });
    const [shown] = await listProjects();
    assert.equal(shown.revision, 'source-revision');
    assert.equal(shown.benchRevision, 'bench-revision');
    await renameProject(id, 'renamed bench owner');
    const [renamed] = await listProjects();
    assert.equal(renamed.benchRevision, shown.benchRevision);
    assert.notEqual(renamed.revision, shown.revision);
    assert.deepEqual((await loadProjectBench(id))?.layout, bench);
    await deleteProject(id, renamed.revision, renamed.benchRevision);
    assert.deepEqual(await listProjects(), []);
  }));

test('independent lab bench revisions serialize competing tabs and reject writes after deletion', () =>
  withStorage(async () => {
    const project = await saveProject(createProject('bench owner', 'blank'));
    const id = project.id!;
    const snapshot = getProjectSnapshot(project);
    const revision = getProjectRevision(project)!;
    const [first, second] = await Promise.all([loadProjectBench(id), loadProjectBench(id)]);
    assert.equal(first, null);
    assert.equal(second, null);
    const different = { ...bench, wires: [] };
    const [writeA, writeB] = await Promise.allSettled([
      saveProjectBench(id, bench, first),
      saveProjectBench(id, different, second),
    ]);
    assert.equal(writeA.status, 'fulfilled');
    assert.equal(writeB.status, 'rejected');
    assert.ok(writeB.reason instanceof BenchConflictError);
    const saved = (await loadProjectBench(id))!;
    assert.deepEqual(saved.layout, bench);
    const reloaded = await loadProject(id);
    assert.equal(getProjectSnapshot(reloaded), snapshot);
    assert.equal(getProjectRevision(reloaded), revision);
    await assert.rejects(deleteProject(id, revision, null), BenchConflictError);
    const [shown] = await listProjects();
    assert.equal(shown.benchRevision, saved.revision);
    const updated = await saveProjectBench(id, different, shown.benchRevision);
    await assert.rejects(deleteProject(id, revision, shown.benchRevision), BenchConflictError);
    await deleteProject(id, revision, updated.revision);
    await assert.rejects(saveProjectBench(id, different, saved.revision), BenchConflictError);
    assert.equal(await loadProjectBench(id), null);
  }));

test('a rejected write retains the draft for backup and retries against the same revision', (t) =>
  withStorage(async () => {
    const project = await saveProject(createProject('bench owner', 'blank'));
    await saveProjectBench(project.id!, bench, null);
    const states: string[] = [];
    const session = new BenchSession(
      project.id!,
      async () => {},
      (state) => states.push(state),
    );
    await session.load();
    const unregister = registerProjectBench(session);
    t.after(unregister);
    const put = t.mock.method(IDBObjectStore.prototype, 'put', function () {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    });
    const draft = { ...bench, wires: [] };
    session.edit(draft);
    await assert.rejects(session.flush(), /Не удалось сохранить стол лаборатории/);
    put.mock.restore();
    assert.deepEqual(states, ['saving', 'error']);
    assert.deepEqual((await loadProjectBench(project.id!))?.layout, bench);
    assert.deepEqual((await projectBackup(project)).labBench, draft);
    await session.flush();
    assert.equal(states.at(-1), 'saved');
    assert.deepEqual((await loadProjectBench(project.id!))?.layout, draft);
  }));

test('a legacy lab layout is removed only after its migration succeeds', (t) =>
  withStorage(async (entries) => {
    const project = await saveProject(createProject('bench owner', 'blank'));
    const key = STORAGE_KEYS.labLayout(project.id!);
    const old = JSON.stringify({ ...bench, version: undefined });
    entries.set(key, old);
    const put = t.mock.method(IDBObjectStore.prototype, 'put', function () {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    });
    await assert.rejects(loadProjectBench(project.id!), { name: 'QuotaExceededError' });
    assert.equal(entries.get(key), old);
    put.mock.restore();
    assert.deepEqual((await loadProjectBench(project.id!))?.layout, bench);
    assert.equal(entries.has(key), false);
  }));

test('name-keyed benches migrate with the project before it gains its first ID', () =>
  withStorage(async (entries) => {
    const project = createProject('legacy bench owner', 'blank');
    const key = STORAGE_KEYS.labLayout(project.name);
    entries.set(STORAGE_KEYS.legacyCurrentProject, JSON.stringify(project));
    entries.set(key, JSON.stringify(bench));
    const current = await loadProject();
    assert.deepEqual((await loadProjectBench(current.id!))?.layout, bench);
    assert.equal(entries.has(key), false);
  }));

test('a temporary bench read failure leaves the whole legacy migration pending', () =>
  withStorage(async (entries, storage) => {
    const project = createProject('legacy bench owner', 'blank');
    const key = STORAGE_KEYS.labLayout(project.name);
    entries.set(STORAGE_KEYS.legacyCurrentProject, JSON.stringify(project));
    entries.set(key, JSON.stringify(bench));
    const read = storage.getItem;
    storage.getItem = (name) => {
      if (name === key) throw new Error('Temporary storage failure');
      return read(name);
    };
    await assert.rejects(loadProject(), /Temporary storage failure/);
    assert.ok(entries.has(STORAGE_KEYS.legacyCurrentProject));
    assert.ok(entries.has(key));
    storage.getItem = read;
    const current = await loadProject();
    assert.deepEqual((await loadProjectBench(current.id!))?.layout, bench);
    const list = await listProjects();
    assert.equal(list.length, 1);
    assert.equal(list[0].benchRevision, (await loadProjectBench(current.id!))?.revision);
    assert.equal(entries.size, 0);
  }));

test('duplicate, JSON import and server backup preserve independent parts and wiring', (t) =>
  withStorage(async () => {
    const source = await saveProject(createProject('bench owner', 'blank'));
    await saveProjectBench(source.id!, bench, null);
    const duplicate = await duplicateProject(source.id!, 'copy');
    const copy = (await loadProjectBench(duplicate.id!))!;
    assert.deepEqual(copy.layout, bench);
    await saveProjectBench(duplicate.id!, { ...bench, wires: [] }, copy.revision);
    assert.deepEqual((await loadProjectBench(source.id!))?.layout, bench);
    const backup = validateProjectBackup(JSON.parse(JSON.stringify(await projectBackup(source))));
    const imported = await saveProject(identifyProject(backup, true));
    assert.notEqual(imported.id, source.id);
    assert.deepEqual((await loadProjectBench(imported.id!))?.layout, bench);

    const directory = await mkdtemp(join(tmpdir(), 'logra-bench-test-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const server = new UserStore(directory);
    const first = await server.save('student', source.id!, source);
    const second = await server.save('student', source.id!, backup, first.revision);
    assert.notEqual(first.revision, second.revision);
    assert.deepEqual((await server.get('student', source.id!)).project.labBench, bench);
    await assert.rejects(
      server.save(
        'student',
        source.id!,
        { ...backup, labBench: { ...bench, version: 999 } },
        second.revision,
      ),
      /формат стола/,
    );
  }));

test('a failed backup import does not leave a source-only project behind', (t) =>
  withStorage(async () => {
    const project = identifyProject(createProject('backup', 'blank'), true);
    const backup = validateProjectBackup({ ...project, labBench: bench });
    const original = IDBObjectStore.prototype.put;
    const put = t.mock.method(
      IDBObjectStore.prototype,
      'put',
      function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        if (this.name === 'benches')
          throw new DOMException('Storage is full', 'QuotaExceededError');
        return original.apply(this, args);
      },
    );
    await assert.rejects(saveProject(backup), { name: 'QuotaExceededError' });
    put.mock.restore();
    await assert.rejects(loadProject(project.id), /не найден/);
    assert.deepEqual(await listProjects(), []);
    assert.equal(await loadProjectBench(project.id!), null);
  }));
