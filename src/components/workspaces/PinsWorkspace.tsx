import { Suspense } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { BuildResult, Project, SourceFile } from '../../../shared/types';
import { hasSameHdlSources } from '../../lib/pin-planner';
import { PanelBoundary } from '../PanelBoundary';
import { PinPlanner } from './lazy-panels';
import { ProjectSourceEditor, type EditorBindings } from './ProjectSourceEditor';
import { SaylinxPins } from './SaylinxPins';
import { t } from '../../lib/i18n';

/** Вкладка «Выводы»: планировщик выводов; редактор .cst передаётся ему как render-prop. */
export function PinsWorkspace({
  project,
  setProject,
  build,
  buildSnapshot,
  busy,
  onSynthesize,
  constraintsSource,
  onSelectFile,
  plannerSignal,
  editor,
}: {
  project: Project;
  setProject: Dispatch<SetStateAction<Project>>;
  build: BuildResult | null;
  buildSnapshot: string;
  busy: boolean;
  onSynthesize: () => void;
  constraintsSource: SourceFile | undefined;
  onSelectFile: (name: string) => void;
  plannerSignal: string;
  editor: EditorBindings;
}) {
  return (
    <div
      id="panel-constraints"
      role="tabpanel"
      aria-labelledby="tab-constraints"
      className="pin-workspace"
    >
      <PanelBoundary name={t('назначение выводов')} resetKey={project.id}>
        {project.board === 'saylinx' ? (
          <SaylinxPins
            project={project}
            setProject={setProject}
            source={constraintsSource}
            onSelectFile={onSelectFile}
            editor={editor}
          />
        ) : (
          <Suspense fallback={<div className="editor-loading">{t('Открываем выводы…')}</div>}>
            <PinPlanner
              key={project.id}
              project={project}
              rtl={hasSameHdlSources(project, buildSnapshot) ? build?.rtl : undefined}
              busy={busy}
              onSynthesize={onSynthesize}
              activeFile={constraintsSource?.name}
              onSelectFile={onSelectFile}
              initialSignal={plannerSignal}
              onChange={setProject}
              renderEditor={(source, line?: number) => (
                <ProjectSourceEditor
                  key={line === undefined ? undefined : `${source.name}:${line}`}
                  source={source}
                  {...editor}
                  onMount={(name, codeEditor) => {
                    editor.onMount(name, codeEditor);
                    if (line === undefined) return;
                    requestAnimationFrame(() => {
                      if (!codeEditor.getDomNode()?.isConnected) return;
                      codeEditor.setPosition({ lineNumber: line, column: 1 });
                      codeEditor.revealLineInCenter(line);
                      codeEditor.focus();
                    });
                  }}
                />
              )}
            />
          </Suspense>
        )}
      </PanelBoundary>
    </div>
  );
}
