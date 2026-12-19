import assert from 'node:assert/strict';
import test from 'node:test';
import { wrapForBoard, type Wrapped } from '../src/learn/content/onboard-wrap';
import { validateProject } from '../shared/project-validation';
import type { Project } from '../shared/types';

const design = (header: string): Project => ({
  name: 'demo',
  top: 'top',
  board: 'tangnano20k',
  files: [{ name: 'top.v', content: `module top (${header});\nendmodule\n` }],
});
const idle = { clock: null, reset: null, resetActiveLow: false };

function wrap(...args: Parameters<typeof wrapForBoard>): Wrapped {
  const result = wrapForBoard(...args);
  assert.ok(!('problem' in result), JSON.stringify(result));
  assert.doesNotThrow(() => validateProject(result.project));
  return result;
}
const file = (result: Wrapped, name: string) =>
  result.project.files.find((item) => item.name === name)!.content;

test('two input bits are held by the buttons, pressed meaning 1 on either board', () => {
  const module = design('input wire a, input wire b, output wire y');
  const nano20 = wrap(module, idle, 'tangnano20k');
  assert.match(file(nano20, 'onboard.v'), /wire \[1:0\] press = key;/);
  assert.match(file(nano20, 'onboard.v'), /\.a\(press\[0\]\),\s+\.b\(press\[1\]\)/);
  assert.match(file(nano20, 'onboard.v'), /assign led = ~\(\{5'b0, result\}\);/);
  assert.match(file(nano20, 'board.cst'), /IO_LOC "key\[0\]" 88;/);
  const nano9 = wrap(module, idle, 'tangnano9k');
  assert.match(file(nano9, 'onboard.v'), /wire \[1:0\] press = ~key;/);
});

test('more input bits than buttons are counted up and shown on spare LEDs', () => {
  const result = wrap(
    design('input wire [3:0] a, input wire [3:0] b, output wire eq'),
    idle,
    'tangnano20k',
  );
  const code = file(result, 'onboard.v');
  assert.match(code, /reg \[3:0\] value1 = 0;/);
  assert.match(code, /reg \[3:0\] value2 = 0;/);
  // Eight bits of input do not fit beside the answer: a held button shows them.
  assert.match(code, /\(press\[0\] \| press\[1\]\) \? /);
});

test('a clock is slowed, a reset takes the second button, a UART keeps its pins', () => {
  const counter = wrap(
    design('input wire clk, input wire rst_n, output reg [3:0] q'),
    { clock: 'clk', reset: 'rst_n', resetActiveLow: true },
    'tangnano20k',
  );
  assert.match(file(counter, 'onboard.v'), /23'd6749999/);
  assert.match(file(counter, 'onboard.v'), /\.rst_n\(~press\[1\]\)/);
  assert.match(file(counter, 'board.cst'), /IO_LOC "board_clk" 4;/);
  const uart = wrap(
    design('input wire clk, input wire start, output wire tx'),
    { clock: 'clk', reset: null, resetActiveLow: false },
    'tangnano20k',
  );
  assert.equal(uart.speed, 'full');
  assert.match(file(uart, 'onboard.v'), /\.clk\(board_clk\)/);
  assert.match(file(uart, 'board.cst'), /IO_LOC "uart_tx" 69;/);
});

test('an answer wider than the LEDs is shown in halves', () => {
  const result = wrap(design('input wire a, output wire [7:0] y'), idle, 'tangnano20k');
  assert.match(file(result, 'onboard.v'), /tick\[25\] \? \{4'b0, result\[7:6\]\} : result\[5:0\]/);
});

test('a header whose widths cannot be read says so', () => {
  const result = wrapForBoard(design('input wire [W-1:0] a'), idle, 'tangnano20k');
  assert.ok('problem' in result);
});
