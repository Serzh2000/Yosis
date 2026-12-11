import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInit, previewSetInput, previewValues } from '../shared/circuit-eval';
import {
  boardAssignments,
  compileCircuit,
  emptyCircuit,
  library,
  newLibraryNode,
  type CircuitDocument,
} from '../shared/schematic';
import { append, compareWithVerilog, runVerilog, wire } from './circuit-harness';

function add(doc: CircuitDocument, id: string) {
  const node = newLibraryNode(doc, id);
  doc.nodes.push(node);
  return node;
}

test('each processing preset as inserted from the palette agrees with Icarus', async () => {
  // Ports, labels and annotations need complete circuits, tested below.
  const special = new Set([
    'input',
    'output',
    'tag_out',
    'tag_in',
    'note',
    's1',
    's2',
    'led',
    'clock27',
    'ledbank',
  ]);
  const presets = library
    .filter((entry) => !special.has(entry.id))
    .map((entry) => {
      const { kind, params } = newLibraryNode(emptyCircuit(), entry.id);
      assert.equal(kind, entry.kind, entry.id);
      return { title: entry.id, kind, params };
    });
  assert.deepEqual(await compareWithVerilog(presets), []);
});

test('selecting either button first uses the requested physical pin and then the free pin', () => {
  for (const [first, second, pins] of [
    ['s1', 's2', [88, 87]],
    ['s2', 's1', [87, 88]],
  ] as const) {
    const doc = emptyCircuit();
    assert.equal(add(doc, first).params.which, first);
    assert.equal(add(doc, first).params.which, second);
    assert.deepEqual(
      boardAssignments(doc).map((port) => port.pin),
      pins,
    );
  }
});

test('automatic board port names avoid existing signal names', () => {
  for (const [id, name] of [
    ['clock27', 'clk'],
    ['s1', 's1'],
    ['s2', 's2'],
    ['led', 'led0'],
  ]) {
    const doc = emptyCircuit();
    append(doc, 'input', name);
    assert.notEqual(add(doc, id).name, name, id);
  }
});

test('a labelled path connects the two ports in preview and Verilog, ignoring notes', async () => {
  const doc = emptyCircuit();
  const input = add(doc, 'input');
  const output = add(doc, 'output');
  const send = add(doc, 'tag_out');
  const receive = add(doc, 'tag_in');
  receive.name = send.name;
  wire(doc, input, 'Y', send, 'A');
  wire(doc, receive, 'Y', output, 'A');
  const source = compileCircuit(doc, 'dut');
  add(doc, 'note');
  assert.equal(compileCircuit(doc, 'dut'), source);
  for (const bit of [0n, 1n]) {
    const state = previewSetInput(previewInit(doc), input.id, bit, 1);
    assert.equal(previewValues(doc, state).get(receive.id + '.Y'), bit);
  }
  await runVerilog(`${source}
    module tb;
      reg a;
      wire y;
      dut u(a, y);
      initial begin
        a = 0; #1; if (y !== 0) $fatal(1);
        a = 1; #1; if (y !== 1) $fatal(1);
      end
    endmodule`);
});

test('the board clock samples S2 independently of S1 and LED0 is active low', async () => {
  const doc = emptyCircuit();
  const s2 = add(doc, 's2');
  const s1 = add(doc, 's1');
  const clk = add(doc, 'clock27');
  const led = add(doc, 'led');
  const ff = add(doc, 'dffe');
  wire(doc, s2, 'Y', ff, 'D');
  wire(doc, s1, 'Y', ff, 'EN');
  wire(doc, clk, 'Y', ff, 'CLK');
  wire(doc, ff, 'Q', led, 'A');
  assert.deepEqual(
    boardAssignments(doc).map((port) => port.pin),
    [87, 88, 4, 15],
  );
  await runVerilog(`${compileCircuit(doc, 'dut')}
    module tb;
      reg clk = 0, s1 = 1, s2 = 0;
      wire led0;
      dut u(.*);
      initial begin
        #1; clk = 1; #1; if (led0 !== 1) $fatal(1);
        clk = 0; s1 = 0; s2 = 1;
        #1; clk = 1; #1; if (led0 !== 1) $fatal(1);
        clk = 0; s1 = 1;
        #1; clk = 1; #1; if (led0 !== 0) $fatal(1);
      end
    endmodule`);
});

test('the LED bank maps all six pins and inverts all 64 input patterns', async () => {
  const doc = emptyCircuit();
  const input = append(doc, 'input', 'bits', { width: 6 });
  wire(doc, input, 'Y', add(doc, 'ledbank'), 'A');
  assert.deepEqual(
    boardAssignments(doc).map((port) => port.pin),
    [15, 16, 17, 18, 19, 20],
  );
  await runVerilog(`${compileCircuit(doc, 'dut')}
    module tb;
      reg [5:0] a;
      wire [5:0] y;
      integer i;
      dut u(a, y);
      initial for (i = 0; i < 64; i = i + 1) begin
        a = i; #1; if (y !== ~a) $fatal(1);
      end
    endmodule`);
});
