import assert from 'node:assert/strict';
import test from 'node:test';
import { runYosys } from '@yowasp/yosys';
import type { YosysNetlist } from '../shared/types';
import { dropUnconstrainedPads } from '../server/unconstrained';
// @ts-expect-error The runner helpers are plain JavaScript modules.
import * as compat from '../server/verilog-compat.mjs';

const { compatibleProject, hasProtectedVerilog, reportRealParameters } = compat;

test('only an unambiguous memory basename receives a root alias', () => {
  const input = {
    files: [
      { name: 'a/init.hex', content: '0\n' },
      { name: 'b/init.hex', content: '1\n' },
      { name: 'b/firmware.mem', content: '2\n' },
      { name: 'boot.hex', content: '3\n' },
      { name: 'a/boot.hex', content: '4\n' },
      { name: 'b/group.hex', content: '5\n' },
      { name: 'group.hex/top.v', content: 'module top; endmodule' },
    ],
  };
  assert.deepEqual(compatibleProject(input, () => {}).files, [
    ...input.files,
    { name: 'firmware.mem', content: '2\n' },
  ]);
});

test('real parameters and their dependent expressions reach Yosys unchanged', () => {
  const source = `module top;
parameter integer T = 1.2, B = -1.5;
parameter HIGH = 27_000_000 / 1_000_000 * 0.85;
localparam A = 1.5, C = A * 2;
parameter NAME = "v1.5";
endmodule
`;
  const original = { files: [{ name: 'top.v', content: source }] };
  assert.equal(compatibleProject(original, () => {}).files[0].content, source);
  const notes: string[] = [];
  reportRealParameters(original, (text: string) => notes.push(text));
  assert.match(notes[0], /top\.v:3: Warning: параметр HIGH/);
});

test('procedural writes never change a port declared as an input', () => {
  const notes: string[] = [];
  const project = compatibleProject(
    {
      files: [
        {
          name: 'a.v',
          content:
            'module a(input clk, input reg out); // input reg here\nalways @(posedge clk) out <= 1;\nendmodule',
        },
        { name: 'board.cst', content: 'input reg' },
      ],
    },
    (text: string) => notes.push(text),
  ) as { files: { content: string }[] };
  assert.match(project.files[0].content, /input\s+out\); \/\/ input reg here/);
  assert.doesNotMatch(project.files[0].content, /output/);
  assert.equal(project.files[1].content, 'input reg');
  assert.equal(notes.length, 1);
});

test('pragma protect is recognized only as a directive in an HDL file', () => {
  const directive = '`pragma protect begin_protected';
  for (const content of [
    '// ' + directive,
    '/* ' + directive + ' */',
    'localparam S = "' + directive + '";',
  ]) {
    assert.equal(hasProtectedVerilog({ name: 'top.v', content }), false);
  }
  assert.equal(hasProtectedVerilog({ name: 'board.cst', content: directive }), false);
  assert.equal(hasProtectedVerilog({ name: 'core.svh', content: directive }), true);
});

test('ports without a pin are left out of the bitstream and unplaced inputs read zero', () => {
  const flat = JSON.stringify({
    modules: {
      top: {
        ports: {
          clk: { direction: 'input', bits: [2] },
          key: { direction: 'input', bits: [3] },
          led: { direction: 'output', bits: [4, 5] },
          spare: { direction: 'output', bits: [6] },
        },
        cells: {
          clk_pad: { type: 'IBUF', connections: { I: [2], O: [10] } },
          key_pad: { type: 'IBUF', connections: { I: [3], O: [11] } },
          led0: { type: 'OBUF', connections: { I: [12], O: [4] } },
          led1: { type: 'OBUF', connections: { I: [13], O: [5] } },
          spare_pad: { type: 'OBUF', connections: { I: [14], O: [6] } },
          logic: { type: 'LUT2', connections: { I0: [10], I1: [11], F: [12] } },
        },
      },
    },
  });
  const cst = 'IO_LOC "clk" 4;\nIO_LOC "led[0]" 15; // IO_LOC "spare" 16;\nIO_LOC "led[1]" 16;\n';
  const { json, dropped } = dropUnconstrainedPads(flat, cst, 'top');
  assert.deepEqual(dropped, ['key', 'spare']);
  const top = JSON.parse(json).modules.top;
  assert.deepEqual(Object.keys(top.ports), ['clk', 'led']);
  assert.deepEqual(Object.keys(top.cells), ['clk_pad', 'led0', 'led1', 'logic']);
  assert.deepEqual(top.cells.logic.connections.I1, ['0'], 'the unplaced input reads zero');
  assert.equal(dropUnconstrainedPads(json, cst, 'top').dropped.length, 0);
});

