// «Проверить на плате» under a task: the learner's own answer, wrapped for the board and opened in
// the studio, where it is built and loaded.
import { ChevronDown, Cpu } from 'lucide-react';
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
    <details className="ob-card" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <Cpu size={18} aria-hidden="true" />
        <span>{t('Проверить на настоящей плате')}</span>
        <ChevronDown className="ob-chevron" size={18} aria-hidden="true" />
      </summary>
      {result ? (
        <div className="ob-body">
          <Choice
            label={t('Плата')}
            value={board}
            options={onBoardIds.map((id) => ({ id, label: boards[id].name }))}
            onChange={setBoard}
          />
          {'problem' in result ? (
            <p className="ob-note" role="status">
              {result.problem}
            </p>
          ) : (
            <>
              {result.clocked ? (
                <Choice
                  label={t('Такт')}
                  value={result.speed}
                  options={clockSpeeds}
                  onChange={setSpeed}
                />
              ) : null}
              <ul className="ob-pins">
                {result.notes.map((note) => (
                  <li key={note.at + note.does}>
                    <b>{note.at}</b>
                    <span>{note.does}</span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="ob-open"
                disabled={busy}
                onClick={() => void openInStudio()}
              >
                {t('Открыть в студии')}
              </button>
              <p className="ob-note">
                {t('Дальше: «Кристалл» — собрать, «Подключение» — загрузить в SRAM.')}
              </p>
            </>
          )}
          {problem ? (
            <p className="ob-note" role="alert">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

/** A choice of a few, all in sight. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="ob-choice" role="group" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      <div>
        {options.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === value}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
