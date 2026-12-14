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
import { liveOf } from '../src/components/lab/reference/live';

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

test('timed input on the board edge is sampled on the next edge regardless of batch size', () => {
  for (const batch of [1, 2, 5, 10]) {
    const sim = new LabSim(
      { ...empty, nets: 5, ports: [port('d', 'input', 3)], dffs: [2, 3, 4, 0] },
      2,
    );
    const edges: number[] = [];
    const d = sim.probe(3, (_level, cycle) => edges.push(cycle));
    const q = sim.probe(4, (_level, cycle) => edges.push(cycle));
    sim.setInputAt(9.5, 3, 1);
    for (let i = 0; i < 10; i += batch) assert.equal(sim.run(batch), batch);
    assert.equal(sim.cycle, 10);
    assert.equal(d.level, 1);
    assert.equal(q.level, 0);
    sim.run(1);
    assert.deepEqual(edges, [9.5, 10.5]);
    assert.equal(sim.highUntilNow(d), 1.5);
    assert.equal(sim.highUntilNow(q), 0.5);
  }
});

test('the powered HC-SR04 preserves fractional echo timing across runtime batches', () => {
  const trigger = port('trig', 'output', 4);
  const echo = port('echo', 'input', 5);
  const design: LabDesign = {
    ...empty,
    nets: 7,
    ports: [port('clk', 'input', 2), port('pulse', 'input', 3), trigger, echo],
    dffs: [2, 3, 4, 1, 2, 5, 6, 0],
  };
  for (const batch of [1, 7, 5700]) {
    const layout = withSupply({
      parts: [part('hc-sr04', { distance: 2.125 })],
      wires: [
        { id: 'trig', from: 'hc-sr04:TRIG', to: 'board:75' },
        { id: 'echo', from: 'hc-sr04:ECHO', to: 'board:80' },
      ],
    });
    const lab = new LabRuntime(
      design,
      project('IO_LOC "clk" 4; IO_LOC "trig" 75; IO_LOC "echo" 80;'),
      layout,
    );
    lab.sim.setInput(3, 1);
    lab.sim.setInputAt(300, 3, 0);
    const edges: [number, number][] = [];
    const measured = lab.sim.probe(5, (level, cycle) => edges.push([level, cycle]));
    for (let done = 0; done < 5700; done += batch)
      lab.advance(Math.min(batch, 5700 - done), Infinity);
    assert.equal(lab.sim.cycle, 5700);
    assert.equal(lab.sim.values[5], 0);
    assert.deepEqual(edges, []);
    lab.advance(1, Infinity);
    assert.equal(lab.sim.values[5], 1);
    assert.equal(lab.sim.values[6], 0);
    lab.advance(4300, Infinity);
    assert.equal(lab.sim.cycle, 10001);
    assert.deepEqual(edges, [
      [1, 5700.5],
      [0, 9028.5],
    ]);
    assert.equal(measured.pulse, 3328);
    assert.equal(lab.devices.get('hc-sr04')!.view.measurements, 1);
  }
});

test('with both 74HC595 clocks tied together, the latch stays one shift behind', () => {
  const design: LabDesign = {
    ...empty,
    nets: 4,
    ports: [port('test_clock', 'input', 2), port('clk', 'output', 3), port('bit_in', 'output', 1)],
    gates: [LAB_OP.BUF, 2, 0, 0, 3],
  };
  const wires = [
    { id: 'data', from: 'board:75', to: 'sr595:DS' },
    { id: 'shift', from: 'board:80', to: 'sr595:SHCP' },
    { id: 'latch', from: 'board:80', to: 'sr595:STCP' },
  ];
  for (const order of [wires, [...wires].reverse()]) {
    const lab = new LabRuntime(
      design,
      project('IO_LOC "bit_in" 75; IO_LOC "clk" 80;'),
      withSupply({ parts: [part('sr595')], wires: order }),
    );
    const device = lab.devices.get('sr595')!;
    const samples: [unknown, unknown][] = [];
    for (let step = 0; step < 3; step++) {
      lab.sim.setInput(2, 1);
      lab.advance(1, Infinity);
      samples.push([device.view.register, device.view.latch]);
      lab.sim.setInput(2, 0);
      lab.advance(1, Infinity);
    }
    assert.deepEqual(samples, [
      [1, 0],
      [3, 1],
      [7, 3],
    ]);
  }
});

