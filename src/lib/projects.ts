import type { Project } from '../../shared/types';
import { validateProject } from '../../shared/project-validation';
import { t } from '../../shared/i18n';
import type { Example } from './examples';
import { starterProject } from './starter-project';
import { markExampleOrigin } from './example-origin';
import { DATABASES, localStore, sessionStore, STORAGE_KEYS } from './storage';
export { validateProject };
export type { Example };

export interface ProjectSummary {
  id: string;
  name: string;
  top: string;
  fileCount: number;
  updatedAt: number;
  revision: string;
}
interface ProjectRecord {
  id: string;
  revision?: string;
  project: Project;
  updatedAt: number;
}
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
function summary(record: ProjectRecord): ProjectSummary {
  return {
    id: record.id,
    name: record.project.name,
    top: record.project.top,
    fileCount: record.project.files.length,
    updatedAt: record.updatedAt,
    revision: record.revision ?? '',
  };
}
async function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined')
    throw new Error(
      'Браузер не предоставляет IndexedDB. Проект доступен в памяти; сохранение недоступно.',
    );
  const request = indexedDB.open(DATABASES.projects.name, DATABASES.projects.version);
  request.onupgradeneeded = (event) => {
    if (event.oldVersion === 0) {
      request.result.createObjectStore('projects', { keyPath: 'id' });
      request.result.createObjectStore('summaries', { keyPath: 'id' });
      request.result.createObjectStore('meta');
      return;
    }
    const transaction = request.transaction!;
    const summaries = transaction.objectStore('summaries');
    const scan = transaction.objectStore('projects').openCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (!cursor) return;
      summaries.put(summary(cursor.value as ProjectRecord));
      cursor.continue();
    };
  };
  return idbRequest(request);
}
function readLegacy(): {
  library: string | null;
  current: string | null;
  projects: Project[];
  selected?: Project;
  libraryValid: boolean;
} | null {
  let library: string | null, current: string | null;
  try {
    library = localStore.getItemStrict(STORAGE_KEYS.legacyProjects);
    current = localStore.getItemStrict(STORAGE_KEYS.legacyCurrentProject);
  } catch {
    return null;
  }
  const projects: Project[] = [];
  let libraryValid = true;
  try {
    const values: unknown = JSON.parse(library ?? '{}');
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      for (const value of Object.values(values)) {
        try {
          projects.push(identifyProject(validateProject(value), true));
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
      selected = {
        ...identifyProject(selected, true),
        id: existing >= 0 ? projects[existing].id : projectUuid(),
      };
      if (existing >= 0) projects[existing] = selected;
      else projects.push(selected);
    }
  } catch {
    /* Invalid legacy keys are retained for recovery. */
  }
  return { library, current, projects, selected, libraryValid };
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
  const transaction = database.transaction(['projects', 'summaries', 'meta'], 'readwrite');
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
      summaries.put(summary(record));
    });
    const meta = transaction.objectStore('meta');
    if (legacy.selected && !(await idbRequest(meta.get('current'))))
      meta.put(legacy.selected.id, 'current');
    transaction.objectStore('meta').put(true, 'migrated');
    await done;
  } catch (cause) {
    try {
      transaction.abort();
    } catch {
      /* The transaction may already have aborted. */
    }
    await done.catch(() => {});
    throw cause;
  }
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
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'summaries', 'meta'], 'readwrite', {
      durability: 'strict',
    });
    const done = transactionDone(transaction);
    const projects = transaction.objectStore('projects');
    const existing = await idbRequest<ProjectRecord | undefined>(projects.get(validated.id!));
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
    projects.put(record);
    transaction.objectStore('summaries').put(summary(record));
    if (makeCurrent) transaction.objectStore('meta').put(record.id, 'current');
    await done;
    revisions.set(validated, revision);
    revisions.set(project, revision);
    return validated;
  });
}
export async function selectSavedProject(id: string): Promise<void> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'meta'], 'readwrite');
    const done = transactionDone(transaction);
    if (await idbRequest(transaction.objectStore('projects').getKey(id)))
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
    return values.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  });
}
export async function deleteProject(id: string, expectedRevision: string): Promise<void> {
  return withDatabase(async (database) => {
    const transaction = database.transaction(['projects', 'summaries', 'meta'], 'readwrite', {
      durability: 'strict',
    });
    const done = transactionDone(transaction);
    const projects = transaction.objectStore('projects');
    const current = await idbRequest<ProjectRecord | undefined>(projects.get(id));
    if (!current || (current.revision ?? '') !== expectedRevision) {
      await done;
      throw new Error(t('Проект изменён или удалён в другой вкладке. Проверьте список проектов.'));
    }
    projects.delete(id);
    transaction.objectStore('summaries').delete(id);
    if ((await idbRequest(transaction.objectStore('meta').get('current'))) === id)
      transaction.objectStore('meta').delete('current');
    await done;
  });
}
export async function renameProject(id: string, name: string): Promise<Project> {
  const project = await loadProject(id);
  return saveProject({ ...project, name }, false, getProjectRevision(project));
}
export async function duplicateProject(id: string, name: string): Promise<Project> {
  const project = identifyProject(await loadProject(id), true);
  return saveProject({ ...project, name });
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
