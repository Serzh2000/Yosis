import test from 'node:test';
import assert from 'node:assert/strict';
import {
  achievements,
  activityDays,
  calendar,
  currentStreak,
  dayKey,
  firstTryCount,
  longestStreak,
} from '../shared/activity';
import { experience, levelFor, levelStart, levelTitle } from '../shared/experience';

const DAY = 24 * 60 * 60 * 1000;
const noon = Date.parse('2026-03-10T12:00:00Z');
const base = {
  doneTotal: 0,
  bestStreak: 0,
  streak: 0,
  attempts: [],
  busiest: 0,
  chapters: 0,
  booksDone: 0,
  ledDone: false,
  programDone: false,
};

test('a streak counts days in a row and survives an unfinished today', () => {
  const days = activityDays({ doneAt: [noon - 2 * DAY, noon - DAY], attempts: [] });
  assert.equal(currentStreak(days, noon), 2);
  assert.equal(currentStreak(days, noon + DAY), 0);
  assert.equal(
    longestStreak(activityDays({ doneAt: [noon - 5 * DAY, noon - 4 * DAY, noon], attempts: [] })),
    2,
  );
  assert.equal(dayKey(Number.NaN), '');
});

test('the calendar ends on today and has twelve weeks of seven days', () => {
  const days = activityDays({ doneAt: [noon], attempts: [] });
  const weeks = calendar(days, noon, 12);
  assert.equal(weeks.length, 12);
  assert.ok(weeks.every((week) => week.length === 7));
  const today = weeks.flat().find((cell) => cell.key === dayKey(noon));
  assert.equal(today?.count, 1);
  assert.equal(today?.level, 1);
});

test('first-try checks count once per task and only when that check passed', () => {
  assert.equal(
    firstTryCount([
      { bookId: 'b', pageId: 'a', solved: false },
      { bookId: 'b', pageId: 'a', solved: true },
      { bookId: 'b', pageId: 'c', solved: true },
      { bookId: 'b', pageId: 'd', solved: true, first: false },
    ]),
    1,
  );
});

test('medals follow the numbers, and a stored medal never goes away', () => {
  const list = achievements({ ...base, doneTotal: 10, bestStreak: 3, ledDone: true });
  const by = (id: string) => list.find((medal) => medal.id === id)!;
  assert.ok(
    by('first').earned && by('ten').earned && by('streak3').earned && by('first-led').earned,
  );
  assert.ok(!by('twenty-five').earned);
  assert.equal(by('twenty-five').value, 10);
  const kept = achievements({ ...base, stored: ['hundred'] });
  assert.ok(kept.find((medal) => medal.id === 'hundred')!.earned);
});

test('experience: medals by rarity, tasks, answers; the level never falls', () => {
  const medals = achievements({ ...base, doneTotal: 10 });
  const xp = experience({ medals, tasks: 10, answers: 4 });
  // first + ten are bronze: 2 × 10, ten tasks × 5, four answers × 1.
  assert.equal(xp.points, 20 + 50 + 4);
  assert.equal(levelFor(xp.points), 2);
  assert.equal(experience({ medals: [], tasks: 0, answers: 0, floor: 120 }).points, 120);
  assert.equal(levelStart(1), 0);
  assert.equal(levelStart(2), 30);
  assert.equal(levelStart(3), 100);
  assert.ok(levelStart(5) > levelStart(4));
  assert.equal(levelTitle(1), 'Новичок');
  assert.equal(levelTitle(99), 'Мастер');
});
