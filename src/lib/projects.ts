import type { Project } from '../../shared/types';
import { validateProject } from '../../shared/project-validation';
import {
  LAB_LAYOUT_VERSION,
  bindLabBoard,
  validateLabBench,
  validateProjectBackup,
  type LabLayout,
  type ProjectBackup,
} from '../../shared/project-backup';
import { t } from '../../shared/i18n';
import type { Example } from './examples';
import { starterProject } from './starter-project';
import { markExampleOrigin } from './example-origin';
import { DATABASES, localStore, sessionStore, STORAGE_KEYS } from './storage';
export { validateProject };
export type { Example };
export { validateProjectBackup };

export interface ProjectSummary {
  id: string;
  name: string;
  top: string;
  fileCount: number;
  updatedAt: number;
  revision: string;
  benchRevision: string | null;
}
interface ProjectRecord {
  id: string;
  revision?: string;
  project: Project;
  updatedAt: number;
}
export interface BenchRecord {
  id: string;
  revision: string;
  layout: LabLayout;
}
export class BenchConflictError extends Error {
  constructor() {
    super(t('Стол лаборатории изменён или удалён в другой вкладке.'));
  }
}
export class BenchProjectMissingError extends BenchConflictError {}
const revisions = new WeakMap<Project, string>();
export const getProjectRevision = (project: Project) => revisions.get(project);

interface SavedBuild {
  id: string;
  snapshot: string;
}

export function loadLastBuild(project: Project | string): SavedBuild | null {
  try {
    const raw = sessionStore.getItem(STORAGE_KEYS.lastBuild);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedBuild>;
    if (
      typeof saved.id !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(saved.id) ||
      typeof saved.snapshot !== 'string'
    )
      throw new Error('Invalid build record');
    const builtProject = validateProject(JSON.parse(saved.snapshot));
    const matches =
      typeof project === 'string'
        ? builtProject.name === project
        : project.id && builtProject.id
          ? project.id === builtProject.id
          : project.name === builtProject.name;
    if (!matches) {
      clearLastBuild();
      return null;
    }
    return { id: saved.id, snapshot: getProjectSnapshot(builtProject) };
  } catch {
    clearLastBuild();
    return null;
  }
}

export function saveLastBuild(id: string, snapshot: string): void {
  // Живая сборка работает и без хранилища сессии.
  sessionStore.writeJson(STORAGE_KEYS.lastBuild, { id, snapshot });
}
export function clearLastBuild(): void {
  sessionStore.removeItem(STORAGE_KEYS.lastBuild);
}

export function cloneProject(project: Project): Project {
  return { ...project, files: project.files.map((file) => ({ ...file })) };
}
const snapshots = new WeakMap<Project, string>();
/** Stable content identity: JSON key order changes during validation are irrelevant. */
export function getProjectSnapshot(project: Project): string {
  const cached = snapshots.get(project);
  if (cached !== undefined) return cached;
  const value = JSON.stringify({
    ...(project.id ? { id: project.id } : {}),
    name: project.name.trim(),
    top: project.top,
    board: project.board,
    files: project.files.map((file) => ({ name: file.name, content: file.content })),
  });
  snapshots.set(project, value);
  return value;
}
export function identifyProject(project: Project, fresh = false): Project {
  return { ...cloneProject(project), id: !fresh && project.id ? project.id : projectUuid() };
}

function projectUuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Не удалось прочитать хранилище проектов.'));
  });
}
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Не удалось сохранить проект.'));
    transaction.onerror = () => {
      /* onabort supplies the final failure. */
    };
  });
}
function abortTransaction(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch {
    /* The transaction may already have completed or aborted. */
  }
}
function summary(record: ProjectRecord, benchRevision: string | null = null): ProjectSummary {
  return {
    id: record.id,
    name: record.project.name,
    top: record.project.top,
    fileCount: record.project.files.length,
    updatedAt: record.updatedAt,
    revision: record.revision ?? '',
    benchRevision,
  };
}

function updateBenchSummary(transaction: IDBTransaction, bench: BenchRecord): void {
  const summaries = transaction.objectStore('summaries');
  const request = summaries.get(bench.id);
  request.onsuccess = () => {
    if (request.result) summaries.put({ ...request.result, benchRevision: bench.revision });
  };
}

