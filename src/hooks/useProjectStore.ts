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
  ProjectNotFoundError,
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
  const [restored, setRestored] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [storageError, setStorageError] = useState('');
  const projectRef = useRef(project);
  const writeQueue = useRef(Promise.resolve());
  const saved = useRef<Project | null>(null);
  const pendingWrites = useRef(0);
  const offlineProject = useRef<string | undefined>(undefined);
  projectRef.current = project;
  // The same snapshot is used by synthesis, missions and physical build freshness.
  const projectSnapshot = useMemo(() => getProjectSnapshot(project), [project]);
  const initialSnapshot = useRef(projectSnapshot).current;

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;
    async function restore() {
      let missing: ProjectNotFoundError | undefined;
      try {
        const [current, library] = await Promise.all([
          loadProject(initialProjectId).catch((cause: unknown) => {
            if (!(cause instanceof ProjectNotFoundError)) throw cause;
            missing = cause;
            return loadProject();
          }),
          listProjects(),
        ]);
        if (disposed) return;
        if (getProjectSnapshot(projectRef.current) === initialSnapshot) {
          saved.current = getProjectRevision(current) === undefined ? null : current;
          projectRef.current = current;
          setProject(current);
        } else {
          // Keep the recovered selection current while saving offline edits.
          if (getProjectRevision(current) !== undefined)
            offlineProject.current = projectRef.current.id;
        }
        setSavedProjects(library);
        setStorageError(missing?.message ?? '');
        setSaveState(missing ? 'error' : 'saved');
        setRestored(true);
        setReady(true);
      } catch (cause) {
        if (disposed) return;
        setStorageError(
          cause instanceof Error ? cause.message : t('Не удалось открыть сохранённые проекты.'),
        );
        setSaveState('error');
        setReady(true);
        retry = window.setTimeout(restore, 500);
      }
    }
    void restore();
    return () => {
      disposed = true;
      clearTimeout(retry);
    };
  }, [initialProjectId, initialSnapshot]);

  const flushSave = useCallback(
    (value = projectRef.current): Promise<Project> => {
      if (!restored) return Promise.reject(new Error(t('Не удалось открыть сохранённые проекты.')));
      pendingWrites.current++;
      const write = writeQueue.current.then(async () => {
        const base = saved.current?.id === value.id ? saved.current : null;
        if (base && getProjectSnapshot(base) === getProjectSnapshot(value)) return base;
        if (projectRef.current === value) setSaveState('saving');
        const result = await saveProject(
          value,
          offlineProject.current !== value.id,
          (base && getProjectRevision(base)) ?? null,
        );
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
    },
    [restored],
  );

  useEffect(() => {
    if (!restored) return;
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
  }, [project, projectSnapshot, restored, flushSave]);

  useEffect(() => {
    if (!restored) return;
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
  }, [restored, flushSave]);

  const selectProject = useCallback((next: Project) => {
    offlineProject.current = undefined;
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
