import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInit, previewSettle } from '../shared/circuit-eval';
import { LAB_OP, type LabDesign, type LabPort } from '../shared/lab';
import { emptyCircuit, newCircuitNode } from '../shared/schematic';
import type { Project } from '../shared/types';
import { BusBench } from '../src/lib/lab/bus/bench';
import { partById } from '../src/lib/lab/catalog';
import { LabSim } from '../src/lib/lab/engine';
import { LabRuntime, type LabPart } from '../src/lib/lab/runtime';
import { withSupply } from '../src/lib/lab/supply';

const port = (name: string, direction: LabPort['direction'], bit: number): LabPort => ({
  name,
  direction,
  bits: [bit],
  offset: 0,
  upto: false,
});
const project = (content: string): Project => ({
  name: 'Lab',
  board: 'tangnano20k',
  top: 'top',
  files: [{ name: 'board.cst', content }],
});
const empty: LabDesign = { top: 'top', nets: 3, ports: [], gates: [], dffs: [] };
const part = (def: string, opts: LabPart['opts'] = {}): LabPart => ({
  uid: def,
  def,
  opts,
  x: 700,
  y: 400,
  turn: 0,
});

test('encoder steps drive an FPGA pad while its internal output is released', () => {
  const encoder = part('encoder');
  const lab = new LabRuntime(
    { ...empty, ports: [port('pad', 'inout', 2)], gates: [LAB_OP.TRI, 1, 0, 0, 2] },
    project('IO_LOC "pad" 75;'),
    withSupply({
      parts: [encoder],
      wires: [{ id: 'encoder-a', from: 'encoder:A', to: 'board:75' }],
    }),
  );
  assert.equal(lab.wireState('encoder-a'), 'ok');
  assert.equal(lab.sim.values[2], 1);
  const levels: number[] = [];
  lab.sim.probe(2, (level) => levels.push(level));
  lab.devices.get(encoder.uid)!.act('turn', 1);
  lab.advance(15, Infinity);
  assert.equal(lab.sim.values[2], 0);
  assert.deepEqual(levels, [0]);
  lab.advance(50_000, Infinity);
  assert.deepEqual(levels, [0, 1]);
});

test('a pulse generator cancels its old edge and uses the new half-period', () => {
  const pulse = part('pulse', { hz: 2 });
  const lab = new LabRuntime(
    { ...empty, ports: [port('signal', 'input', 2)] },
    project('IO_LOC "signal" 75;'),
    withSupply({
      parts: [pulse],
      wires: [{ id: 'pulses', from: 'pulse:OUT', to: 'board:75' }],
    }),
  );
  const edges: [number, number][] = [];
  lab.sim.probe(2, (level, cycle) => edges.push([cycle, level]));
  lab.advance(100, Infinity);
  lab.devices.get(pulse.uid)!.act('hz', 1000);
  assert.equal(lab.sim.pendingInputs(), 1);
  lab.advance(30_000, Infinity);
  assert.deepEqual(
    edges.map(([, level]) => level),
    [0, 1],
  );
  assert.equal(edges[1][0] - edges[0][0], 13_500);
});

test('PS/2 holds the second byte of an extended code until the FPGA releases the clock', () => {
  const bench = new BusBench(
    {
      ...empty,
      nets: 5,
      ports: [port('clk', 'inout', 2), port('data', 'inout', 3), port('hold', 'input', 4)],
      gates: [LAB_OP.TRI, 0, 4, 0, 2, LAB_OP.TRI, 0, 0, 0, 3],
    },
    project('IO_LOC "clk" 75;\nIO_LOC "data" 80;'),
    [{ def: partById.get('ps2-keyboard')!, wires: { CLK: 75, DATA: 80 } }],
  );
  const keyboard = bench.devices[0];
  const bits: number[] = [];
  bench.sim.probe(2, (level) => {
    if (!level) bits.push(bench.sim.values[3]);
  });
  keyboard.act('key', { id: 'Up', on: true });
  assert.equal((keyboard.view.sent as number[]).length, 0);
  bench.sim.setInputAt(26_000, 4, 1);
  bench.advance(90_000);
  assert.deepEqual(keyboard.view.sent, [0xe0]);
  assert.equal(keyboard.view.queued, 1);
  assert.equal(bits.length, 12, 'eleven PS/2 edges and one host inhibit edge');
  assert.deepEqual(bits.slice(1, 9), [0, 0, 0, 0, 0, 1, 1, 1]);
  bits.length = 0;
  bench.sim.setInput(4, 0);
  bench.advance(40_000);
  assert.deepEqual(keyboard.view.sent, [0xe0, 0x75]);
  assert.equal(keyboard.view.queued, 0);
  assert.deepEqual(bits, [0, 1, 0, 1, 0, 1, 1, 1, 0, 0, 1]);
});

