import { Suspense } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { BuildResult } from '../../../shared/types';
import type { ProjectHubView } from '../ProjectHub';
import type { useProjectStore } from '../../hooks/useProjectStore';
import type { OpenProject } from '../../hooks/useProjectSwitch';
import { identifyProject, loadProject } from '../../lib/projects';
import { starterProject } from '../../lib/starter-project';
import { ProjectHub } from './lazy-panels';
import { t } from '../../lib/i18n';

type Store = ReturnType<typeof useProjectStore>;

/** Окно проектов: создание, открытие, переименование, копия и удаление проектов библиотеки. */
export function ProjectHubHost({
  store,
  busyRef,
  build,
  buildFresh,
  initialStart,
  initialView,
  openProject,
  renderSync,
  onClose,
  onImport,
  onImportFolder,
}: {
  store: Pick<
    Store,
    'project' | 'projectRef' | 'savedProjects' | 'flushSave' | 'remove' | 'duplicate' | 'rename'
  >;
  busyRef: RefObject<boolean>;
  build: BuildResult | null;
  buildFresh: boolean;
  initialStart: string | undefined;
  initialView: ProjectHubView;
  openProject: OpenProject;
  renderSync: (onBusyChange: (busy: boolean) => void) => ReactNode;
  onClose: () => void;
  onImport: () => void;
  onImportFolder: () => void;
}) {
  const { project, projectRef, savedProjects, flushSave, remove, duplicate, rename } = store;
  return (
    <Suspense fallback={null}>
      <ProjectHub
        project={project}
        projects={savedProjects}
        build={build}
        buildFresh={buildFresh}
        initialStart={initialStart}
        initialView={initialView}
        renderSync={renderSync}
        onClose={onClose}
        onCreate={async (next) => {
          if (busyRef.current) throw new Error(t('Дождитесь окончания синтеза.'));
          await openProject(identifyProject(next, true));
        }}
        onOpen={async (id) => {
          await openProject(() => loadProject(id));
        }}
        onImport={onImport}
        onImportFolder={onImportFolder}
        onSave={async () => {
          await flushSave();
        }}
        onRename={rename}
        onDuplicate={async (id, name) => {
          await openProject(() => duplicate(id, name));
        }}
        onDelete={async (entry) => {
          if (entry.id === projectRef.current.id) await flushSave();
          await remove(entry);
          if (projectRef.current.id === entry.id)
            await openProject(identifyProject(starterProject(), true), { savePrevious: false });
        }}
      />
    </Suspense>
  );
}
