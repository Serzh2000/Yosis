import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SourceFile } from '../shared/types';
import { SimulationManager } from '../server/simulations';
import { SyntaxManager } from '../server/syntax';
import {
  flattenBook,
  type BookDef,
  type Exercise,
  type PageDef,
} from '../src/learn/content/schema';
import { bookInHdl } from '../src/learn/content/variant';
import { summary, verdicts } from './learn-sim';

// The textbook read in SystemVerilog: the same lessons, the same checks, other files. Every
// practice goes the way a learner's does — the starter fails at least one case, the worked answer
// passes all of them — through Yosys' SystemVerilog front end and Icarus, and every complete
// listing of the theory is read by the same front end.

const { verilogBook } = await import('../src/learn/content/verilog-book');
const pages = flattenBook(bookInHdl(verilogBook as BookDef, 'systemverilog'));
const practicePages = pages.filter(({ page }) => page.task?.kind === 'sim' && page.task.exercise);
const practiceOf = ({ page }: { page: PageDef }): Exercise =>
  page.task!.kind === 'sim' ? page.task!.exercise! : (undefined as never);
const lessonId = (pageId: string) => pageId.replace(/-practice$/, '');
const withSource = (exercise: Exercise, code: string): Exercise => ({
  ...exercise,
  project: {
    ...exercise.project,
    files: exercise.project.files.map((file, at) => (at === 0 ? { ...file, content: code } : file)),
  },
});

// The guided course keeps no worked answer in the book: these are reference answers in
// SystemVerilog, written as one edit of the starter.
const edit =
  (from: string, to: string) =>
  (source: string): string => {
    assert.ok(source.includes(from), `the starter must contain ${from}`);
    return source.replace(from, to);
  };
const guidedAnswers: Record<string, (source: string) => string> = {
  'v-assign': edit("assign y = 1'b0;", 'assign y = a;'),
  'v-numbers': edit("4'b0000", "4'b1010"),
  'v-operators': edit('assign y = a & b;', 'assign y = ~(a & b);'),
  'v-bus': edit('data[1:0]', 'data[3:2]'),
  'v-concat': edit('{b, a}', '{a, b}'),
  'v-cond': edit("assign y = 4'd3;", "assign y = button ? 4'd9 : 4'd3;"),
  'v-always': edit("q <= 1'b1;", 'q <= d;'),
  'v-blocking': edit('b <= d;', 'b <= a;'),
  'v-case': edit('// TODO: добавь вариант для 2', "2'd2: y = 3'b100;"),
  'v-param': edit("VALUE = 4'd0", "VALUE = 4'd5"),
  'v-instance': edit('assign y = a;', 'inv u1(.a(a), .y(y));'),
  ports: edit("assign led_n = 1'b1;", 'assign led_n = button;'),
  not: edit("assign y = 1'b0;", 'assign y = ~a;'),
  and: edit("assign y = 1'b0;", 'assign y = a & b;'),
  xor: edit('assign y = a | b;', 'assign y = a ^ b;'),
  buses: edit('assign y = data;', "assign y = data + 4'd1;"),
  mux: edit("assign y = 1'b0;", 'assign y = select ? b : a;'),
  decoder: edit('// TODO: добавьте случай code = 2', "2'd2: led_n = 4'b1011;"),
  register: edit("else if (enable) q <= 1'b0;", 'else if (enable) q <= data;'),
  counter: edit('count <= count;', "count <= count + 4'd1;"),
  'traffic-fsm': edit('GREEN: state <= GREEN;', 'GREEN: state <= YELLOW;'),
  'board-led': edit('assign led_n = button;', 'assign led_n = ~button;'),
  divider: edit('assign led_n = ~count[0];', 'assign led_n = ~count[1];'),
};

/** What the simulator said, shortly: the lines that name the mistake. */
function said(error: unknown): string {
  return String((error as Error).message)
    .split('\n')
    .filter((line) => /error|fail|unsupported|not supported/i.test(line))
    .slice(0, 3)
    .map((line) => line.trim().slice(0, 200))
    .join(' | ');
}

async function check(
  label: string,
  items: { id: string; starter: Exercise; solved: Exercise }[],
  signal?: AbortSignal,
) {
  const directory = await mkdtemp(path.join(tmpdir(), `yosis-learn-${label}-`));
  const manager = new SimulationManager(directory, 60_000);
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= manager.close());
  const abort = () => void close().catch(() => {});
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    assert.equal(
      (await manager.health()).available,
      true,
      'Prepare Icarus with npm run setup:iverilog',
    );
    const problems: string[] = [];
    for (const item of items) {
      signal?.throwIfAborted();
      try {
        const start = await verdicts(manager, item.starter, item.starter.project);
        if (start.every((entry) => entry.passed))
          problems.push(`${item.id}: the starter already meets every case`);
      } catch (error) {
        problems.push(`${item.id}: the starter does not run: ${said(error)}`);
      }
      signal?.throwIfAborted();
      try {
        const solved = await verdicts(manager, item.solved, item.solved.project);
        if (!solved.every((entry) => entry.passed))
          problems.push(`${item.id}: the solution fails: ${summary(solved)}`);
      } catch (error) {
        problems.push(`${item.id}: the solution does not run: ${said(error)}`);
      }
    }
    signal?.throwIfAborted();
    assert.deepEqual(problems, []);
  } finally {
    signal?.removeEventListener('abort', abort);
    await close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10 }).catch(() => {});
  }
}

const authored = practicePages.flatMap(({ page }) => {
  // The guided course has no page of review; its lessons are checked below.
  const review = pages.find(({ page: own }) => own.id === `${lessonId(page.id)}-review`);
  return review ? [{ page, review: review.page }] : [];
});

