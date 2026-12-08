import { t } from '../lib/i18n';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { Project } from '../../shared/types';
import { useTheme } from '../hooks/useTheme';
import { guidedLessons } from '../lib/learning-course';
import { exerciseDraft } from './drafts';
import { useExerciseRun, type RunResult } from './useExerciseRun';
import type { Exercise } from './content/schema';
import { RestoreDraftButton } from './RestoreDraftButton';
import { Verdicts } from './Verdicts';

const SourceEditor = lazy(() =>
  import('../components/SourceEditor').then((module) => ({ default: module.SourceEditor })),
);

export type { RunResult as SimResult };

/**
 * The Verilog task: the lesson's own starter is the learner's file; «Проверить» runs it in the
 * simulator and compares the output with the lesson's cases, one by one.
 */
export function VerilogTask({
  pageId,
  owner,
  lessonId,
  given,
  solved,
  insert,
  onInsertApplied,
  onResult,
}: {
  /** The page: its draft is kept under this id. */
  pageId: string;
  owner: string | null;
  /** A lesson of the guided course whose exercise this is… */
  lessonId?: string;
  /** …or an exercise written in the book itself. */
  given?: Exercise;
  solved: boolean;
  /** Code from a page that a button asked to put into the editor. */
  insert?: { pageId: string; code: string } | null;
  onInsertApplied: (insert: { pageId: string; code: string }) => void;
  onResult: (result: RunResult | null) => void;
}) {
  const exercise = useMemo(
    () => given ?? guidedLessons.find((lesson) => lesson.id === lessonId)?.exercise ?? null,
    [given, lessonId],
  );
  const { theme } = useTheme();
  const [code, setCode] = useState('');
  const draft = useMemo(() => exerciseDraft('draft', pageId, owner), [pageId, owner]);
  const [draftError, setDraftError] = useState('');
  const run = useExerciseRun(onResult);
  const { reset } = run;

  useEffect(() => {
    reset();
    const saved = draft.load();
    setCode(saved !== null ? saved : (exercise?.project.files[0]?.content ?? ''));
  }, [draft, exercise, reset]);

  const project = useMemo<Project | null>(
    () =>
      exercise
        ? {
            ...exercise.project,
            id: '00000000-0000-4000-8000-00000000a001',
            files: exercise.project.files.map((file, index) =>
              index === 0 ? { ...file, content: code } : file,
            ),
          }
        : null,
    [exercise, code],
  );
  const edit = useCallback(
    (value: string) => {
      reset();
      setCode(value);
      const result = draft.save(value);
      setDraftError(
        result === 'saved'
          ? ''
          : result === 'too-large'
            ? t('Черновик слишком большой. Новая версия не сохранена.')
            : t('Не удалось сохранить черновик в браузере.'),
      );
    },
    [draft, reset],
  );
  const applied = useRef<typeof insert>(null);
  useEffect(() => {
    if (!insert || insert.pageId !== pageId || applied.current === insert) return;
    applied.current = insert;
    edit(insert.code);
    onInsertApplied(insert);
  }, [edit, insert, onInsertApplied, pageId]);

  if (!exercise || !project)
    return <p className="learn-note">{t('Для этого задания нет проверки.')}</p>;

  return (
    <div className="learn-sim">
      <div className="learn-sim-editor">
        <Suspense fallback={<p className="learn-note">{t('Загружаем редактор…')}</p>}>
          <SourceEditor
            // The language switch changes the name of the file, and Monaco keeps a model per
            // name: without the key it would show the stale model instead of the saved draft.
            key={project.files[0]!.name}
            source={project.files[0]!}
            project={project}
            syntaxAvailable
            synthesisBusy={false}
            projectId={project.id!}
            theme={theme}
            saveState={draftError ? 'error' : 'saved'}
            diagnostics={[]}
            onChange={edit}
            onMount={() => undefined}
            onSelectLine={() => undefined}
          />
        </Suspense>
      </div>
      <div className="learn-sim-bar">
        <button
          type="button"
          className="button primary"
          disabled={run.busy}
          onClick={() => void run.check(project, exercise, code)}
        >
          <Play size={14} /> {run.busy ? t('Проверяем…') : t('Проверить')}
        </button>
        <button
          type="button"
          className="button subtle"
          disabled={run.busy}
          onClick={() => edit(exercise.project.files[0]?.content ?? '')}
        >
          {t('Вернуть заготовку')}
        </button>
        <RestoreDraftButton draft={draft} disabled={run.busy} onRestore={edit} />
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
