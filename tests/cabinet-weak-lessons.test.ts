import test from 'node:test';
import assert from 'node:assert/strict';
import { books } from '../src/learn/content/books';
import { flattenBook } from '../src/learn/content/schema';
import { lessonColumns, weakLessons } from '../src/learn/account/cabinet-logic';
import type { StudentSummary } from '../src/learn/account/api';

const book = books[0]!;
const pages = flattenBook(book).filter(({ lesson }) => lesson);
const first = pages[0]!;
const lastLesson = pages.at(-1)!;

const student = (patch: Partial<StudentSummary>): StudentSummary =>
  ({
    id: 's',
    login: 's',
    displayName: 's',
    createdAt: 0,
    lastActiveAt: null,
    classId: null,
    note: '',
    done: {},
    skipped: {},
    attempts: { total: 0, last7d: 0, lastAt: null },
    stuck: null,
    ...patch,
  }) as unknown as StudentSummary;

test('a class without trouble has no weak lessons', () => {
  assert.deepEqual(weakLessons([student({}), student({})], book), []);
});

test('stops, skips and half-done lessons rank the lessons that need attention', () => {
  const stuckAt = { bookId: book.id, pageId: lastLesson.page.id, fails: 4, lastAt: 1 };
  const weak = weakLessons(
    [
      student({ stuck: stuckAt }),
      student({ stuck: stuckAt }),
      student({ skipped: { [book.id]: [first.page.id] } }),
    ],
    book,
  );
  assert.equal(weak[0]!.column.lesson, lastLesson.lesson);
  assert.equal(weak[0]!.stuck, 2);
  assert.equal(weak[0]!.score, 6);
  assert.equal(weak[1]!.column.lesson, first.lesson);
  assert.equal(weak[1]!.skipped, 1);
});

test('a stop in another book and the limit are respected', () => {
  const elsewhere = { bookId: 'no-such-book', pageId: first.page.id, fails: 1, lastAt: 1 };
  assert.deepEqual(weakLessons([student({ stuck: elsewhere })], book), []);
  const many = lessonColumns(book).map((column) => column.lesson.pages[0]!.id);
  const weak = weakLessons([student({ skipped: { [book.id]: many } })], book, undefined, 3);
  assert.equal(weak.length, 3);
});
