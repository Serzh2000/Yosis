// The level of experience: a bar in the cabinet, a small badge for a header. A level is for the
// learner's motivation, never a mark: the cabinets are not a grading system.
import type { ReactNode } from 'react';
import {
  ANSWER_POINTS,
  MEDAL_POINTS,
  TASK_POINTS,
  type Experience,
} from '../../../shared/experience';
import { countLabel, t } from '../../lib/i18n';

export const points = (n: number) => countLabel(n, ['очко', 'очка', 'очков']);

/** «Уровень 6 · Программист: 612 из 800 очков» for a reader of the screen and a tooltip. */
export const levelLabel = (xp: Experience) =>
  t('Уровень {level} · {title}: {points} из {to}', {
    level: xp.level,
    title: xp.title,
    points: xp.points,
    to: points(xp.to),
  });

/** A hexagon with the number of the level. */
export function LevelEmblem({ level, size = 56 }: { level: number; size?: number }) {
  const text = String(level);
  return (
    <svg
      className="acct-level-emblem"
      viewBox="0 0 56 56"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M28 3l22 12.5v25L28 53 6 40.5v-25z" className="hex" />
      <path d="M28 8.5l17.2 9.8v19.4L28 47.5 10.8 37.7V18.3z" className="rim" />
      <text x="28" y="35.5" textAnchor="middle" fontSize={text.length > 2 ? 16 : 21}>
        {text}
      </text>
    </svg>
  );
}

function Track({ xp }: { xp: Experience }) {
  return (
    <span
      className="acct-level-track"
      role="progressbar"
      aria-label={t('До уровня {level}', { level: xp.level + 1 })}
      aria-valuemin={xp.from}
      aria-valuemax={xp.to}
      aria-valuenow={xp.points}
      aria-valuetext={t('{points} из {to}', { points: xp.points, to: points(xp.to) })}
    >
      <span style={{ width: `${Math.max(0, Math.min(1, xp.share)) * 100}%` }} />
    </span>
  );
}

/** The bar of the cabinet: the level, its name, the points and how far to the next one. */
export function LevelBar({ xp, note }: { xp: Experience; note?: ReactNode }) {
  return (
    <div className="acct-level">
      <LevelEmblem level={xp.level} />
      <div className="acct-level-body">
        <div className="acct-level-head">
          <span>
            <small>{t('Уровень {level}', { level: xp.level })}</small>
            <strong>{xp.title}</strong>
          </span>
          <span className="acct-level-points">
            <strong>{xp.points}</strong> {points(xp.points).replace(/^\d+ /, '')}
          </span>
        </div>
        <Track xp={xp} />
        <p className="acct-level-next">
          {t('Ещё {left} до уровня {next} «{title}»', {
            left: points(xp.left),
            next: xp.level + 1,
            title: xp.nextTitle,
          })}
        </p>
        <p className="acct-meta">
          {t('Медали {medals} · задания {tasks} · ответы {answers}', {
            medals: xp.medalPoints,
            tasks: xp.taskPoints,
            answers: xp.answerPoints,
          })}
        </p>
        {note ? (
          <p className="acct-meta acct-level-note">{note}</p>
        ) : (
          <details className="acct-level-how">
            <summary>{t('Как растёт уровень')}</summary>
            <ul>
              <li>
                {t('Выполненное задание — {task}, ответ на вопрос в тексте урока — {answer}.', {
                  task: points(TASK_POINTS),
                  answer: points(ANSWER_POINTS),
                })}
              </li>
              <li>
                {t(
                  'Медаль: бронзовая — {bronze}, серебряная — {silver}, золотая — {gold}, особая — {brand}.',
                  {
                    bronze: MEDAL_POINTS.bronze,
                    silver: MEDAL_POINTS.silver,
                    gold: MEDAL_POINTS.gold,
                    brand: points(MEDAL_POINTS.brand),
                  },
                )}
              </li>
              <li>{t('Уровень не падает: полученная медаль остаётся с тобой.')}</li>
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

/** The small badge for a header: the number of the level and a thin bar under it. */
export function LevelBadge({ xp }: { xp: Experience | null }) {
  if (!xp) return null;
  const label = levelLabel(xp);
  return (
    <span className="lc-level" role="img" aria-label={label} title={label}>
      <b>{xp.level}</b>
      <i aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(1, xp.share)) * 100}%` }} />
      </i>
    </span>
  );
}