test('authored SystemVerilog practices include at least 90 worked answers', () => {
  assert.ok(authored.length >= 90, `practices with a worked answer: ${authored.length}`);
});

// Top-level tests in this file run sequentially. Keep the batches balanced in book order.
const batchCount = Math.ceil(authored.length / 12);
for (let index = 0; index < batchCount; index++) {
  const start = Math.floor((index * authored.length) / batchCount);
  const end = Math.floor(((index + 1) * authored.length) / batchCount);
  const batch = authored.slice(start, end);
  const number = String(index + 1).padStart(2, '0');
  const first = batch[0].page.id;
  const last = batch[batch.length - 1].page.id;
  test(
    `authored SystemVerilog practices batch ${number} (${first} to ${last})`,
    { timeout: 600_000 },
    async ({ signal }) => {
      const items = batch.map(({ page, review }) => {
        const code = review.blocks.find((block) => block.kind === 'code');
        assert.ok(code && code.kind === 'code', `${page.id}: the review shows the answer`);
        const exercise = practiceOf({ page });
        assert.match(exercise.project.files[0].name, /\.sv$/, `${page.id}: a file .sv`);
        return { id: page.id, starter: exercise, solved: withSource(exercise, code.code) };
      });
      await check(`systemverilog-${number}`, items, signal);
    },
  );
}

test(
  'every lesson of the guided course in SystemVerilog rejects its starter and accepts a reference answer',
  { timeout: 600_000 },
  async () => {
    const items = practicePages.flatMap(({ page }) => {
      const exercise = practiceOf({ page });
      const answer = guidedAnswers[lessonId(page.id)];
      if (!answer) return [];
      const top = exercise.project.files[0];
      assert.match(top.name, /\.sv$/, `${page.id}: a file .sv`);
      return [
        { id: page.id, starter: exercise, solved: withSource(exercise, answer(top.content)) },
      ];
    });
    assert.equal(items.length, 23);
    await check('systemverilog-course', items);
  },
);

test('every complete listing of the book in SystemVerilog is read by the front end', async () => {
  const syntax = new SyntaxManager();
  // Listings that cannot stand alone, by page id, and why.
  const apart = new Map<string, string>([
    ['v-instance-instance', 'it puts a module that the previous listing shows'],
    ['sv-interface-t2', 'it uses the interface that the previous listing declares'],
  ]);
  const listings = pages.flatMap(({ page }) =>
    page.blocks.flatMap((block) =>
      block.kind === 'code' && block.language === 'verilog' && /^\s*module\b/m.test(block.code)
        ? [{ page, code: block.code }]
        : [],
    ),
  );
  const problems: string[] = [];
  const read = async ({ page, code }: (typeof listings)[number]) => {
    const names = [...code.matchAll(/^\s*module\s+(\w+)/gm)].map((match) => match[1]);
    const files: SourceFile[] = [{ name: 'top.sv', content: code }];
    const result = await syntax.check(
      page.id,
      {
        name: page.id,
        top: names.includes('top') ? 'top' : names.at(-1)!,
        board: 'tangnano20k',
        files,
      },
      new AbortController().signal,
    );
    const errors = result.diagnostics.filter((item) => item.severity === 'error');
    const said = result.error ?? errors.map((item) => `${item.line}: ${item.message}`).join('; ');
    const why = apart.get(page.id);
    if (!said && why) problems.push(`${page.id}: listed as apart, but it is read`);
    else if (said && !why) problems.push(`${page.id}: ${said}`);
  };
  try {
    // Six at a time: each check loads the front end anew.
    for (let at = 0; at < listings.length; at += 6)
      await Promise.all(listings.slice(at, at + 6).map(read));
    assert.deepEqual(problems, []);
  } finally {
    syntax.close();
  }
});

test('the practice of a lesson keeps its checks in both languages', async () => {
  const { guidedLessons } = await import('../src/lib/learning-course');
  const plain = flattenBook(verilogBook).filter(({ page }) => page.task?.kind === 'sim');
  assert.equal(practicePages.length, plain.length);
  // The lessons of the SystemVerilog-only chapter have one practice, and it is a file .sv.
  const svOnly = new Set(
    verilogBook.chapters.flatMap((chapter) =>
      chapter.svOnly ? chapter.lessons.map((lesson) => lesson.id) : [],
    ),
  );
  for (const { page } of plain) {
    const task = page.task!;
    const only = svOnly.has(page.id.replace(/-practice$/, ''));
    // A lesson of the guided course takes its practice from the course, not from the page.
    const here =
      task.kind !== 'sim'
        ? undefined
        : (task.exercise ?? guidedLessons.find((lesson) => lesson.id === task.lessonId)!.exercise!);
    const there = pages.find(({ page: own }) => own.id === page.id)!.page.task!;
    assert.ok(task.kind === 'sim' && there.kind === 'sim');
    assert.ok(here && there.kind === 'sim' && there.exercise);
    assert.match(
      here.project.files[0].name,
      only ? /\.sv$/ : /\.v$/,
      `${page.id}: the file of the lesson`,
    );
    assert.match(
      there.exercise.project.files[0].name,
      /\.sv$/,
      `${page.id}: SystemVerilog in a file .sv`,
    );
    assert.deepEqual(there.exercise.cases, here.cases, `${page.id}: the same checks`);
    assert.equal(there.exercise.output, here.output, `${page.id}: the same output`);
    assert.deepEqual(
      there.exercise.config,
      here.config,
      `${page.id}: the same setup of the simulator`,
    );
  }
});