function libraryChannel(): BroadcastChannel | undefined {
  if (typeof window === 'undefined') return;
  try {
    return new BroadcastChannel(DATABASES.projects.name);
  } catch {
    // The library can still reread IndexedDB when the window gains focus.
  }
}

export function subscribeProjectLibrary(refresh: () => void): () => void {
  const channel = libraryChannel();
  if (channel) channel.onmessage = refresh;
  window.addEventListener('focus', refresh);
  return () => {
    channel?.close();
    window.removeEventListener('focus', refresh);
  };
}

function notifyProjectLibrary() {
  const channel = libraryChannel();
  channel?.postMessage(null);
  channel?.close();
}

async function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined')
    throw new Error(
      'Браузер не предоставляет IndexedDB. Проект доступен в памяти; сохранение недоступно.',
    );
  const request = indexedDB.open(DATABASES.projects.name, DATABASES.projects.version);
  request.onupgradeneeded = (event) => {
    if (event.oldVersion < 3) request.result.createObjectStore('benches', { keyPath: 'id' });
    if (event.oldVersion === 0) {
      request.result.createObjectStore('projects', { keyPath: 'id' });
      request.result.createObjectStore('summaries', { keyPath: 'id' });
      request.result.createObjectStore('meta');
      return;
    }
    const transaction = request.transaction!;
    if (event.oldVersion < 2) {
      const summaries = transaction.objectStore('summaries');
      const scan = transaction.objectStore('projects').openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        summaries.put(summary(cursor.value as ProjectRecord));
        cursor.continue();
      };
    } else if (event.oldVersion === 3) {
      const scan = transaction.objectStore('benches').openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        updateBenchSummary(transaction, cursor.value as BenchRecord);
        cursor.continue();
      };
    }
  };
  return idbRequest(request);
}
function readLegacy(): {
  library: string | null;
  current: string | null;
  projects: Project[];
  selected?: Project;
  libraryValid: boolean;
  benchKeys: Map<string, string>;
} | null {
  let library: string | null, current: string | null;
  try {
    library = localStore.getItemStrict(STORAGE_KEYS.legacyProjects);
    current = localStore.getItemStrict(STORAGE_KEYS.legacyCurrentProject);
  } catch {
    return null;
  }
  const projects: Project[] = [];
  const benchKeys = new Map<string, string>();
  let libraryValid = true;
  try {
    const values: unknown = JSON.parse(library ?? '{}');
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      for (const value of Object.values(values)) {
        try {
          const oldProject = validateProject(value);
          const project = identifyProject(oldProject, true);
          projects.push(project);
          benchKeys.set(project.id!, STORAGE_KEYS.labLayout(oldProject.id ?? oldProject.name));
        } catch {
          libraryValid = false;
        }
      }
    } else libraryValid = false;
  } catch {
    libraryValid = false;
  }
  let selected: Project | undefined;
  try {
    const value = JSON.parse(current ?? 'null') as Partial<Project> | null;
    if (value) {
      selected = validateProject({
        ...value,
        name:
          typeof value.name === 'string' && value.name.trim()
            ? value.name.slice(0, 100)
            : 'untitled',
        top:
          typeof value.top === 'string' && /^[A-Za-z_][A-Za-z0-9_$]{0,127}$/.test(value.top)
            ? value.top
            : 'top',
      });
      const existing = projects.findIndex((project) => project.name === selected!.name);
      const benchKey = STORAGE_KEYS.labLayout(selected.id ?? selected.name);
      selected = {
        ...identifyProject(selected, true),
        id: existing >= 0 ? projects[existing].id : projectUuid(),
      };
      if (existing >= 0) projects[existing] = selected;
      else projects.push(selected);
      if (localStore.getItem(benchKey) !== null || !benchKeys.has(selected.id!))
        benchKeys.set(selected.id!, benchKey);
    }
  } catch {
    /* Invalid legacy keys are retained for recovery. */
  }
  return { library, current, projects, selected, libraryValid, benchKeys };
}

async function readLegacyBench(key: string) {
  const raw = localStore.getItemStrict(key);
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > LAB_LAYOUT_VERSION) return null;
  // A failed module load must leave the whole migration pending.
  const { migrateLayout } = await import('./lab/migrate');
  try {
    const layout = migrateLayout(value);
    return layout ? { key, raw, layout } : null;
  } catch {
    return null;
  }
}

