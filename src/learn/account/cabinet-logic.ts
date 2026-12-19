import { isMistakeEvent } from '../../../shared/telemetry';
// What the cabinets show, computed from plain data: the matrix «learner × lesson», sorting,
// the «stuck» label and the CSV for the teacher. No React, no network.
import type { WireProgress } from '../../../shared/learn-sync';
import {
  achievements,
  activityDays,
  currentStreak,
  longestStreak,
  type TopicMedal,
} from '../../../shared/activity';
import { experience } from '../../../shared/experience';
import { language, t } from '../../lib/i18n';
import type { BookDef, LessonDef } from '../content/schema';
import { flattenBook } from '../content/schema';
import { books } from '../content/books';
import { topics } from '../content/topics';
import {
  bookProgress,
  earnedAchievements,
  learnerStorage,
  lessonState,
  loadCurrent,
  loadPlace,
  type BookProgress,
  type LessonState,
  type StorageGetter,
} from '../progress';
import { resolveStart } from '../start';
import { fromWire } from './sync';
import type { Attempt, StudentSummary } from './api';

export interface LessonColumn {
  lesson: LessonDef;
  chapterId: string;
  /** Number in the book, from 1. */
  no: number;
}
export const lessonColumns = (book: BookDef): LessonColumn[] =>
  book.chapters
    .flatMap((chapter) => chapter.lessons.map((lesson) => ({ lesson, chapterId: chapter.id })))
    .map((column, at) => ({ ...column, no: at + 1 }));

/** The progress of a learner in one book, in the form the textbook's own helpers expect. */
export function progressOf(student: StudentSummary, bookId: string): BookProgress {
  return {
    done: student.done[bookId] ?? [],
    skipped: student.skipped[bookId] ?? [],
    quiz: {},
  };
}

export function lessonStates(
  student: StudentSummary,
  book: BookDef,
  columns = lessonColumns(book),
): LessonState[] {
  const progress = progressOf(student, book.id);
  const answered = new Set(student.answered?.[book.id]);
  return columns.map((column) => lessonState(column.lesson, progress, answered));
}

export function resumePlace(userId: string, books: BookDef[], base?: StorageGetter) {
  const storage = learnerStorage(userId, base);
  return resolveStart({}, books, loadCurrent(storage), (id) => loadPlace(id, storage));
}

export const STATE_LABEL: Record<LessonState, string> = {
  new: t('не начат'),
  started: t('начат'),
  done: t('пройден'),
};
export const STATE_MARK: Record<LessonState, string> = { new: '·', started: '◐', done: '✓' };

/** «Урок 12: Мигающий светодиод» for the page where a learner is stuck, or the page id when unknown. */
export function describePage(book: BookDef | undefined, pageId: string): string {
  if (!book) return pageId;
  const found = flattenBook(book).find(({ page }) => page.id === pageId);
  if (!found) return pageId;
  if (!found.lesson) return t('Справочник');
  const no = lessonColumns(book).find((column) => column.lesson === found.lesson)?.no;
  return t('Урок {no}: {title}', { no: String(no), title: found.lesson.title });
}

export function describeStuck(stuck: StudentSummary['stuck']): string {
  return stuck
    ? describePage(
        books.find((book) => book.id === stuck.bookId),
        stuck.pageId,
      )
    : '';
}

export type SortKey = 'name' | 'activity' | 'progress';
export type ActivityFilter = 'all' | 'today' | 'stuck' | 'away';
export interface RosterFilter {
  query: string;
  classId: string | 'all' | 'none';
  activity: ActivityFilter;
}

const DAY = 24 * 60 * 60 * 1000;
const activeToday = (student: StudentSummary, now: number) =>
  student.lastActiveAt !== null && now - student.lastActiveAt < DAY;
const away = (student: StudentSummary, now: number) =>
  student.lastActiveAt === null || now - student.lastActiveAt > 7 * DAY;

