// Experience and levels of the textbook: points for medals by their rarity and a little for every
// task done and question answered, so the bar moves on every lesson. (The book marks a page as done
// only when it has a task; reading a page is not recorded, so a question answered stands for it.)
// Worked out from the same data as the medals (shared/activity.ts); nothing new is stored but the
// best number of points seen, which keeps the level from falling.
// A level is for the learner's motivation, never a mark: the cabinets are not a grading system.
import { t } from './i18n';
import type { Tier } from './activity';

/** Points for a medal by its rarity. */
export const MEDAL_POINTS: Record<Tier, number> = { bronze: 10, silver: 25, gold: 50, brand: 100 };
/** Points for a task of the book done. */
export const TASK_POINTS = 5;
/** Points for a question answered right from the first try on a page without a task. */
export const ANSWER_POINTS = 1;

/** Names of the levels from the first; past the last one the level keeps its name and its number grows. */
export const LEVEL_TITLES = [
  'Новичок',
  'Экспериментатор',
  'Монтажник',
  'Наладчик',
  'Схемотехник',
  'Программист',
  'Конструктор',
  'Разработчик',
  'Инженер',
  'Ведущий инженер',
  'Главный конструктор',
  'Мастер',
] as const;

export const levelTitle = (level: number): string =>
  t(LEVEL_TITLES[Math.min(Math.max(level, 1), LEVEL_TITLES.length) - 1]!);

/**
 * Points a level starts at: 0, 30, 100, 200, 350, 550… The step from level k to k + 1 is 30, then
 * 70, then 50·(k − 1): each level asks a little more than the one before, without an end.
 */
export function levelStart(level: number): number {
  if (level <= 1) return 0;
  if (level === 2) return 30;
  // 100 at level 3, then the steps 100, 150, 200… (50·(k − 1) from level k ≥ 3).
  const k = Math.floor(level) - 1;
  return 100 + 25 * (k * (k - 1) - 2);
}

/** The level for a number of points. */
export function levelFor(points: number): number {
  let level = 1;
  while (levelStart(level + 1) <= points) level++;
  return level;
}

export interface ExperienceInput {
  /** The medals as `achievements()` gives them; only the earned ones count. */
  medals: readonly { tier: Tier; earned: boolean }[];
  /** Tasks done in the open books. */
  tasks: number;
  /** Questions answered right from the first try on pages without a task, in the open books. */
  answers: number;
  /** The most points seen before (this browser remembers them): the experience never goes down. */
  floor?: number;
}

export interface Experience {
  points: number;
  /** Where the points come from (before the floor). */
  medalPoints: number;
  taskPoints: number;
  answerPoints: number;
  level: number;
  title: string;
  /** Points the level started at and the next one starts at. */
  from: number;
  to: number;
  nextTitle: string;
  /** Points still to go to the next level. */
  left: number;
  /** How far through the level, 0..1. */
  share: number;
}

const count = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);

export function experience(input: ExperienceInput): Experience {
  const medalPoints = input.medals.reduce(
    (sum, medal) => sum + (medal.earned ? MEDAL_POINTS[medal.tier] : 0),
    0,
  );
  const taskPoints = count(input.tasks) * TASK_POINTS;
  const answerPoints = count(input.answers) * ANSWER_POINTS;
  const points = Math.max(medalPoints + taskPoints + answerPoints, count(input.floor ?? 0));
  return { ...standing(points), medalPoints, taskPoints, answerPoints };
}

/** The level, its bounds and how far to the next one, for a number of points. */
export function standing(points: number) {
  const level = levelFor(points);
  const from = levelStart(level);
  const to = levelStart(level + 1);
  return {
    points,
    level,
    title: levelTitle(level),
    from,
    to,
    nextTitle: levelTitle(level + 1),
    left: to - points,
    share: (points - from) / (to - from),
  };
}