function clearMigratedBench(record: NonNullable<Awaited<ReturnType<typeof readLegacyBench>>>) {
  if (localStore.getItem(record.key) === record.raw) localStore.removeItem(record.key);
}

async function migrateLegacy(database: IDBDatabase): Promise<void> {
  const check = database.transaction('meta', 'readonly');
  const [alreadyMigrated] = await Promise.all([
    idbRequest(check.objectStore('meta').get('migrated')),
    transactionDone(check),
  ]);
  if (alreadyMigrated) return;
  const legacy = readLegacy();
  if (!legacy) return;
  const benches = await Promise.all(
    Array.from(legacy.benchKeys, async ([id, key]) => ({ id, bench: await readLegacyBench(key) })),
  );
  const migratedBenches = new Map(
    benches.flatMap(({ id, bench }) =>
      bench ? [[id, { id, revision: projectUuid(), layout: bench.layout }] as const] : [],
    ),
  );
  const transaction = database.transaction(
    ['projects', 'summaries', 'meta', 'benches'],
    'readwrite',
    {
      durability: 'strict',
    },
  );
  const done = transactionDone(transaction);
  try {
    const migrated = await idbRequest(transaction.objectStore('meta').get('migrated'));
    if (migrated) {
      await done;
      return;
    }
    const records = transaction.objectStore('projects');
    const summaries = transaction.objectStore('summaries');
    legacy.projects.forEach((project, index) => {
      const record = { id: project.id!, project, updatedAt: Date.now() + index };
      records.put(record);
      summaries.put(summary(record, migratedBenches.get(record.id)?.revision));
    });
    const benchStore = transaction.objectStore('benches');
    for (const bench of migratedBenches.values()) benchStore.put(bench);
    const meta = transaction.objectStore('meta');
    if (legacy.selected && !(await idbRequest(meta.get('current'))))
      meta.put(legacy.selected.id, 'current');
    transaction.objectStore('meta').put(true, 'migrated');
    await done;
  } catch (cause) {
    abortTransaction(transaction);
    await done.catch(() => {});
    throw cause;
  }
  for (const { bench } of benches) if (bench) clearMigratedBench(bench);
  // Only remove data after the complete atomic migration; leave malformed keys recoverable.
  // Успешный перенос не зависит от удаления старых ключей.
  if (
    legacy.libraryValid &&
    legacy.projects.length &&
    localStore.getItem(STORAGE_KEYS.legacyProjects) === legacy.library
  )
    localStore.removeItem(STORAGE_KEYS.legacyProjects);
  if (legacy.selected && localStore.getItem(STORAGE_KEYS.legacyCurrentProject) === legacy.current)
    localStore.removeItem(STORAGE_KEYS.legacyCurrentProject);
}
async function withDatabase<T>(operation: (database: IDBDatabase) => Promise<T>): Promise<T> {
  const database = await openDatabase();
  try {
    await migrateLegacy(database);
    return await operation(database);
  } finally {
    database.close();
  }
}

export class ProjectNotFoundError extends Error {}