export function filterStudents(
  students: StudentSummary[],
  filter: RosterFilter,
  now = Date.now(),
): StudentSummary[] {
  const query = filter.query.trim().toLowerCase();
  return students.filter((student) => {
    if (query && !`${student.displayName} ${student.login}`.toLowerCase().includes(query))
      return false;
    if (filter.classId === 'none' && student.classId) return false;
    if (filter.classId !== 'all' && filter.classId !== 'none' && student.classId !== filter.classId)
      return false;
    if (filter.activity === 'today') return activeToday(student, now);
    if (filter.activity === 'stuck') return !!student.stuck;
    if (filter.activity === 'away') return away(student, now);
    return true;
  });
}

export function sortStudents(
  students: StudentSummary[],
  key: SortKey,
  book: BookDef,
): StudentSummary[] {
  const doneIn = (student: StudentSummary) => bookProgress(book, progressOf(student, book.id)).done;
  const byName = (a: StudentSummary, b: StudentSummary) =>
    a.displayName.localeCompare(b.displayName, language() === 'en' ? 'en' : 'ru');
  return [...students].sort((a, b) => {
    if (key === 'activity') return (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) || byName(a, b);
    if (key === 'progress') return doneIn(b) - doneIn(a) || byName(a, b);
    return byName(a, b);
  });
}

export function classSummary(students: StudentSummary[], now: number) {
  return {
    total: students.length,
    activeToday: students.filter((student) => activeToday(student, now)).length,
    stuck: students.filter((s) => s.stuck).length,
    away: students.filter((student) => away(student, now)).length,
  };
}

/** A lesson where the class has trouble: how many learners stopped, skipped it or left it half-done. */
export interface WeakLesson {
  column: LessonColumn;
  /** Learners who started the lesson and have not finished it. */
  unfinished: number;
  /** Learners whose last stop is on a page of the lesson. */
  stuck: number;
  /** Learners who skipped a page of the lesson. */
  skipped: number;
  score: number;
}

/**
 * The lessons that need the teacher's attention first. Only what the account already keeps is
 * counted (where a learner stopped, skipped pages, started-but-not-done lessons); a wrong quiz
 * answer or a hint is not recorded, so it cannot appear here.
 */
