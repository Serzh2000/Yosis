import { useMemo } from 'react';
import { calendar } from '../../../shared/activity';
import type { WireProgress } from '../../../shared/learn-sync';
import { countLabel, t } from '../../lib/i18n';
import type { Attempt } from './api';
import { activityOf, dateLocale } from './cabinet-logic';
import { LevelBar } from './Level';
import { MedalGrid } from './Medals';

const days = (n: number) => countLabel(n, ['день', 'дня', 'дней']);

/** Twelve weeks of work, the streak and the medals. Every cell has a text label, not only a colour. */
export function ActivityPanel({
  wire,
  attempts,
  medals = [],
  floor = 0,
  showLevel = false,
}: {
  wire: WireProgress;
  attempts: Attempt[];
  /** Medals remembered as earned. */
  medals?: readonly string[];
  /** The most points seen: the level never goes down. */
  floor?: number;
  /** The learner's level, as the teacher sees it: for motivation, with a word that it is no mark. */
  showLevel?: boolean;
}) {
  const now = useMemo(() => Date.now(), []);
  const info = useMemo(
    () => activityOf(wire, attempts, now, medals, floor),
    [wire, attempts, now, medals, floor],
  );
  const weeks = useMemo(
    () => calendar(info.days, now, 12, new Date(now).getTimezoneOffset()),
    [info, now],
  );
  const weekdays = useMemo(
    () =>
      [0, 1, 2, 3, 4, 5, 6].map((index) =>
        index % 2 === 0
          ? new Date(Date.UTC(2024, 0, 1 + index)).toLocaleDateString(dateLocale(), {
              weekday: 'short',
              timeZone: 'UTC',
            })
          : '',
      ),
    [],
  );
  const dayTitle = (key: string, count: number) => {
    const day = new Date(`${key}T12:00:00`).toLocaleDateString(dateLocale(), {
      day: 'numeric',
      month: 'long',
    });
    return count
      ? t('{day}: {steps}', { day, steps: countLabel(count, ['шаг', 'шага', 'шагов']) })
      : t('{day}: ничего не сделано', { day });
  };
  // A month's name over the week where it begins.
  const months = weeks.map((column, at) => {
    const first = column[0]?.key ?? '';
    const previous = weeks[at - 1]?.[0]?.key ?? '';
    if (!first || first.slice(0, 7) === previous.slice(0, 7)) return '';
    return new Date(`${first}T12:00:00`).toLocaleDateString(dateLocale(), { month: 'short' });
  });
  const active = [...info.days.values()].filter(Boolean).length;
  return (
    <>
      <p className="acct-meta" role="status">
        {t('Серия: {streak} подряд · лучшая: {best}', {
          streak: days(info.streak),
          best: info.bestStreak,
        })}
      </p>
      <div
        className="acct-cal"
        role="img"
        aria-label={t('Календарь за 12 недель: {days} с занятиями', { days: days(active) })}
      >
        <div className="acct-cal-col acct-cal-days" aria-hidden="true">
          <span className="acct-cal-month" />
          {weekdays.map((day, at) => (
            <span key={at} className="acct-cal-day">
              {day}
            </span>
          ))}
        </div>
        {weeks.map((column, w) => (
          <div key={w} className="acct-cal-col">
            <span className="acct-cal-month" aria-hidden="true">
              {months[w]}
            </span>
            {column.map((cell) => (
              <span
                key={cell.key}
                className={`acct-cal-cell l${cell.level}${cell.future ? ' future' : ''}`}
                title={cell.future ? '' : dayTitle(cell.key, cell.count)}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="acct-meta">
        {t(
          'Квадрат — один день. Чем темнее, тем больше шагов: выполненных заданий и проверок. Наведи на квадрат, чтобы увидеть дату.',
        )}
      </p>
      {showLevel ? (
        <LevelBar
          xp={info.xp}
          note={t(
            'Уровень — для мотивации ученика, это не оценка: он растёт от медалей, заданий и ответов на вопросы и учеников не сравнивает.',
          )}
        />
      ) : null}
      <MedalGrid items={info.achievements} />
    </>
  );
}
