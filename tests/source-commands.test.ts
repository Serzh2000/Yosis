import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error The runner helpers are plain JavaScript modules.
import { sourceCommands, usesSystemVerilog } from '../server/verilog-compat.mjs';
// @ts-expect-error The runner helpers are plain JavaScript modules.
import { slangThreads } from '../server/slang-threads.mjs';
import type { RunOptions, Tree } from '@yowasp/yosys';
import type { Project, SourceFile } from '../shared/types';

const file = (name: string, content = ''): SourceFile => ({ name, content });
const project = (files: SourceFile[]): Project => ({
  name: 'p',
  top: 'top',
  board: 'tangnano20k',
  files,
});

test('a Verilog project is read file by file, with every folder searched for include files', () => {
  const source = project([
    file('top.v'),
    file('src/adder.v'),
    file('src/deep/rom.v'),
    file('board.cst'),
    file('src/defs.vh'),
  ]);
  assert.equal(usesSystemVerilog(source), false);
  assert.deepEqual(sourceCommands(source), [
    'read_verilog -I. -Isrc -Isrc/deep top.v',
    'read_verilog -I. -Isrc -Isrc/deep src/adder.v',
    'read_verilog -I. -Isrc -Isrc/deep src/deep/rom.v',
  ]);
});

test('a project with a SystemVerilog file is read by the full front end, all sources at once', () => {
  const source = project([
    file('top.sv'),
    file('src/p.sv'),
    file('src/counter.v'),
    file('board.cst'),
    file('rtl/defs.svh'),
  ]);
  assert.equal(usesSystemVerilog(source), true);
  assert.deepEqual(sourceCommands(source, '--threads 1 '), [
    'read_slang --threads 1 -I. -Isrc -Irtl top.sv src/p.sv src/counter.v',
  ]);
  // Nothing is passed where the build has no threads to switch off.
  assert.equal(
    sourceCommands(source)[0],
    'read_slang -I. -Isrc -Irtl top.sv src/p.sv src/counter.v',
  );
});

test('the front end is asked once whether its build takes the threads option', async () => {
  const calls: string[][] = [];
  const encoder = new TextEncoder();
  const yosysWith =
    (answer: string | Error) =>
    async (_args: string[], _files: Tree, options?: RunOptions): Promise<Tree> => {
      calls.push(_args);
      if (answer instanceof Error) throw answer;
      options?.stdout?.(encoder.encode(answer));
      return {};
    };
  const threaded = yosysWith('    read_slang [options] [filename]\n    -j,--threads <count>\n');
  const plain = yosysWith(
    '    read_slang [options] [filename]\n    --std (1364-2005 | 1800-2017)\n',
  );
  const broken = yosysWith(new Error('Exited with status 1'));
  assert.equal(await slangThreads(threaded), '--threads 1 ');
  assert.equal(await slangThreads(threaded), '--threads 1 ');
  assert.equal(calls.length, 1, 'the answer is kept for that Yosys');
  assert.equal(await slangThreads(plain), '');
  assert.equal(await slangThreads(broken), '--threads 1 ');
  assert.deepEqual(calls[0], ['-p', 'help read_slang']);
});