export function weakLessons(
  students: StudentSummary[],
  book: BookDef,
  columns = lessonColumns(book),
  limit = 5,
): WeakLesson[] {
  const lessonOf = new Map<string, LessonDef>();
  for (const { page, lesson } of flattenBook(book)) if (lesson) lessonOf.set(page.id, lesson);
  const found = new Map<LessonDef, WeakLesson>(
    columns.map((column) => [
      column.lesson,
      { column, unfinished: 0, stuck: 0, skipped: 0, score: 0 },
    ]),
  );
  for (const student of students) {
    const states = lessonStates(student, book, columns);
    columns.forEach((column, at) => {
      if (states[at] === 'started') found.get(column.lesson)!.unfinished++;
    });
    const stuckAt =
      student.stuck?.bookId === book.id ? lessonOf.get(student.stuck.pageId) : undefined;
    if (stuckAt) found.get(stuckAt)!.stuck++;
    const skippedIn = new Set<LessonDef>();
    for (const id of student.skipped[book.id] ?? []) {
      const lesson = lessonOf.get(id);
      if (lesson) skippedIn.add(lesson);
    }
    for (const lesson of skippedIn) found.get(lesson)!.skipped++;
  }
  return [...found.values()]
    .map((item) => ({ ...item, score: item.stuck * 3 + item.skipped * 2 + item.unfinished }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.column.no - b.column.no)
    .slice(0, limit);
}

/** Локаль для дат: русская по умолчанию, английская в английском интерфейсе. */
export const dateLocale = () => (language() === 'en' ? 'en-GB' : 'ru-RU');

/** «5 мин назад», «вчера», «12 дней назад», «не заходил». */
export function ago(at: number | null, now = Date.now()): string {
  if (at === null) return t('не заходил');
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t('только что');
  if (minutes < 60) return t('{n} мин назад', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{n} ч назад', { n: hours });
  const days = Math.floor(hours / 24);
  if (days === 1) return t('вчера');
  return t('{n} дн. назад', { n: days });
}

/* CSV: Excel in a Russian locale opens UTF-8 with a BOM and wants «;» between the cells. */

/** Cells that start like a formula are written as text, so a learner's name cannot run anything in a spreadsheet. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function classCsv(
  students: StudentSummary[],
  book: BookDef,
  className: (id: string | null) => string,
  columns = lessonColumns(book),
): string {
  const head = [
    t('Имя'),
    t('Логин'),
    t('Класс'),
    t('Последний вход'),
    t('Заданий выполнено'),
    t('Заданий всего'),
    t('Застрял'),
    ...columns.map(({ no, lesson }) => t('Урок {no}: {title}', { no, title: lesson.title })),
  ];
  const rows = students.map((student) => {
    const share = bookProgress(book, progressOf(student, book.id));
    return [
      student.displayName,
      student.login,
      className(student.classId),
      student.lastActiveAt === null
        ? ''
        : new Date(student.lastActiveAt).toISOString().slice(0, 16).replace('T', ' '),
      share.done,
      share.total,
      describeStuck(student.stuck),
      ...lessonStates(student, book, columns).map((state) => STATE_LABEL[state]),
    ];
  });
  return '﻿' + [head, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export function credentialsCsv(rows: { displayName: string; login: string; password: string }[]) {
  const lines = [
    [t('Имя'), t('Логин'), t('Временный пароль')],
    ...rows.map((r) => [r.displayName, r.login, r.password]),
  ];
  return '﻿' + lines.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

/* Activity, medals and level of one learner (the student's own cabinet). */

/** Tasks done in all open books: the one number «заданий» means everywhere. */
export function tasksDone(wire: WireProgress): number {
  let done = 0;
  for (const book of books) {
    const wireBook = book.available ? wire[book.id] : undefined;
    if (wireBook) done += bookProgress(book, fromWire(wireBook).progress).done;
  }
  return done;
}

/**
 * Questions answered on pages without a task in all open books: the small points of experience
 * (a page with only a question is never «done», so the answer stands for it).
 */
export function answersGiven(wire: WireProgress): number {
  let answers = 0;
  for (const book of books) {
    const wireBook = book.available ? wire[book.id] : undefined;
    if (!wireBook) continue;
    for (const { page } of flattenBook(book))
      if (
        page.task === undefined &&
        Object.hasOwn(wireBook.quiz, page.id) &&
        page.blocks.some((block) => block.kind === 'quiz')
      )
        answers++;
  }
  return answers;
}

/** How far the learner is in each topic of the course: tasks done over all its chapters. */
export function topicProgress(wire: WireProgress): TopicMedal[] {
  return topics.map((topic) => {
    let value = 0;
    let goal = 0;
    for (const book of books) {
      const wanted = topic.chapters[book.id];
      if (!wanted || !book.available) continue;
      const done = wire[book.id]?.done ?? {};
      for (const chapter of book.chapters)
        if (wanted.includes(chapter.id))
          for (const page of chapter.lessons.flatMap((lesson) => lesson.pages))
            if (page.task !== undefined) {
              goal++;
              if (Object.hasOwn(done, page.id)) value++;
            }
    }
    return {
      id: topic.id,
      tier: topic.tier,
      glyph: topic.glyph,
      title: topic.title(),
      text: topic.text(),
      value,
      goal: Math.max(goal, 1),
    };
  });
}

/** Everything the activity panel and the level bar show, from the synced progress and the checks. */
export function activityOf(
  wire: WireProgress,
  attempts: Attempt[],
  now = Date.now(),
  storedMedals: readonly string[] = [],
  /** The most points seen before: the level never goes down. */
  floor = 0,
) {
  const offset = new Date(now).getTimezoneOffset();
  const doneAt: number[] = [];
  for (const book of Object.values(wire))
    for (const item of Object.values(book.done)) if (item.by === 'student') doneAt.push(item.at);
  const days = activityDays({ doneAt, attempts }, offset);
  const streak = currentStreak(days, now, offset);
  const bestStreak = longestStreak(days);
  let booksDone = 0;
  let chapters = 0;
  let ledDone = false;
  let programDone = false;
  for (const book of books) {
    const wireBook = book.available ? wire[book.id] : undefined;
    if (!wireBook) continue;
    for (const id of earnedAchievements(book, fromWire(wireBook).progress)) {
      if (id === 'book-done') booksDone++;
      else if (id === 'first-led') ledDone = true;
      else if (id === 'first-program') programDone = true;
      else if (id.startsWith('chapter:')) chapters++;
    }
  }
  const tasks = tasksDone(wire);
  const medals = achievements({
    doneTotal: tasks,
    streak,
    bestStreak,
    attempts: [...attempts].sort((a, b) => a.at - b.at),
    stored: storedMedals,
    busiest: Math.max(0, ...days.values()),
    chapters,
    booksDone,
    ledDone,
    programDone,
    topics: topicProgress(wire),
  });
  return {
    days,
    streak,
    bestStreak,
    tasks,
    achievements: medals,
    xp: experience({ medals, tasks, answers: answersGiven(wire), floor }),
  };
}

/* Journals of visits: reading the telemetry records for the teacher's cabinet. */

const CHECK_OUTCOMES: Record<string, string> = {
  pass: t('прошла'),
  fail: t('не прошла'),
  compile: t('ошибка сборки'),
  service: t('сервис недоступен'),
};

/** One journal entry in words: what the event was, with its detail decoded. */
export function describeEvent(
  name: string,
  detail?: string,
  pageOf?: (pageId: string) => string,
): string {
  const page = (id?: string) => (id && pageOf ? pageOf(id) : id ? `«${id}»` : '');
  switch (name) {
    case 'session_start':
      return detail === 'user' ? t('Начало сеанса: под аккаунтом') : t('Начало сеанса: гость');
    case 'page_open':
      return `${t('Открыта страница')} ${page(detail)}`;
    case 'quiz_right':
      return `${t('Верный ответ на вопрос')} ${page(detail)}`;
    case 'quiz_wrong':
      return `${t('Неверный ответ на вопрос')} ${page(detail)}`;
    case 'check_run': {
      const [outcome, failed] = (detail ?? 'fail').split('.');
      const said = CHECK_OUTCOMES[outcome] ?? outcome;
      return outcome === 'fail' && failed && failed !== '0'
        ? `${t('Проверка')}: ${said} (${t('не сошлось случаев: {n}', { n: failed })})`
        : `${t('Проверка')}: ${said}`;
    }
    case 'lesson_done':
      return `${t('Задание выполнено')} ${page(detail)}`;
    case 'book_open':
      return `${t('Открыта книга')} ${page(detail)}`;
    case 'hint_open':
      return `${t('Открыта подсказка')} ${detail ? `№${detail}` : ''}`.trim();
    case 'error_browser':
      return `${t('Ошибка браузера')}${detail ? ` (${detail})` : ''}`;
    case 'heartbeat':
      return t('Активность');
    case 'leaving':
      return t('Уход со страницы');
    default:
      return name;
  }
}

/** Active seconds in words: «3 мин», «1 ч 05 мин». */
export function activeSecondsInWords(seconds: number): string {
  if (seconds < 60) return t('{n} с', { n: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('{n} мин', { n: minutes });
  return t('{h} ч {m} мин', { h: Math.floor(minutes / 60), m: minutes % 60 });
}

export { isMistakeEvent };
