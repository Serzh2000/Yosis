import assert from 'node:assert/strict';
import test from 'node:test';
import { books } from '../src/learn/content/books';
import {
  onBoardCode,
  onBoardConstraints,
  onBoardIds,
  onBoardProblem,
  onBoardProject,
  onBoardSpecs,
  onBoardTable,
} from '../src/learn/content/onboard';
import { validateProject } from '../shared/project-validation';

const lit = (lesson: string, board: (typeof onBoardIds)[number]) =>
  onBoardTable(onBoardSpecs[lesson]!, board).map((row) => row.lit);

test('every board step stands on the last page of a lesson of the book', () => {
  const verilog = books.find((book) => book.id === 'verilog')!;
  const lessons = verilog.chapters.flatMap((chapter) => chapter.lessons);
  for (const id of Object.keys(onBoardSpecs)) {
    const lesson = lessons.find((item) => item.id === id);
    assert.ok(lesson, id);
    assert.ok(
      lesson.pages.at(-1)!.blocks.some((block) => block.kind === 'onboard'),
      id,
    );
  }
});

test('the plain wire surprises on Tang Nano 20K and behaves on Tang Nano 9K', () => {
  // Rows: released, pressed. 20K: a pressed button gives 1 and the LED lights on 0.
  assert.deepEqual(lit('v-assign', 'tangnano20k'), [true, false]);
  assert.deepEqual(lit('v-assign', 'tangnano9k'), [false, true]);
});

test('the gates light the LED as their levels say, not as their names suggest', () => {
  // Rows: none, S1, S2, both.
  assert.deepEqual(lit('v-operators', 'tangnano20k'), [true, true, true, false]);
  assert.deepEqual(lit('nor-gate', 'tangnano20k'), [false, true, true, true]);
});

test('a port needs a pin of its own kind, and each pin serves one signal', () => {
  const spec = onBoardSpecs['v-operators']!;
  const check = (chosen: Record<string, string>) => onBoardProblem(spec, 'tangnano20k', chosen);
  assert.match(check({})!, /s1/);
  assert.match(check({ s1: '15', s2: '87', led: '16' })!, /s1/);
  assert.match(check({ s1: '88', s2: '87', led: '88' })!, /led/);
  assert.ok(check({ s1: '88', s2: '88', led: '15' }));
  assert.equal(check({ s1: '88', s2: '87', led: '15' }), null);
});

test('the project for the studio is valid and pins the ports as chosen', () => {
  const spec = onBoardSpecs['v-assign']!;
  const chosen = { s1: '88', led: '15' };
  const project = onBoardProject(spec, 'tangnano20k', chosen, 'demo');
  assert.doesNotThrow(() => validateProject(project));
  assert.match(onBoardCode(spec), /assign led = s1;/);
  assert.equal(
    onBoardConstraints(spec, 'tangnano20k', chosen),
    'IO_LOC "s1" 88;\nIO_PORT "s1" IO_TYPE=LVCMOS33 PULL_MODE=DOWN;\n' +
      'IO_LOC "led" 15;\nIO_PORT "led" IO_TYPE=LVCMOS33;\n',
  );
  // The 9K's buttons and LEDs sit in a 1.8 V bank and pull up.
  assert.match(
    onBoardConstraints(spec, 'tangnano9k', { s1: '3', led: '10' }),
    /IO_TYPE=LVCMOS18 PULL_MODE=UP/,
  );
});
