import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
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
  subscribeProjectLibrary,
  validateProject,
} from '../lib/projects';
import type { ProjectSummary } from '../lib/projects';
import { flushProjectBench, getProjectBenchSession } from '../lib/project-bench';
import { starterProject } from '../lib/starter-project';
import { t } from '../../shared/i18n';

export function useProjectStore(initialId?: string) {
  const initialProjectId = useRef(initialId).current;
  const [project, setProjectState] = useState<Project>(() =>
    identifyProject(starterProject(), true),
  );
  const [savedProjects, setSavedProjects] = useState<ProjectSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [storageError, setStorageError] = useState('');
  const projectRef = useRef(project);
  const writeQueue = useRef(Promise.resolve());
  const saved = useRef<Project | null>(null);
  const untouched = useRef(project);
  const libraryRequest = useRef(0);
  const pendingWrites = useRef(0);
  const offlineProject = useRef<string | undefined>(undefined);
  const offlineBench = useRef<string | undefined>(undefined);
  const setProject = useCallback<Dispatch<SetStateAction<Project>>>((update) => {
    const next = typeof update === 'function' ? update(projectRef.current) : update;
    projectRef.current = next;
    setProjectState(next);
  }, []);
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
        const active = projectRef.current;
        const benchDraft = active.id && getProjectBenchSession(active.id)?.draftLayout();
        if (getProjectSnapshot(active) === initialSnapshot && !benchDraft) {
          saved.current = getProjectRevision(current) === undefined ? null : current;
          untouched.current = current;
          setProject(current);
        } else {
          // Keep the recovered selection current while saving offline edits.
          if (getProjectRevision(current) !== undefined) offlineProject.current = active.id;
          if (benchDraft) offlineBench.current = active.id;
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
  }, [initialProjectId, initialSnapshot, setProject]);

  const refreshProjects = useCallback(async () => {
    const request = ++libraryRequest.current;
    const library = await listProjects();
    if (request === libraryRequest.current) setSavedProjects(library);
  }, []);

  useEffect(() => {
    if (!restored) return;
    const refresh = () => void refreshProjects().catch(() => {});
    const unsubscribe = subscribeProjectLibrary(refresh);
    refresh();
    return unsubscribe;
  }, [refreshProjects, restored]);

  const flushSave = useCallback(
    (value = projectRef.current): Promise<Project> => {
      if (!restored) return Promise.reject(new Error(t('Не удалось открыть сохранённые проекты.')));
      pendingWrites.current++;
      const write = writeQueue.current.then(async () => {
        if (projectRef.current.id !== value.id) return value;
        const base = saved.current?.id === value.id ? saved.current : null;
        if (base && getProjectSnapshot(base) === getProjectSnapshot(value)) return base;
        if (projectRef.current === value) setSaveState('saving');
        const result = await saveProject(
          value,
          offlineProject.current !== value.id,
          (base && getProjectRevision(base)) ?? null,
        );
        saved.current = result;
        if (offlineBench.current && offlineBench.current === result.id) {
          offlineBench.current = undefined;
          void flushProjectBench(result.id).catch(() => {});
        }
        void refreshProjects().catch(() => {});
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
    [refreshProjects, restored],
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

  useEffect(() => {
    const hasUnsavedSource = () =>
      getProjectSnapshot(projectRef.current) !==
      getProjectSnapshot(saved.current ?? untouched.current);
    if (!ready || !hasUnsavedSource()) return;
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedSource()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnIfUnsaved);
    return () => window.removeEventListener('beforeunload', warnIfUnsaved);
  }, [project, ready, saveState]);

  const saveCopy = useCallback(
    async (next: Project) => {
      const copy = await saveProject(next, false);
      void refreshProjects().catch(() => {});
      return copy;
    },
    [refreshProjects],
  );
  const selectProject = useCallback(
    (next: Project) => {
      offlineProject.current = undefined;
      const revision = getProjectRevision(next);
      saved.current = revision === undefined ? null : next;
      setProject(next);
      setSaveState(revision === undefined ? 'saving' : 'saved');
      setStorageError('');
      if (revision !== undefined && next.id) {
        const id = next.id;
        const select = writeQueue.current.then(() => selectSavedProject(id));
        writeQueue.current = select.catch(() => {});
        void select.catch((cause: unknown) => {
          if (projectRef.current.id !== id) return;
          setSaveState('error');
          setStorageError(
            cause instanceof Error ? cause.message : t('Не удалось сохранить проект.'),
          );
        });
      }
    },
    [setProject],
  );
  const remove = useCallback(
    async ({ id, revision, benchRevision }: ProjectSummary) => {
      await writeQueue.current;
      try {
        await deleteProject(id, revision, benchRevision);
      } finally {
        await refreshProjects().catch(() => {});
      }
    },
    [refreshProjects],
  );
  const duplicate = useCallback(
    async (id: string, name: string) => {
      await writeQueue.current;
      const copy = await duplicateProject(id, name);
      void refreshProjects().catch(() => {});
      return copy;
    },
    [refreshProjects],
  );
  const rename = useCallback(
    async (id: string, name: string) => {
      const active = projectRef.current;
      if (active.id === id) {
        const renamed = await flushSave(validateProject({ ...active, name }));
        if (projectRef.current.id === id)
          setProject((latest) => (latest === active ? renamed : { ...latest, name: renamed.name }));
        return;
      }
      await writeQueue.current;
      await renameProject(id, name);
      await refreshProjects().catch(() => {});
    },
    [flushSave, refreshProjects, setProject],
  );
  return {
    project,
    setProject,
    selectProject,
    saveCopy,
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