/** Reads the source files of one project. */
export async function loadProject(id?: string): Promise<Project> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'meta'], 'readonly');
    const done = transactionDone(transaction);
    const selected =
      id ??
      ((await idbRequest(transaction.objectStore('meta').get('current'))) as string | undefined);
    const record = selected
      ? ((await idbRequest(transaction.objectStore('projects').get(selected))) as
          ProjectRecord | undefined)
      : undefined;
    await done;
    if (record) {
      const project = validateProject(record.project);
      revisions.set(project, record.revision ?? '');
      return project;
    }
    if (id) throw new ProjectNotFoundError('Проект из ссылки не найден в этом браузере.');
    return identifyProject(starterProject(), true);
  });
}
export async function saveProject(
  project: Project,
  makeCurrent = true,
  expectedRevision: string | null = getProjectRevision(project) ?? null,
): Promise<Project> {
  const validated = identifyProject(validateProject(project));
  // Backups seed the independent bench only when creating a new project.
  const backup = expectedRevision === null ? (project as ProjectBackup).labBench : undefined;
  const bench =
    backup === undefined ? undefined : bindLabBoard(validateLabBench(backup), validated.board);
  if (bench) {
    const { partById } = await import('./lab/catalog');
    if (bench.parts.some(({ def }) => !partById.has(def)))
      throw new Error(t('В копии стола лаборатории есть неподдерживаемая деталь.'));
  }
  return withDatabase(async (database) => {
    const stores = ['projects', 'summaries', 'meta'];
    if (bench) stores.push('benches');
    const transaction = database.transaction(stores, 'readwrite', {
      durability: 'strict',
    });
    const done = transactionDone(transaction);
    const projects = transaction.objectStore('projects');
    const summaries = transaction.objectStore('summaries');
    try {
      const [existing, previousSummary] = await Promise.all([
        idbRequest<ProjectRecord | undefined>(projects.get(validated.id!)),
        idbRequest<ProjectSummary | undefined>(summaries.get(validated.id!)),
      ]);
      if ((existing ? (existing.revision ?? '') : null) !== expectedRevision) {
        await done;
        throw new Error(
          t(
            'Проект изменён или удалён в другой вкладке. Скачайте текущую копию, чтобы сохранить свои правки.',
          ),
        );
      }
      const revision = projectUuid();
      const record = { id: validated.id!, project: validated, updatedAt: Date.now(), revision };
      const benchRevision = bench ? projectUuid() : (previousSummary?.benchRevision ?? null);
      projects.put(record);
      if (bench)
        transaction
          .objectStore('benches')
          .put({ id: record.id, revision: benchRevision, layout: bench });
      summaries.put(summary(record, benchRevision));
      if (makeCurrent) transaction.objectStore('meta').put(record.id, 'current');
      await done;
      revisions.set(validated, revision);
      revisions.set(project, revision);
      notifyProjectLibrary();
      return validated;
    } catch (cause) {
      abortTransaction(transaction);
      await done.catch(() => {});
      throw cause;
    }
  });
}

export async function loadProjectBench(id: string): Promise<BenchRecord | null> {
  return withDatabase(async (database) => {
    const read = database.transaction('benches', 'readonly');
    const [saved] = await Promise.all([
      idbRequest<BenchRecord | undefined>(read.objectStore('benches').get(id)),
      transactionDone(read),
    ]);
    if (saved) return saved;
    const legacy = await readLegacyBench(STORAGE_KEYS.labLayout(id));
    if (!legacy) return null;
    const transaction = database.transaction(['projects', 'summaries', 'benches'], 'readwrite', {
      durability: 'strict',
    });
    const done = transactionDone(transaction);
    const benches = transaction.objectStore('benches');
    try {
      const existing = await idbRequest<BenchRecord | undefined>(benches.get(id));
      if (existing || !(await idbRequest(transaction.objectStore('projects').getKey(id)))) {
        await done;
        return existing ?? null;
      }
      const record = { id, revision: projectUuid(), layout: legacy.layout };
      benches.put(record);
      updateBenchSummary(transaction, record);
      await done;
      clearMigratedBench(legacy);
      notifyProjectLibrary();
      return record;
    } catch (cause) {
      abortTransaction(transaction);
      await done.catch(() => {});
      throw cause;
    }
  });
}