test('a differential pair named by its P pin gets a pin for the N port as well', () => {
  const flat = JSON.stringify({
    modules: {
      top: {
        ports: {
          r: { direction: 'input', bits: [2] },
          tp: { direction: 'output', bits: [3] },
          tn: { direction: 'output', bits: [4] },
        },
        cells: {
          buf: { type: 'TLVDS_OBUF', connections: { I: [2], O: [3], OB: [4] } },
        },
      },
    },
  });
  const cst = 'IO_LOC "r" 15;\nIO_LOC "tp" 33,34;\nIO_PORT "tp" IO_TYPE=LVCMOS33D;\n';
  const result = dropUnconstrainedPads(flat, cst, 'top');
  assert.deepEqual(result.dropped, [], 'the N port is not thrown away');
  assert.match(result.cst, /IO_LOC "tn" 34;/);
  assert.deepEqual(Object.keys(JSON.parse(result.json).modules.top.cells), ['buf']);
});

test('an input that clocks a register must have a pin: no silent dead clock', () => {
  const flat = JSON.stringify({
    modules: {
      top: {
        ports: {
          clk: { direction: 'input', bits: [2] },
          q: { direction: 'output', bits: [3] },
        },
        cells: {
          clk_pad: { type: 'IBUF', connections: { I: [2], O: [10] } },
          ff: { type: 'DFF', connections: { CLK: [10], D: [11], Q: [12] } },
          q_pad: { type: 'OBUF', connections: { I: [12], O: [3] } },
        },
      },
    },
  });
  assert.throws(
    () => dropUnconstrainedPads(flat, 'IO_LOC "q" 15;', 'top'),
    /Тактовому входу clk не назначен вывод/,
  );
});

test('the P line of a differential pair keeps one pin, as nextpnr reads it', () => {
  const flat = JSON.stringify({
    modules: {
      top: {
        ports: {
          tp: { direction: 'output', bits: [3] },
          tn: { direction: 'output', bits: [4] },
        },
        cells: {
          buf: { type: 'TLVDS_OBUF', connections: { I: [2], O: [3], OB: [4] } },
        },
      },
    },
  });
  const { cst } = dropUnconstrainedPads(flat, 'IO_LOC "tp" 33,34;', 'top');
  assert.match(cst, /IO_LOC "tp" 33;/);
  assert.doesNotMatch(cst, /33,34/);
});

test('an input with a stray reg that the module only reads stays an input', () => {
  const notes: string[] = [];
  const project = compatibleProject(
    {
      files: [
        {
          name: 'a.v',
          content:
            'module a(input clk, input reg d, output reg q);\nalways @(posedge clk) q <= d;\nendmodule',
        },
      ],
    },
    (text: string) => notes.push(text),
  ) as { files: { content: string }[] };
  assert.match(project.files[0].content, /module a\(input clk, input\s+d, output reg q\)/);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /направление «input» сохранено/);
});

test('a byte-order mark at the start of a source file is removed', () => {
  const project = compatibleProject(
    { files: [{ name: 'top.v', content: '﻿module top; endmodule' }] },
    () => {},
  ) as { files: { content: string }[] };
  assert.equal(project.files[0].content, 'module top; endmodule');
});

