import { t } from './i18n';

// Activity of a learner as the cabinets show it: days with work, the streak and the medals.
// Pure functions over timestamps, so the student's page and the teacher's page agree.

export interface ActivitySource {
  /** Moments a page was done (by the learner; credits by the teacher are not the learner's work). */
  doneAt: number[];
  /** Moments of checks of the learner's work (the bench or the lesson judged it). */
  attempts: { at: number; solved: boolean; pageId?: string; bookId?: string }[];
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Day key «2026-11-13» in the local time of the viewer (offset in minutes, as Date#getTimezoneOffset).
 * A moment outside the range of dates gives '', never an exception.
 */
export function dayKey(at: number, offsetMin = 0): string {
  const date = new Date(at - offsetMin * 60_000);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export function activityDays(source: ActivitySource, offsetMin = 0): Map<string, number> {
  const days = new Map<string, number>();
  const bump = (at: number) => {
    const key = dayKey(at, offsetMin);
    if (!key) return;
    days.set(key, (days.get(key) ?? 0) + 1);
  };
  source.doneAt.forEach(bump);
  source.attempts.forEach((item) => bump(item.at));
  return days;
}

/** Days in a row with work, ending today; a streak that ended yesterday still counts (today is not over). */
export function currentStreak(days: Map<string, number>, now: number, offsetMin = 0): number {
  let streak = 0;
  let at = now;
  if (!days.has(dayKey(at, offsetMin))) at -= DAY;
  while (days.has(dayKey(at, offsetMin))) {
    streak++;
    at -= DAY;
  }
  return streak;
}

export function longestStreak(days: Map<string, number>): number {
  const keys = [...days.keys()].sort();
  let best = 0;
  let run = 0;
  let previous = 0;
  for (const key of keys) {
    const time = Date.parse(`${key}T00:00:00Z`);
    run = previous && time - previous === DAY ? run + 1 : 1;
    previous = time;
    best = Math.max(best, run);
  }
  return best;
}

export interface CalendarCell {
  key: string;
  count: number;
  /** 0 empty, 1..4 by how busy the day was. */
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

/** `weeks` columns of 7 days (Monday first), the last one holds today. */
export function calendar(
  days: Map<string, number>,
  now: number,
  weeks = 12,
  offsetMin = 0,
): CalendarCell[][] {
  const today = dayKey(now, offsetMin);
  const weekday = (new Date(now - offsetMin * 60_000).getUTCDay() + 6) % 7;
  const start = now - (weekday + (weeks - 1) * 7) * DAY;
  const columns: CalendarCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const column: CalendarCell[] = [];
    for (let d = 0; d < 7; d++) {
      const key = dayKey(start + (w * 7 + d) * DAY, offsetMin);
      const count = days.get(key) ?? 0;
      const level = count === 0 ? 0 : count < 2 ? 1 : count < 4 ? 2 : count < 7 ? 3 : 4;
      column.push({ key, count, level, future: key > today });
    }
    columns.push(column);
  }
  return columns;
}

export type Tier = 'bronze' | 'silver' | 'gold' | 'brand';
export type Glyph =
  | 'spark'
  | 'num10'
  | 'num25'
  | 'num50'
  | 'num100'
  | 'flame'
  | 'target'
  | 'book'
  | 'bolt'
  | 'bulb'
  | 'chip'
  | 'gear'
  | 'clock'
  | 'wave'
  | 'button'
  | 'link'
  | 'eye'
  | 'screen';

export interface Achievement {
  id: string;
  tier: Tier;
  glyph: Glyph;
  title: string;
  text: string;
  earned: boolean;
  value: number;
  goal: number;
  /** A medal for a big topic of the course, shown in a group of its own. */
  topic?: boolean;
}

export interface AchievementInput {
  /** Tasks of the textbook done. */
  doneTotal: number;
  bestStreak: number;
  streak: number;
  attempts: { solved: boolean; pageId?: string; bookId?: string; first?: boolean }[];
  /** Medals remembered as earned: they never go away, whatever the data says now. */
  stored?: readonly string[];
  /** Most actions (tasks done and checks) in one day. */
  busiest: number;
  /** Chapters finished completely, in every book. */
  chapters: number;
  /** Books finished completely. */
  booksDone: number;
  ledDone: boolean;
  programDone: boolean;
  /** Medals for the big topics of the course, worked out from the books (cabinet-logic). */
  topics?: TopicMedal[];
}

/** A topic of the course and how far the learner is in it. */
export interface TopicMedal {
  id: string;
  tier: Tier;
  glyph: Glyph;
  title: string;
  text: string;
  value: number;
  goal: number;
}

/**
 * Tasks solved by the first check: the first check of the task passed. A check marked
 * `first: false` was not the first; for one without the mark the first one seen decides.
 */
export function firstTryCount(attempts: AchievementInput['attempts']): number {
  const seen = new Set<string>();
  let count = 0;
  for (const item of attempts) {
    const key = `${item.bookId}/${item.pageId}`;
    if (item.first === false) {
      seen.add(key);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    if (item.solved) count++;
  }
  return count;
}

/** Computed from what the cabinet already has. `attempts` are oldest first. */
export function achievements(input: AchievementInput): Achievement[] {
  const best = Math.max(input.streak, input.bestStreak);
  const item = (
    id: string,
    tier: Tier,
    glyph: Glyph,
    title: string,
    text: string,
    value: number,
    goal: number,
  ): Achievement => ({
    id,
    tier,
    glyph,
    title,
    text,
    earned: value >= goal,
    value: Math.min(value, goal),
    goal,
  });
  const clean = firstTryCount(input.attempts);
  const list = [
    item(
      'first-led',
      'bronze',
      'bulb',
      t('Первый светодиод'),
      t('Собери схему, которая зажигает светодиод.'),
      input.ledDone ? 1 : 0,
      1,
    ),
    item(
      'first-program',
      'bronze',
      'chip',
      t('Первая программа'),
      t('Пройди задание с кодом на Verilog.'),
      input.programDone ? 1 : 0,
      1,
    ),
    item(
      'first',
      'bronze',
      'spark',
      t('Первый шаг'),
      t('Выполни первое задание.'),
      input.doneTotal,
      1,
    ),
    item('ten', 'bronze', 'num10', t('Десятка'), t('Выполни 10 заданий.'), input.doneTotal, 10),
    item(
      'twenty-five',
      'silver',
      'num25',
      t('Двадцать пять'),
      t('Выполни 25 заданий.'),
      input.doneTotal,
      25,
    ),
    item('fifty', 'silver', 'num50', t('Полсотни'), t('Выполни 50 заданий.'), input.doneTotal, 50),
    item('hundred', 'gold', 'num100', t('Сотня'), t('Выполни 100 заданий.'), input.doneTotal, 100),
    item('streak3', 'bronze', 'flame', t('Три дня подряд'), t('Занимайся 3 дня подряд.'), best, 3),
    item('streak7', 'silver', 'flame', t('Неделя подряд'), t('Занимайся 7 дней подряд.'), best, 7),
    item(
      'streak14',
      'gold',
      'flame',
      t('Две недели подряд'),
      t('Занимайся 14 дней подряд.'),
      best,
      14,
    ),
    item(
      'clean',
      'silver',
      'target',
      t('С первого раза'),
      t('Пройди 5 заданий с первой проверки.'),
      clean,
      5,
    ),
    item(
      'clean-25',
      'gold',
      'target',
      t('Меткий глаз'),
      t('Пройди 25 заданий с первой проверки.'),
      clean,
      25,
    ),
    item(
      'chapter-1',
      'bronze',
      'book',
      t('Глава закрыта'),
      t('Выполни все задания одной главы.'),
      input.chapters,
      1,
    ),
    item(
      'chapter-5',
      'silver',
      'book',
      t('Пять глав'),
      t('Закрой 5 глав целиком.'),
      input.chapters,
      5,
    ),
    item(
      'busy',
      'bronze',
      'bolt',
      t('Рабочий день'),
      t('Сделай 10 шагов за один день: выполненных заданий и проверок.'),
      input.busiest,
      10,
    ),
    item(
      'book',
      'brand',
      'book',
      t('Книга пройдена'),
      t('Выполни все задания одной книги.'),
      input.booksDone,
      1,
    ),
  ];
  for (const topic of input.topics ?? [])
    list.push({
      ...item(topic.id, topic.tier, topic.glyph, topic.title, topic.text, topic.value, topic.goal),
      topic: true,
    });
  const stored = new Set(input.stored ?? []);
  return list.map((medal) =>
    !medal.earned && stored.has(medal.id) ? { ...medal, earned: true, value: medal.goal } : medal,
  );
}
