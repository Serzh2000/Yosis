import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../../shared/types';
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
  selectSavedProject,
} from '../lib/projects';
import type { ProjectSummary } from '../lib/projects';
import { starterProject } from '../lib/starter-project';
import { t } from '../../shared/i18n';

export function useProjectStore(initialId?: string) {
  const initialProjectId = useRef(initialId).current;
  const [project, setProject] = useState<Project>(() => identifyProject(starterProject(), true));
  const [savedProjects, setSavedProjects] = useState<ProjectSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [storageError, setStorageError] = useState('');
  const projectRef = useRef(project);
  const writeQueue = useRef(Promise.resolve());
  const saved = useRef<Project | null>(null);
  const pendingWrites = useRef(0);
  projectRef.current = project;
  // The same snapshot is used by synthesis, missions and physical build freshness.
  const projectSnapshot = useMemo(() => getProjectSnapshot(project), [project]);

  useEffect(() => {
    let disposed = false;
    void Promise.all([loadProject(initialProjectId), listProjects()])
      .then(([current, library]) => {
        if (disposed) return;
        saved.current = getProjectRevision(current) === undefined ? null : current;
        setProject(current);
        setSavedProjects(library);
        setStorageError('');
        setReady(true);
      })
      .catch(async (cause) => {
        if (disposed) return;
        setStorageError(
          cause instanceof Error ? cause.message : t('Не удалось открыть сохранённые проекты.'),
        );
        // A link may refer to another browser. Preserve this browser's selected project.
        if (initialProjectId) {
          try {
            const current = await loadProject();
            if (!disposed) {
              saved.current = getProjectRevision(current) === undefined ? null : current;
              setProject(current);
            }
          } catch {
            /* The editor still opens with a fresh example. */
          }
        }
        if (!disposed) {
          setSaveState('error');
          setReady(true);
        }
      });
    return () => {
      disposed = true;
    };
  }, [initialProjectId]);

  const flushSave = useCallback((value = projectRef.current): Promise<Project> => {
    pendingWrites.current++;
    const write = writeQueue.current.then(async () => {
      const base = saved.current?.id === value.id ? saved.current : null;
      if (base && getProjectSnapshot(base) === getProjectSnapshot(value)) return base;
      if (projectRef.current === value) setSaveState('saving');
      const result = await saveProject(value, true, (base && getProjectRevision(base)) ?? null);
      saved.current = result;
      setSavedProjects((previous) => [
        {
          id: result.id!,
          name: result.name,
          top: result.top,
          fileCount: result.files.length,
          updatedAt: Date.now(),
          revision: getProjectRevision(result)!,
        },
        ...previous.filter((item) => item.id !== result.id),
      ]);
      return result;
    });
    writeQueue.current = write.then(
      () => {},
      () => {},
    );
    return write
      .finally(() => pendingWrites.current--)
      .then((saved) => {
        if (projectRef.current === value) {
          setSaveState('saved');
          setStorageError('');
        }
        return saved;
      })
      .catch((cause) => {
        if (projectRef.current === value) {
          setSaveState('error');
          setStorageError(
            cause instanceof Error ? cause.message : t('Не удалось сохранить проект.'),
          );
        }
        throw cause;
      });
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (
      !pendingWrites.current &&
      saved.current &&
      getProjectSnapshot(saved.current) === projectSnapshot
    ) {
      setSaveState((state) => (state === 'saving' ? 'saved' : state));
      return;
    }
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      if (projectRef.current === project) void flushSave(project).catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [project, projectSnapshot, ready, flushSave]);

  useEffect(() => {
    if (!ready) return;
    const flush = () => {
      void flushSave().catch(() => {});
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [ready, flushSave]);

  const selectProject = useCallback((next: Project) => {
    const revision = getProjectRevision(next);
    saved.current = revision === undefined ? null : next;
    projectRef.current = next;
    setProject(next);
    setSaveState(revision === undefined ? 'saving' : 'saved');
    setStorageError('');
    if (revision !== undefined && next.id) {
      const id = next.id;
      const select = writeQueue.current.then(() => selectSavedProject(id));
      writeQueue.current = select.catch(() => {});
      void select.catch((cause: unknown) => {
        setSaveState('error');
        setStorageError(cause instanceof Error ? cause.message : t('Не удалось сохранить проект.'));
      });
    }
  }, []);
  const remove = useCallback(async (id: string, revision: string) => {
    await writeQueue.current;
    try {
      await deleteProject(id, revision);
    } catch (cause) {
      await listProjects().then(setSavedProjects, () => {});
      throw cause;
    }
    setSavedProjects((previous) => previous.filter((item) => item.id !== id));
  }, []);
  const duplicate = useCallback(async (id: string, name: string) => {
    await writeQueue.current;
    const copy = await duplicateProject(id, name);
    setSavedProjects(await listProjects());
    return copy;
  }, []);
  const rename = useCallback(async (id: string, name: string) => {
    await writeQueue.current;
    await renameProject(id, name);
    setSavedProjects(await listProjects());
  }, []);
  return {
    project,
    setProject,
    selectProject,
    projectRef,
    projectSnapshot,
    savedProjects,
    ready,
    saveState,
    storageError,
    flushSave,
    remove,
    duplicate,
    rename,
  };
}