export async function saveProjectBench(
  id: string,
  layout: LabLayout,
  expectedRevision: string | null,
): Promise<BenchRecord> {
  const versioned = validateLabBench({ ...layout, version: LAB_LAYOUT_VERSION });
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'summaries', 'benches'], 'readwrite', {
      durability: 'strict',
    });
    const done = transactionDone(transaction);
    const benches = transaction.objectStore('benches');
    try {
      const [current, project] = await Promise.all([
        idbRequest<BenchRecord | undefined>(benches.get(id)),
        idbRequest<ProjectRecord | undefined>(transaction.objectStore('projects').get(id)),
      ]);
      if ((current?.revision ?? null) !== expectedRevision || !project) {
        await done;
        if (!project) throw new BenchProjectMissingError();
        throw new BenchConflictError();
      }
      const record = {
        id,
        revision: projectUuid(),
        layout: bindLabBoard(versioned, project.project.board),
      };
      benches.put(record);
      updateBenchSummary(transaction, record);
      await done;
      notifyProjectLibrary();
      return record;
    } catch (cause) {
      abortTransaction(transaction);
      await done.catch(() => {});
      throw cause;
    }
  });
}
export async function selectSavedProject(id: string): Promise<void> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'meta'], 'readwrite');
    const done = transactionDone(transaction);
    if (!(await idbRequest(transaction.objectStore('projects').getKey(id)))) {
      await done;
      throw new ProjectNotFoundError('Проект из ссылки не найден в этом браузере.');
    }
    transaction.objectStore('meta').put(id, 'current');
    await done;
  });
}
export async function listProjects(): Promise<ProjectSummary[]> {
  return withDatabase(async (database) => {
    const transaction = database.transaction('summaries', 'readonly');
    const done = transactionDone(transaction);
    const values = (await idbRequest(
      transaction.objectStore('summaries').getAll(),
    )) as ProjectSummary[];
    await done;
    return values
      .map((value) => ({ ...value, benchRevision: value.benchRevision ?? null }))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  });
}
export async function deleteProject(
  id: string,
  expectedRevision: string,
  expectedBenchRevision: string | null,
): Promise<void> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(
      ['projects', 'summaries', 'meta', 'benches'],
      'readwrite',
      {
        durability: 'strict',
      },
    );
    const done = transactionDone(transaction);
    const projects = transaction.objectStore('projects');
    const benches = transaction.objectStore('benches');
    try {
      const [current, bench] = await Promise.all([
        idbRequest<ProjectRecord | undefined>(projects.get(id)),
        idbRequest<BenchRecord | undefined>(benches.get(id)),
      ]);
      if (!current || (current.revision ?? '') !== expectedRevision) {
        await done;
        throw new Error(
          t('Проект изменён или удалён в другой вкладке. Проверьте список проектов.'),
        );
      }
      if ((bench?.revision ?? null) !== expectedBenchRevision) {
        await done;
        throw new BenchConflictError();
      }
      projects.delete(id);
      benches.delete(id);
      transaction.objectStore('summaries').delete(id);
      if ((await idbRequest(transaction.objectStore('meta').get('current'))) === id)
        transaction.objectStore('meta').delete('current');
      await done;
    } catch (cause) {
      abortTransaction(transaction);
      await done.catch(() => {});
      throw cause;
    }
    localStore.removeItem(STORAGE_KEYS.labLayout(id));
    notifyProjectLibrary();
  });
}
export async function renameProject(id: string, name: string): Promise<Project> {
  const project = await loadProject(id);
  return saveProject({ ...project, name }, false, getProjectRevision(project));
}
export async function duplicateProject(id: string, name: string): Promise<Project> {
  await loadProjectBench(id); // Migrate any legacy bench before capturing both records.
  const [source, bench] = await withDatabase(async (database) => {
    const read = database.transaction(['projects', 'benches'], 'readonly');
    return Promise.all([
      idbRequest<ProjectRecord | undefined>(read.objectStore('projects').get(id)),
      idbRequest<BenchRecord | undefined>(read.objectStore('benches').get(id)),
      transactionDone(read),
    ]);
  });
  if (!source) throw new ProjectNotFoundError('Проект из ссылки не найден в этом браузере.');
  const copy: ProjectBackup = {
    ...identifyProject(source.project, true),
    name,
    ...(bench ? { labBench: bench.layout } : {}),
  };
  return saveProject(copy, false);
}
export function loadExample(
  example: Example,
  existingNames: string | readonly string[] = [],
): Project {
  const names = new Set(typeof existingNames === 'string' ? [existingNames] : existingNames);
  const copy = identifyProject(example.project, true);
  let suffix = 2;
  while (names.has(copy.name)) copy.name = `${example.project.name}-${suffix++}`;
  return markExampleOrigin(copy, example);
}
export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

/** Opening a saved project changes the selection, even when its files have not been edited. */
export async function getResumeProject(): Promise<ProjectSummary | undefined> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(['summaries', 'meta'], 'readonly');
    const done = transactionDone(transaction);
    const summaries = transaction.objectStore('summaries');
    const current = (await idbRequest(transaction.objectStore('meta').get('current'))) as
      string | undefined;
    const selected = current
      ? await idbRequest<ProjectSummary | undefined>(summaries.get(current))
      : undefined;
    const projects = selected ? [] : await idbRequest<ProjectSummary[]>(summaries.getAll());
    await done;
    return selected ?? projects.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  });
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
