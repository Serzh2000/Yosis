// Every task of both books, with its reference solution, wrapped for both boards and compiled.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { iverilogTools } from '../server/iverilog-tools.mjs';
import { materializeCircuitProject } from '../shared/schematic';
import type { Project } from '../shared/types';
import {
  schematicExercise,
  schematicSolution,
  verilogExercise,
} from '../src/learn/content/authored/build';
import { schematicSpecs, verilogSpecs } from '../src/learn/content/authored';
import { onBoardIds } from '../src/learn/content/onboard';
import { wrapForBoard } from '../src/learn/content/onboard-wrap';
import type { Exercise } from '../src/learn/content/schema';
import { books } from '../src/learn/content/books';
import { bookInHdl } from '../src/learn/content/variant';
import { flattenBook } from '../src/learn/content/schema';
import { guidedLessons } from '../src/lib/learning-course';

const run = promisify(execFile);

test('the wrapper of every task compiles around its solution', async () => {
  const tasks: [string, Exercise, Project][] = [
    ...verilogSpecs.map((spec): [string, Exercise, Project] => {
      const exercise = verilogExercise(spec, spec.practice.solution);
      return [spec.id, exercise, exercise.project];
    }),
    ...schematicSpecs.map((spec): [string, Exercise, Project] => {
      const exercise = schematicExercise(spec, schematicSolution(spec));
      return [spec.id, exercise, materializeCircuitProject(exercise.project)];
    }),
    ...guidedLessons.flatMap((lesson): [string, Exercise, Project][] =>
      lesson.exercise ? [[lesson.id, lesson.exercise as Exercise, lesson.exercise.project]] : [],
    ),
  ];
  const tools = iverilogTools(process.cwd());
  const directory = await mkdtemp(path.join(os.tmpdir(), 'onboard-'));
  const problems: string[] = [];
  let compiled = 0;
  try {
    const jobs = tasks.flatMap(([id, exercise, design]) =>
      onBoardIds.map((board) => async () => {
        const result = wrapForBoard(design, exercise.config, board);
        if ('problem' in result) return void problems.push(`${id} ${board}: ${result.problem}`);
        const files: string[] = [];
        for (const file of result.project.files.filter((item) => /\.(v|sv)$/.test(item.name))) {
          const name = path.join(directory, `${id}-${board}-${file.name}`);
          await writeFile(name, file.content);
          files.push(name);
        }
        const args = tools.library ? [`-B${tools.library}`] : [];
        try {
          await run(tools.compiler, [...args, '-g2012', '-tnull', '-s', 'onboard_top', ...files], {
            env: tools.env,
          });
          compiled++;
        } catch (error) {
          problems.push(`${id} ${board}: ${(error as { stderr?: string }).stderr}`);
        }
      }),
    );
    let next = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        while (next < jobs.length) await jobs[next++]!();
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  console.log(`compiled ${compiled} of ${tasks.length * onBoardIds.length}`);
  assert.deepEqual(problems, []);
});

test('every task of both books can be wrapped, in SystemVerilog too', () => {
  const problems: string[] = [];
  for (const book of books)
    for (const hdl of ['verilog', 'systemverilog'] as const)
      for (const { page } of flattenBook(bookInHdl(book, hdl))) {
        // Schematic starters are empty: their solved circuits are wrapped above.
        if (page.task?.kind !== 'sim') continue;
        const exercise =
          page.task.exercise ??
          guidedLessons.find(
            (lesson) => page.task?.kind === 'sim' && lesson.id === page.task.lessonId,
          )!.exercise!;
        const result = wrapForBoard(exercise.project, exercise.config, 'tangnano20k');
        if ('problem' in result) problems.push(`${page.id} ${hdl}: ${result.problem}`);
      }
  assert.deepEqual(problems, []);
});