test('conflicting FPGA outputs mark every wire and expose no logic level in either order', () => {
  const wires = [
    { id: 'a', from: 'board:75', to: 'led:A' },
    { id: 'b', from: 'board:80', to: 'led:A' },
    { id: 'c', from: 'board:79', to: 'led:A' },
  ];
  const constraints = project('IO_LOC "a" 75; IO_LOC "b" 80; IO_LOC "c" 79;');
  for (const order of [wires, [...wires].reverse()]) {
    const layout = withSupply({ parts: [part('led', { activeLow: true })], wires: order });
    const design: LabDesign = {
      ...empty,
      ports: [port('a', 'output', 0), port('b', 'output', 1), port('c', 'input', 2)],
    };
    const lab = new LabRuntime(design, constraints, layout);
    lab.advance(100, Infinity);
    assert.equal(lab.wiringConflict, true);
    assert.deepEqual(
      wires.map(({ id }) => lab.wireState(id)),
      ['conflict', 'conflict', 'conflict'],
    );
    assert.equal(lab.terminalLevel('led:A'), null);
    assert.deepEqual(lab.devices.get('led')!.view.b, [0], 'even an active-low LED stays dark');
    const { solution } = liveOf(lab, layout);
    assert.equal(solution.values.get('led:A')?.voltage, null);
    assert.deepEqual([...solution.conflictedWires!].sort(), ['a', 'b', 'c']);

    const same = new LabRuntime(
      { ...design, ports: [port('a', 'output', 1), ...design.ports.slice(1)] },
      constraints,
      layout,
    );
    assert.equal(same.wiringConflict, false);
    assert.equal(same.terminalLevel('led:A'), 1);
    assert.equal(same.sim.values[2], 1, 'an FPGA input on the same wire receives the level');
  }
});

test('a released inout pad feeds its own pull and takes an outside drive; an active pad can conflict', () => {
  for (const [pull, expected] of [
    ['UP', 1],
    ['DOWN', 0],
    ['NONE', 0],
  ] as const) {
    const design: LabDesign = {
      ...empty,
      nets: 5,
      ports: [port('a', 'input', 2), port('b', 'inout', 3), port('enable', 'input', 4)],
      gates: [LAB_OP.TRI, 1, 4, 0, 3],
    };
    const cst = project(
      `IO_PORT "a[0]" PULL_MODE = ${pull}; IO_LOC "a" 79; IO_LOC "b" 80; IO_PORT "b" PULL_MODE=${pull};`,
    );
    const floating = new LabRuntime(design, cst, { parts: [], wires: [] });
    assert.equal(floating.sim.values[2], expected);
    assert.equal(floating.sim.values[3], expected);
    const lab = new LabRuntime(
      design,
      cst,
      withSupply({
        parts: [part('button')],
        wires: [{ id: 'drive', from: 'button:OUT', to: 'board:80' }],
      }),
    );
    assert.equal(lab.sim.values[3], 0);
    lab.sim.setInput(4, 1);
    lab.advance(0, 0);
    assert.equal(lab.wireState('drive'), 'conflict');
    lab.devices.get('button')!.act('set', { pin: 0, on: true });
    lab.advance(0, 0);
    assert.equal(lab.wireState('drive'), 'ok');
    assert.equal(lab.sim.values[3], 1);
  }
});

test('a powered pushbutton drives an LED directly and an incorrect supply wire is diagnosed', () => {
  const layout = withSupply({
    parts: [part('button'), part('led')],
    wires: [{ id: 'direct', from: 'button:OUT', to: 'led:A' }],
  });
  const lab = new LabRuntime(empty, project(''), layout);
  const led = lab.devices.get('led')!;
  const button = lab.devices.get('button')!;
  assert.equal(lab.wireState('direct'), 'ok');
  assert.deepEqual(led.view.b, [0]);
  button.act('set', { pin: 0, on: true });
  lab.advance(0, 0);
  assert.deepEqual(led.view.b, [1]);
  assert.equal(liveOf(lab, layout).solution.values.get('led:A')?.level, 1);
  button.act('set', { pin: 0, on: false });
  lab.advance(0, 0);
  assert.deepEqual(led.view.b, [0]);

  const unfed = new LabRuntime(empty, project(''), {
    ...layout,
    wires: layout.wires.map((wire) =>
      wire.from === 'button:VCC' ? { ...wire, to: 'board:GND' } : wire,
    ),
  });
  assert.equal(unfed.unpowered.has('button'), true);
  assert.equal(unfed.wireState('button-VCC'), 'power');

  const shorted = new LabRuntime(empty, project(''), {
    ...layout,
    wires: [...layout.wires, { id: 'short', from: 'board:3V3', to: 'board:GND' }],
  });
  assert.equal(shorted.wiringConflict, true);
  assert.equal(shorted.wireState('short'), 'conflict');
  assert.equal(shorted.wireState('button-VCC'), 'conflict');
  assert.equal(shorted.unpowered.has('led'), true);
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