test('the lab settles a chain of forty asynchronous presets in one refresh', () => {
  const count = 40;
  const sim = new LabSim(
    {
      ...empty,
      nets: count + 3,
      ports: [port('preset', 'input', 2)],
      dffs: Array.from({ length: count }, (_, i) => [0, 0, i + 3, 0]).flat(),
      resets: Array.from({ length: count }, (_, i) => [i, i + 2, 1]).flat(),
    },
    null,
  );
  sim.setInput(2, 1);
  sim.refresh();
  assert.equal(sim.settleError, '');
  assert.deepEqual([...sim.values.slice(3)], Array(count).fill(1));
});

test('the lab diagnoses an oscillating preset/clear loop and stops advancing', () => {
  const sim = new LabSim(
    {
      ...empty,
      nets: 4,
      gates: [LAB_OP.NOT, 2, 0, 0, 3],
      dffs: [0, 0, 2, 0],
      resets: [0, 2, 0, 0, 3, 1],
    },
    null,
  );
  assert.match(sim.settleError, /зациклились/);
  assert.equal(sim.run(10), 0);
});

test('preview settles an asynchronous cascade and diagnoses a repeating state', () => {
  const doc = emptyCircuit();
  const registers = Array.from({ length: 10 }, (_, index) => ({
    ...newCircuitNode(doc, 'reg', { init: true, apre: true }),
    id: 'reg' + index,
  }));
  const first = { ...newCircuitNode(doc, 'const', { value: '1' }), id: 'one' };
  doc.nodes.push(first, ...registers);
  doc.wires = registers.map((register, index) => ({
    id: 'wire' + index,
    from: {
      node: index === 0 ? first.id : registers[index - 1].id,
      pin: index === 0 ? 'Y' : 'Q',
    },
    to: { node: register.id, pin: 'APRE' },
  }));
  const settled = previewSettle(doc, previewInit(doc));
  assert.equal(settled.error, undefined);
  assert.deepEqual(
    registers.map(({ id }) => settled.values.get(id + '.Q')),
    Array(10).fill(1n),
  );

  const feedback = emptyCircuit();
  feedback.nodes.push(
    { ...registers[0], params: { ...registers[0].params, aclr: true } },
    { ...newCircuitNode(feedback, 'buf', { invert: true }), id: 'inv' },
  );
  feedback.wires = [
    { id: '1', from: { node: 'reg0', pin: 'Q' }, to: { node: 'reg0', pin: 'ACLR' } },
    { id: '2', from: { node: 'reg0', pin: 'Q' }, to: { node: 'inv', pin: 'A' } },
    { id: '3', from: { node: 'inv', pin: 'Y' }, to: { node: 'reg0', pin: 'APRE' } },
  ];
  assert.match(previewSettle(feedback, previewInit(feedback)).error ?? '', /зациклились/);
});

test('controlling AND and OR values resolve unknown inputs in the preview', () => {
  for (const [op, control, invert, inverted, expected] of [
    ['and', '0', false, 0, 0n],
    ['or', '15', false, 0, 15n],
    ['and', '15', true, 2, 15n],
    ['or', '0', true, 2, 0n],
    ['xor', '0', false, 0, null],
    ['and', '3', false, 0, null],
  ] as const) {
    const doc = emptyCircuit();
    doc.nodes = [
      { ...newCircuitNode(doc, 'reg', { width: 4 }), id: 'unknown' },
      { ...newCircuitNode(doc, 'const', { width: 4, value: control }), id: 'control' },
      { ...newCircuitNode(doc, 'gate', { width: 4, op, invert, inverted }), id: 'gate' },
    ];
    doc.wires = [
      { id: '1', from: { node: 'unknown', pin: 'Q' }, to: { node: 'gate', pin: 'A' } },
      { id: '2', from: { node: 'control', pin: 'Y' }, to: { node: 'gate', pin: 'B' } },
    ];
    assert.equal(previewSettle(doc, previewInit(doc)).values.get('gate.Y'), expected, op);
  }
});
