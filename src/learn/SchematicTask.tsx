import { t } from '../lib/i18n';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import { parseCircuit } from '../../shared/schematic';
import type { Project } from '../../shared/types';
import { exerciseDraft } from './drafts';
import type { CircuitExercise } from './content/schema';
import { useExerciseRun, type RunResult } from './useExerciseRun';
import { RestoreDraftButton } from './RestoreDraftButton';
import { Verdicts } from './Verdicts';

const CircuitEditor = lazy(() =>
  import('../components/CircuitEditor').then((module) => ({ default: module.CircuitEditor })),
);

const isSchematic = (name: string) => name.endsWith('.ysch');

/**
 * The schematic task: the learner draws the circuit from blocks in the same editor as the
 * studio, and «Проверить» turns it into Verilog and runs it in the simulator against the cases.
 */
export function SchematicTask({
  pageId,
  owner,
  exercise,
  solved,
  onResult,
}: {
  pageId: string;
  owner: string | null;
  exercise: CircuitExercise;
  solved: boolean;
  onResult: (result: RunResult | null) => void;
}) {
  const starter = useMemo<Project>(
    () => ({ ...exercise.project, id: '00000000-0000-4000-8000-00000000c001' }),
    [exercise],
  );
  const [project, setProject] = useState<Project>(starter);
  const draft = useMemo(() => exerciseDraft('circuit', pageId, owner), [pageId, owner]);
  const [draftError, setDraftError] = useState('');
  const run = useExerciseRun(onResult);
  const { reset } = run;

  // Old drafts may contain truncated JSON.
  useEffect(() => {
    reset();
    const saved = draft.load();
    if (saved !== null) {
      try {
        parseCircuit(saved);
      } catch {
        setProject(starter);
        setDraftError(t('Сохранённый черновик схемы повреждён.'));
        return;
      }
    }
    const name = starter.files.find((file) => isSchematic(file.name))?.name;
    setProject(
      saved !== null && name
        ? {
            ...starter,
            files: starter.files.map((file) =>
              file.name === name ? { ...file, content: saved } : file,
            ),
          }
        : starter,
    );
  }, [draft, starter, reset]);

  const source = project.files.find((file) => isSchematic(file.name));
  if (!source) return <p className="learn-note">{t('В этом задании нет схемы.')}</p>;
  const change = (next: Project) => {
    reset();
    setProject(next);
    const content = next.files.find((file) => isSchematic(file.name))?.content;
    if (content === undefined) return;
    const result = draft.save(content);
    setDraftError(
      result === 'saved'
        ? ''
        : result === 'too-large'
          ? t('Черновик слишком большой. Новая версия не сохранена.')
          : t('Не удалось сохранить черновик в браузере.'),
    );
  };
  return (
    <div className="learn-sim">
      <div className="learn-circuit">
        <Suspense fallback={<p className="learn-note">{t('Открываем конструктор…')}</p>}>
          <CircuitEditor
            key={`${pageId}:${source.name}`}
            project={project}
            source={source}
            busy={run.busy}
            onChange={change}
            onPins={() => undefined}
          />
        </Suspense>
      </div>
      <div className="learn-sim-bar">
        <button
          type="button"
          className="button primary"
          disabled={run.busy}
          onClick={() => void run.check(project, exercise, source.content)}
        >
          <Play size={14} /> {run.busy ? t('Проверяем…') : t('Проверить')}
        </button>
        <button
          type="button"
          className="button subtle"
          disabled={run.busy}
          onClick={() => {
            draft.clear();
            setDraftError('');
            reset();
            setProject(starter);
          }}
        >
          {t('Начать схему заново')}
        </button>
        <RestoreDraftButton
          draft={draft}
          disabled={run.busy}
          onRestore={(content) => {
            try {
              parseCircuit(content);
            } catch {
              setDraftError(t('Сохранённый черновик схемы повреждён.'));
              return;
            }
            change({
              ...project,
              files: project.files.map((file) =>
                file.name === source.name ? { ...file, content } : file,
              ),
            });
          }}
        />
        {solved && !run.verdicts ? (
          <span className="learn-ok">{t('Задание уже выполнено')}</span>
        ) : null}
      </div>
      {draftError ? (
        <p role="alert" className="learn-note">
          {draftError}
        </p>
      ) : null}
      <Verdicts verdicts={run.verdicts} error={run.error} />
    </div>
  );
}
