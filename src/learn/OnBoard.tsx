import { useId, useState } from 'react';
import { boards } from '../../shared/boards';
import { t, withUrlLanguage } from '../lib/i18n';
import {
  onBoardCode,
  onBoardConstraints,
  onBoardIds,
  onBoardPins,
  onBoardPorts,
  onBoardProblem,
  onBoardProject,
  onBoardSpecs,
  onBoardTable,
  type OnBoardId,
} from './content/onboard';
import { Markdown } from './Blocks';

export function OnBoard({ lessonId, title }: { lessonId: string; title: string }) {
  const spec = onBoardSpecs[lessonId]!;
  const id = useId();
  const [board, setBoard] = useState<OnBoardId>('tangnano20k');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const wrong = onBoardProblem(spec, board, chosen);
  const pins = onBoardPins(board);

  async function openInStudio() {
    setBusy(true);
    setProblem('');
    try {
      // A new project of its own: whatever the learner had open in the studio stays as it was.
      const { identifyProject, saveProject } = await import('../lib/projects');
      const saved = await saveProject(
        identifyProject(
          onBoardProject(spec, board, chosen, t('На плате: {lesson}', { lesson: title })),
          true,
        ),
      );
      location.assign(withUrlLanguage(`/?project=${saved.id}&tab=chip`));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  return (
    <section className="learn-onboard" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('Теперь на настоящей плате')}</h3>
      <Markdown md={spec.intro} />
      <pre className="learn-onboard-code">
        <code>{onBoardCode(spec)}</code>
      </pre>
      <label className="learn-onboard-row">
        <span>{t('Плата')}</span>
        <select
          aria-label={t('Плата')}
          value={board}
          onChange={(event) => {
            setBoard(event.target.value as OnBoardId);
            setChosen({});
          }}
        >
          {onBoardIds.map((item) => (
            <option key={item} value={item}>
              {boards[item].name}
            </option>
          ))}
        </select>
      </label>
      <p>
        {t(
          'Привяжи каждый сигнал к выводу микросхемы. В Gowin это делают в Chip Planner (FloorPlanner).',
        )}
      </p>
      {onBoardPorts(spec).map((port) => (
        <label className="learn-onboard-row" key={port}>
          <code>{port}</code>
          <select
            aria-label={port}
            value={chosen[port] ?? ''}
            onChange={(event) => setChosen({ ...chosen, [port]: event.target.value })}
          >
            <option value="">{t('— выбери вывод —')}</option>
            {pins.map((item) => (
              <option key={item.pin} value={item.pin}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {wrong ? (
        <p className="learn-onboard-note" role="status">
          {wrong}
        </p>
      ) : (
        <details>
          <summary>{t('Что получилось в файле выводов (.cst)')}</summary>
          <pre className="learn-onboard-code">
            <code>{onBoardConstraints(spec, board, chosen)}</code>
          </pre>
        </details>
      )}
      <button
        type="button"
        className="learn-onboard-open"
        disabled={!!wrong || busy}
        onClick={() => void openInStudio()}
      >
        {t('Открыть в студии и загрузить на плату')}
      </button>
      <p className="learn-onboard-note">
        {t(
          'В студии: соберите проект во вкладке «Кристалл», затем «Подключение» → «Загрузить в SRAM».',
        )}
      </p>
      {problem ? (
        <p className="learn-onboard-note" role="alert">
          {problem}
        </p>
      ) : null}
      <details>
        <summary>{t('Проверил на плате: что должно быть и почему')}</summary>
        <table className="learn-onboard-table">
          <thead>
            <tr>
              {spec.inputs.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
              <th scope="col">{t('Светодиод')}</th>
            </tr>
          </thead>
          <tbody>
            {onBoardTable(spec, board).map((row, at) => (
              <tr key={at}>
                {row.pressed.map((down, input) => (
                  <td key={input}>{down ? t('нажата') : t('отпущена')}</td>
                ))}
                <td>{row.lit ? t('горит') : t('не горит')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {boards[board].buttonsActiveLow
            ? t('На этой плате нажатая кнопка даёт 0, а светодиод горит при 0.')
            : t('На этой плате нажатая кнопка даёт 1, а светодиод горит при 0.')}
        </p>
        {/* The reason is told for the board where the surprise happens. */}
        {boards[board].buttonsActiveLow ? null : <Markdown md={spec.why} />}
        <Markdown md={spec.next} />
      </details>
    </section>
  );
}
