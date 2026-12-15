import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../../../shared/types';
import { bindLabBoard } from '../../../shared/project-backup';
import {
  initialLabLayout,
  loadTutorialLayout,
  saveTutorialLayout,
  type LabLayout,
} from '../../lib/lab/runtime';
import {
  BenchSession,
  getProjectBenchSession,
  registerProjectBench,
  type BenchSaveState,
} from '../../lib/project-bench';
import { useLabHistory } from './useLabHistory';

export interface LabSaveBindings {
  ensureProjectSaved?: () => Promise<unknown>;
  onBenchSaveState?: (id: string, state: BenchSaveState) => void;
}

export function useLabBench(
  project: Project,
  tutorialKey: string | undefined,
  { ensureProjectSaved, onBenchSaveState }: LabSaveBindings,
) {
  const id = tutorialKey ? undefined : project.id;
  const key = tutorialKey ?? id ?? project.name;
  const [status, setStatus] = useState<{ key: string; state: BenchSaveState }>();
  const latest = useRef({ project, ensureProjectSaved, onBenchSaveState });
  latest.current = { project, ensureProjectSaved, onBenchSaveState };
  const session = useRef<BenchSession | null>(null);
  const loadRequest = useRef<AbortController | null>(null);
  const cancelLoad = useCallback(() => loadRequest.current?.abort(), []);
  const report = useCallback(
    (state: BenchSaveState) => {
      setStatus({ key, state });
      if (id) latest.current.onBenchSaveState?.(id, state);
    },
    [key, id],
  );
  const persist = useCallback(
    (layout: LabLayout) => {
      const current = session.current;
      if (current && current.id === id) {
        current.edit(layout);
        return;
      }
      if (!tutorialKey) return;
      try {
        saveTutorialLayout(tutorialKey, layout);
        report('saved');
      } catch {
        report('error');
      }
    },
    [report, id, tutorialKey],
  );
  const history = useLabHistory(
    () => (tutorialKey ? loadTutorialLayout(project, tutorialKey) : initialLabLayout(project)),
    persist,
  );
  const historyRef = useRef(history);
  historyRef.current = history;

  const reload = useCallback(async () => {
    const current = session.current;
    if (!current) return;
    cancelLoad();
    const request = new AbortController();
    loadRequest.current = request;
    report('loading');
    try {
      const layout = await current.load();
      if (request.signal.aborted) return;
      const currentProject = latest.current.project;
      historyRef.current.reset(
        layout ? bindLabBoard(layout, currentProject.board) : initialLabLayout(currentProject),
      );
      report('saved');
    } catch {
      if (!request.signal.aborted) report('error');
    }
  }, [cancelLoad, report]);

  useEffect(() => {
    if (!id) {
      const project = latest.current.project;
      historyRef.current.reset(
        tutorialKey ? loadTutorialLayout(project, tutorialKey) : initialLabLayout(project),
      );
      report('saved');
      return;
    }
    const ensure = async () => {
      if (latest.current.project.id === id) await latest.current.ensureProjectSaved?.();
    };
    const current = getProjectBenchSession(id) ?? new BenchSession(id, ensure, report);
    current.connect(ensure, report);
    session.current = current;
    const unregister = registerProjectBench(current);
    const draft = current.draftLayout();
    if (draft) {
      historyRef.current.reset(draft);
      void current.flush().catch(() => {});
    } else void reload();
    return () => {
      cancelLoad();
      unregister();
      session.current = null;
    };
  }, [id, reload, report, tutorialKey, cancelLoad]);

  const state = status?.key === key ? status.state : id ? 'loading' : 'saved';
  useEffect(() => {
    if (!id || (state !== 'saving' && state !== 'error' && state !== 'conflict')) return;
    function warnIfUnsaved(event: BeforeUnloadEvent) {
      if (!getProjectBenchSession(id!)?.draftLayout()) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warnIfUnsaved);
    return () => window.removeEventListener('beforeunload', warnIfUnsaved);
  }, [id, state]);
  return {
    history,
    persist,
    state,
    reload,
    retry: () => {
      if (session.current?.draftLayout()) void session.current.flush().catch(() => {});
      else if (session.current) void reload();
      else persist(historyRef.current.get());
    },
  };
}
