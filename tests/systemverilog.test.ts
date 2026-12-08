import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasVerilogOnlySyntax,
  projectInSystemVerilog,
  proseInSystemVerilog,
  toSystemVerilog,
} from '../src/lib/systemverilog';

// What the rule of the SystemVerilog record derives, and what it leaves alone. The textbook
// shows listings twice through this: one table of cases instead of two copies of every listing.

test('ports, declarations and always blocks are written the SystemVerilog way', () => {
  assert.equal(
    toSystemVerilog(
      'module top(input wire a, output reg [3:0] y);\n' +
        '    reg run;\n' +
        '    wire help = a;\n' +
        '    assign y = help;\n' +
        'endmodule\n',
    ),
    'module top (\n' +
      '    input logic a,\n' +
      '    output logic [3:0] y\n' +
      ');\n' +
      '    logic run;\n' +
      '    logic help;\n' +
      '    assign help = a;\n' +
      '    assign y = help;\n' +
      'endmodule\n',
  );
  assert.equal(
    toSystemVerilog('module top(input clk, reset, enable, output reg q);\nendmodule\n'),
    'module top (\n' +
      '    input logic clk,\n' +
      // The direction carries over to the bare names, as the language reads it.
      '    reset,\n' +
      '    enable,\n' +
      '    output logic q\n' +
      ');\n' +
      'endmodule\n',
  );
  assert.equal(
    toSystemVerilog('always @(posedge clk) begin\n    q <= d;\nend\n'),
    'always_ff @(posedge clk) begin\n    q <= d;\nend\n',
  );
  assert.equal(toSystemVerilog('always @* y = a;'), 'always_comb y = a;');
  assert.equal(
    toSystemVerilog('always @(*) begin\n    y = a;\nend'),
    'always_comb begin\n    y = a;\nend',
  );
  assert.equal(toSystemVerilog('integer i;'), 'int i;');
  // A tri-state bus keeps its wire: it may have several sources.
  assert.equal(toSystemVerilog('inout wire bus;'), 'inout wire bus;');
});

test('a listing longer than the card breaks after or and keeps its comments', () => {
  assert.equal(
    toSystemVerilog("    always @(posedge clk or posedge rst)\n    if (rst) q <= 1'b0;\n"),
    '    always_ff @(posedge clk or\n                posedge rst)\n' + "    if (rst) q <= 1'b0;\n",
  );
  assert.equal(
    toSystemVerilog('// счёт\nalways @(posedge clk)\n    q <= d;\n'),
    '// счёт\nalways_ff @(posedge clk)\n    q <= d;\n',
  );
  assert.equal(
    toSystemVerilog('assign y = a; // TODO: переворачивать\n'),
    'assign y = a; // TODO: переворачивать\n',
  );
});

test('the rule recognises what only Verilog-2001 writes', () => {
  assert.equal(hasVerilogOnlySyntax('always @(posedge clk) q <= d;'), true);
  assert.equal(hasVerilogOnlySyntax('always_comb q <= d;'), false);
  assert.equal(hasVerilogOnlySyntax('input wire a;'), true);
  assert.equal(hasVerilogOnlySyntax('input logic a;'), false);
  assert.equal(hasVerilogOnlySyntax('reg q;'), true);
  assert.equal(hasVerilogOnlySyntax('logic q;'), false);
  assert.equal(hasVerilogOnlySyntax('inout wire bus;'), false);
  assert.equal(hasVerilogOnlySyntax('// always @* в комментарии'), false);
});

test('the prose changes the name of the language and the words of code spans', () => {
  assert.equal(
    proseInSystemVerilog('Запиши это на Verilog: `always @(posedge clk)` — и проверь.'),
    'Запиши это на SystemVerilog: `always_ff @(posedge clk)` — и проверь.',
  );
  // The simulator keeps its name; the standard keeps its name.
  assert.equal(
    proseInSystemVerilog('Icarus Verilog читает Verilog-2001.'),
    'Icarus Verilog читает Verilog-2001.',
  );
  assert.equal(
    proseInSystemVerilog('объяви `reg [3:0] mem [0:7];`'),
    'объяви `logic [3:0] mem [0:7];`',
  );
  // A span that binds a wire to its driver is not derived: it is written as a twin.
  assert.equal(
    proseInSystemVerilog('это `wire tick = a & b;` остаётся'),
    'это `wire tick = a & b;` остаётся',
  );
});

test('a project becomes a file .sv with the same content', () => {
  const project = {
    name: 'p',
    top: 'top',
    board: 'tangnano20k' as const,
    files: [
      { name: 'top.v', content: 'module top(input wire a);\nendmodule\n' },
      { name: 'pins.cst', content: 'IO_LOC "a" 88;' },
    ],
  };
  const next = projectInSystemVerilog(project);
  assert.equal(next.files[0].name, 'top.sv');
  assert.match(next.files[0].content, /input logic a/);
  assert.equal(next.files[1].name, 'pins.cst');
  // The old project is untouched.
  assert.equal(project.files[0].name, 'top.v');
});

test('a wire with a driver whose expression holds commas stays a continuous assignment', () => {
  const sv = toSystemVerilog(
    [
      'wire [1:0] address = {button1, button0};',
      'wire [5:0] lights = pick ? {a[4:0], a[5]} : {a[0], a[5:1]};',
      'wire x = f(p, q), y = ~x;',
      "wire signed [6:0] s = sel ? 7'sd32 : 7'sd0;",
    ].join('\n'),
  );
  assert.match(sv, /logic \[1:0\] address;\nassign address = \{button1, button0\};/);
  assert.match(
    sv,
    /logic \[5:0\] lights;\nassign lights = pick \? \{a\[4:0\], a\[5\]\} : \{a\[0\], a\[5:1\]\};/,
  );
  assert.match(sv, /logic x, y;\nassign x = f\(p, q\);\nassign y = ~x;/);
  assert.match(sv, /logic signed \[6:0\] s;\nassign s = sel \? 7'sd32 : 7'sd0;/);
  // None of them is left as a variable with an initial value.
  assert.doesNotMatch(sv, /logic[^;\n]*=/);
});