test('an object macro naming the module does not hide its ANSI port declarations', async () => {
  const files = [
    {
      name: 'top.v',
      content: '`include "top.vh"\nmodule `TOP(input reg a, output y); assign y = a; endmodule',
    },
    { name: 'top.vh', content: '`define TOP top' },
  ];
  const adapted = compatibleProject({ files }, () => {}).files;
  assert.match(adapted[0].content, /module `TOP\(input\s+a, output y\)/);
  const output = await runYosys(
    ['-p', 'read_verilog top.v; hierarchy -top top; write_json out.json'],
    Object.fromEntries(
      adapted.map(({ name, content }: { name: string; content: string }) => [name, content]),
    ),
    { stdout: () => {}, stderr: () => {}, decodeASCII: true },
  );
  assert.ok(output?.['out.json']);
});

test('a one-bit port constrained as x[0] is read as x by nextpnr', () => {
  const flat = JSON.stringify({
    modules: {
      top: {
        ports: { led: { direction: 'output', bits: [3] } },
        cells: { o: { type: 'OBUF', connections: { I: [4], O: [3] } } },
      },
    },
  });
  const result = dropUnconstrainedPads(flat, 'IO_LOC "led[0]" 10;', 'top');
  assert.deepEqual(result.dropped, []);
  assert.match(result.cst, /IO_LOC "led" 10;/);
  assert.doesNotMatch(result.cst, /led\[0\]/);
});

test('compatibility preserves the synthesized connection of a port named reg$flag', async () => {
  const content = 'module top(input reg$flag, output y); assign y = reg$flag; endmodule';
  const project = { files: [{ name: 'top.v', content }] };
  const adapted = compatibleProject(project, () => assert.fail('a port name was rewritten'));
  for (const source of [content, adapted.files[0].content]) {
    const files = await runYosys(
      ['-p', 'read_verilog top.v; hierarchy -top top; write_json out.json'],
      { 'top.v': source },
      { stdout: () => {}, stderr: () => {}, decodeASCII: true },
    );
    const json = files!['out.json'];
    assert.ok(typeof json === 'string' || json instanceof Uint8Array);
    const { ports } = (
      JSON.parse(typeof json === 'string' ? json : new TextDecoder().decode(json)) as YosysNetlist
    ).modules.top;
    assert.deepEqual(ports['reg$flag'].bits, ports.y.bits);
  }
});
test('compatibility preserves the connections made by a continued macro with token pasting', async () => {
  const content = [
    '\x60define PORT(s) \\',
    '  input reg\x60\x60s',
    '\x60define BUS(x) x\x60\x60_bus',
    'module top(\x60PORT(_en), \x60BUS(input reg), input passthrough, output [2:0] y);',
    'assign y = {passthrough, reg_bus, reg_en};',
    'endmodule',
  ].join('\n');
  const adapted = compatibleProject({ files: [{ name: 'top.v', content }] }, () => {}).files[0]
    .content;
  assert.match(adapted, /input reg\x60\x60s/);
  assert.match(adapted, /\x60BUS\(input reg\)/);
  async function ports(source: string) {
    const files = await runYosys(
      ['-p', 'read_verilog top.v; hierarchy -top top; write_json out.json'],
      { 'top.v': source },
      { stdout: () => {}, stderr: () => {}, decodeASCII: true },
    );
    const json = files!['out.json'];
    assert.ok(typeof json === 'string' || json instanceof Uint8Array);
    return (
      JSON.parse(typeof json === 'string' ? json : new TextDecoder().decode(json)) as YosysNetlist
    ).modules.top.ports;
  }
  const original = await ports(content);
  assert.deepEqual(await ports(adapted), original);
  assert.deepEqual(original.y.bits, [
    ...original.reg_en.bits,
    ...original.reg_bus.bits,
    ...original.passthrough.bits,
  ]);
});

test('macro rewrites follow undef, redefinition, include order and source order', () => {
  const files = [
    { name: 'before.v', content: '`define UNIT(x) x' },
    {
      name: 'top.v',
      content: [
        '`UNIT(input reg)',
        '`include "object.vh"',
        'module `UNIT(input reg a, output y); assign y = a; endmodule',
      ].join('\n'),
    },
    { name: 'object.vh', content: '`undef UNIT\n`define UNIT top' },
    { name: 'after.v', content: '`define UNIT(x) x' },
  ];
  const { files: adapted } = compatibleProject({ files }, () => {});
  assert.match(adapted[1].content, /\x60UNIT\(input reg\)\n/);
  assert.match(adapted[1].content, /module \x60UNIT\(input\s+a,/);
  const single = compatibleProject(
    {
      files: [
        {
          name: 'top.v',
          content:
            '`define UNIT(x) x\n`undef UNIT\n`define UNIT top\nmodule `UNIT(input reg a); endmodule',
        },
      ],
    },
    () => {},
  );
  assert.match(single.files[0].content, /module \x60UNIT\(input\s+a\)/);
});

test('an included .svh can redefine an object macro in a Verilog project', async () => {
  const files = [
    {
      name: 'top.v',
      content: [
        '\x60define PORT before',
        '\x60include "ports.svh"',
        'module top(\x60PORT(input reg), output y); assign y = reg_bus; endmodule',
      ].join('\n'),
    },
    { name: 'ports.svh', content: '\x60undef PORT\n\x60define PORT(x) x\x60\x60_bus' },
  ];
  for (const sources of [files, compatibleProject({ files }, () => {}).files as typeof files]) {
    const output = await runYosys(
      ['-p', 'read_verilog top.v; hierarchy -top top; write_json out.json'],
      Object.fromEntries(sources.map(({ name, content }) => [name, content])),
      { stdout: () => {}, stderr: () => {}, decodeASCII: true },
    );
    const json = output!['out.json'];
    assert.ok(typeof json === 'string' || json instanceof Uint8Array);
    const { ports } = (
      JSON.parse(typeof json === 'string' ? json : new TextDecoder().decode(json)) as YosysNetlist
    ).modules.top;
    assert.deepEqual(ports.reg_bus.bits, ports.y.bits);
  }
});
