import { useCallback, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Project } from '../../shared/types';
import { getProjectRevision } from '../lib/projects';

export type ProjectSelection = () => boolean;
export type OpenProject = (
  next: Project | (() => Promise<Project>),
  options?: { savePrevious?: boolean; isCurrent?: ProjectSelection },
) => Promise<boolean>;

/**
 * Единственный путь смены открытого проекта: сохраняет прежний, сбрасывает сборку и вызывает
 * `onOpened`, где студия сбрасывает свои выборы. Во время синтеза проект не меняется.
 */
export function useProjectSwitch({
  busyRef,
  projectRef,
  flushSave,
  saveCopy,
  resetBuild,
  selectProject,
  onOpened,
}: {
  busyRef: RefObject<boolean>;
  projectRef: RefObject<Project>;
  flushSave: (project: Project) => Promise<Project>;
  saveCopy: (project: Project) => Promise<Project>;
  resetBuild: () => void;
  selectProject: (project: Project) => void;
  /** Вызывается после установки нового проекта; должна быть стабильной (useCallback). */
  onOpened: (project: Project) => void;
}) {
  /** Растёт при каждой смене проекта: панели диаграмм начинают с чистого листа. */
  const [projectSession, setProjectSession] = useState(0);
  const selectionGeneration = useRef(0);
  const beginSelection = useCallback((): ProjectSelection => {
    const generation = ++selectionGeneration.current;
    return () => selectionGeneration.current === generation && !busyRef.current;
  }, [busyRef]);
  const openProject = useCallback<OpenProject>(
    async (prepare, { savePrevious = true, isCurrent = beginSelection() } = {}) => {
      if (!isCurrent()) return false;
      try {
        // Project creation and loading may await modules or storage while the editor stays live.
        let previousRevision: string | undefined;
        if (savePrevious) {
          previousRevision = getProjectRevision(await flushSave(projectRef.current));
          if (!isCurrent()) return false;
        }
        let next = typeof prepare === 'function' ? await prepare() : prepare;
        if (!isCurrent()) return false;
        if (getProjectRevision(next) === undefined) {
          next = await saveCopy(next);
          if (!isCurrent()) return false;
        }
        if (savePrevious) {
          let previous: Project;
          let persisted: Project;
          do {
            previous = projectRef.current;
            persisted = await flushSave(previous);
            if (!isCurrent()) return false;
          } while (previous !== projectRef.current);
          // The prepared copy can be newer than this tab's unchanged snapshot.
          if (persisted.id === next.id && getProjectRevision(persisted) !== previousRevision)
            next = persisted;
        }
        // Commit the visible selection and enqueue the current-project pointer together.
        resetBuild();
        selectProject(next);
        setProjectSession((value) => value + 1);
        onOpened(next);
        return true;
      } catch (cause) {
        if (isCurrent()) throw cause;
        return false;
      }
    },
    [beginSelection, projectRef, flushSave, saveCopy, resetBuild, selectProject, onOpened],
  );
  return { openProject, beginSelection, projectSession };
}
