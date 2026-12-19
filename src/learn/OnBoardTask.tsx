// «Проверить на плате» under a task: the learner's own answer, wrapped for the board and opened in
// the studio, where it is built and loaded.
import { useState } from 'react';
import { boards } from '../../shared/boards';
import { materializeCircuitProject } from '../../shared/schematic';
import { guidedLessons } from '../lib/learning-course';
import { t, withUrlLanguage } from '../lib/i18n';
import { useAccount } from './account/AccountProvider';
import { onBoardIds, type OnBoardId } from './content/onboard';
import {
  clockSpeeds,
  wrapForBoard,
  type ClockSpeed,
  type WrapResult,
} from './content/onboard-wrap';
import type { TaskDef } from './content/schema';
import { exerciseDraft } from './drafts';

type CodeTask = Extract<TaskDef, { kind: 'sim' | 'circuit' }>;

export default function OnBoardTask({
  pageId,
  task,
  title,
}: {
  pageId: string;
  task: CodeTask;
  title: string;
}) {
  const { user } = useAccount();
  const [open, setOpen] = useState(false);
  const [board, setBoard] = useState<OnBoardId>('tangnano20k');
  const [speed, setSpeed] = useState<ClockSpeed>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const exercise =
    task.kind === 'sim'
      ? (task.exercise ?? guidedLessons.find((lesson) => lesson.id === task.lessonId)?.exercise)
      : task.exercise;
  if (!exercise) return null;

  // The answer as it is saved now, or the starter when nothing was typed yet.
  function wrap(): WrapResult {
    const { project, config } = exercise!;
    const kind = task.kind === 'circuit' ? 'circuit' : 'draft';
    const saved = exerciseDraft(kind, pageId, user?.id ?? null).open();
    const design = {
      ...project,
      name: t('На плате: {lesson}', { lesson: title }),
      board,
      files: project.files.map((file, at) =>
        at === 0 && saved !== null ? { ...file, content: saved } : file,
      ),
    };
    try {
      return wrapForBoard(materializeCircuitProject(design), config, board, speed);
    } catch (error) {
      return { problem: error instanceof Error ? error.message : String(error) };
    }
  }
  const result = open ? wrap() : null;

  async function openInStudio() {
    const latest = wrap();
    if ('problem' in latest) return setProblem(latest.problem);
    setBusy(true);
    setProblem('');
    try {
      const { identifyProject, saveProject } = await import('../lib/projects');
      const saved = await saveProject(identifyProject(latest.project, true));
      location.assign(withUrlLanguage(`/?project=${saved.id}&tab=chip`));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  return (
    <details className="learn-onboard-task" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('Проверить на настоящей плате')}</summary>
      {result ? (
        <div className="learn-onboard">
          <label className="learn-onboard-row">
            <span>{t('Плата')}</span>
            <select
              aria-label={t('Плата')}
              value={board}
              onChange={(event) => setBoard(event.target.value as OnBoardId)}
            >
              {onBoardIds.map((item) => (
                <option key={item} value={item}>
                  {boards[item].name}
                </option>
              ))}
            </select>
          </label>
          {'problem' in result ? (
            <p className="learn-onboard-note" role="status">
              {result.problem}
            </p>
          ) : (
            <>
              {result.clocked ? (
                <label className="learn-onboard-row">
                  <span>{t('Такт')}</span>
                  <select
                    aria-label={t('Такт')}
                    value={result.speed}
                    onChange={(event) => setSpeed(event.target.value as ClockSpeed)}
                  >
                    {clockSpeeds.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <ul className="learn-onboard-notes">
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <button
                type="button"
                className="learn-onboard-open"
                disabled={busy}
                onClick={() => void openInStudio()}
              >
                {t('Открыть в студии и загрузить на плату')}
              </button>
              <p className="learn-onboard-note">
                {t(
                  'В студии: соберите проект во вкладке «Кристалл», затем «Подключение» → «Загрузить в SRAM».',
                )}
              </p>
            </>
          )}
          {problem ? (
            <p className="learn-onboard-note" role="alert">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
