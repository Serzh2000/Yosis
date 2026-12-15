import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, nanoBoardIds, tangIoType, type NanoBoardId } from '../shared/boards';
import { emptyCircuit, newCircuitNode, starterCircuit } from '../shared/schematic';
import type { Project } from '../shared/types';
import { syncBoardConstraints } from '../src/lib/circuit-board';
import { explainFunction } from '../src/lib/pin-glossary';
import { applySuggestions, ledBusPlan, quickSuggestions } from '../src/lib/pin-hints';
import {
  applyCstPinEdit,
  applyPinEdit,
  pinCompatibility,
  pinPosition,
  plannerIssues,
  readCst,
  readPinProperties,
  type PlannerSignal,
} from '../src/lib/pin-planner';
import { packageLabel, packagePinsFor, pinName } from '../src/lib/tang-pins';

function project(board: NanoBoardId, cst?: string): Project {
  return {
    name: board,
    top: 'top',
    board,
    files: [
      {
        name: 'top.v',
        content: 'module top(input clk, input s1, input s2, output led); endmodule',
      },
      ...(cst ? [{ name: 'board.cst', content: cst }] : []),
    ],
  };
}
const signals: PlannerSignal[] = [
  { name: 'clk', direction: 'input' },
  { name: 's1', direction: 'input' },
  { name: 's2', direction: 'input' },
  { name: 'led', direction: 'output' },
];
const expected: Record<
  NanoBoardId,
  {
    package: string;
    inputs: number[];
    leds: number[];
    uart: number[];
    buttonType: string;
    ledType: string;
  }
> = {
  tangnano: {
    package: 'QN48',
    inputs: [35, 14, 15],
    leds: [18, 16, 17],
    uart: [],
    buttonType: 'LVCMOS33',
    ledType: 'LVCMOS33',
  },
  tangnano20k: {
    package: 'QN88',
    inputs: [4, 88, 87],
    leds: [15, 16, 17, 18, 19, 20],
    uart: [69, 70],
    buttonType: 'LVCMOS33',
    ledType: 'LVCMOS33',
  },
  tangnano9k: {
    package: 'QN88P',
    inputs: [52, 3, 4],
    leds: [10, 11, 13, 14, 15, 16],
    uart: [17, 18],
    buttonType: 'LVCMOS18',
    ledType: 'LVCMOS18',
  },
  tangnano4k: {
    package: 'QN48P',
    inputs: [45, 14, 15],
    leds: [10],
    uart: [],
    buttonType: 'LVCMOS18',
    ledType: 'LVCMOS33',
  },
  tangnano1k: {
    package: 'QN48',
    inputs: [47, 13, 44],
    leds: [9, 11, 10],
    uart: [],
    buttonType: 'LVCMOS33',
    ledType: 'LVCMOS33',
  },
};
for (const board of nanoBoardIds) {
  const profile = boards[board];
  const pins = expected[board];
  test(board + ' maps the actual package, I/O banks, reserved pins and pad descriptions', () => {
    const contacts = packagePinsFor(board);
    assert.equal(packageLabel(board), pins.package);
    assert.equal(contacts.length, Number(pins.package.match(/\d+/)?.[0]));
    const coordinates = new Set<string>();
    const banks = new Map<number, string>();
    for (const pin of contacts) {
      const pos = pinPosition(pin.number, board);
      coordinates.add([pos.x, pos.y].join(','));
      assert.equal(pin.reserved, !pin.io || Object.hasOwn(profile.reserved, pin.number));
      if (pin.bank !== undefined) {
        const standard = tangIoType(board, pin.number);
        assert.equal(banks.get(pin.bank) ?? standard, standard, 'bank ' + pin.bank);
        banks.set(pin.bank, standard);
      }
      for (const name of pin.functions)
        assert.doesNotMatch(explainFunction(name).text, /^Специальная функция вывода/, name);
    }
    assert.equal(coordinates.size, contacts.length);
    for (const number of pins.inputs) {
      assert.equal(pinCompatibility(signals[0], contacts[number - 1]), null);
      assert.ok(pinCompatibility(signals[3], contacts[number - 1]));
    }
    for (const [index, number] of pins.leds.entries()) {
      assert.equal(pinCompatibility(signals[3], contacts[number - 1]), null);
      assert.ok(pinCompatibility(signals[0], contacts[number - 1]));
      assert.ok(pinName(board, number).includes('LED' + index));
    }
  });
  test(
    board + ' suggests only existing parts and writes the correct clock, pulls and standards',
    () => {
      const bus = pins.leds.map((_, index): PlannerSignal => ({
        name: 'led[' + index + ']',
        direction: 'output',
      }));
      assert.deepEqual(
        ledBusPlan(bus, [], board).map((row) => row.pin),
        bus.length > 1 ? pins.leds : [],
      );
      assert.deepEqual(
        ledBusPlan([...bus, { name: 'led[9]', direction: 'output' }], [], board),
        [],
      );
      const uart = quickSuggestions(
        [
          { name: 'tx', direction: 'output' },
          { name: 'rx', direction: 'input' },
        ],
        [],
        board,
      );
      assert.deepEqual(
        uart.map((row) => row.pin),
        pins.uart,
      );
      const suggestions = quickSuggestions(signals, [], board);
      assert.deepEqual(
        suggestions.map((row) => row.pin),
        [...pins.inputs, pins.leds[0]],
      );
      const result = applySuggestions(project(board), signals, suggestions, 'board.cst');
      assert.ok(result.files[1].content.includes(profile.name));
      const directives = readCst(result);
      assert.deepEqual(
        directives.filter((d) => d.kind === 'CLOCK_LOC').map((d) => d.signal),
        ['clk'],
      );
      assert.equal(readPinProperties(directives, 'clk').IO_TYPE, 'LVCMOS33');
      for (const name of ['s1', 's2'])
        assert.deepEqual(readPinProperties(directives, name), {
          IO_TYPE: pins.buttonType,
          PULL_MODE: board === 'tangnano20k' ? 'DOWN' : 'UP',
        });
      assert.equal(readPinProperties(directives, 'led').IO_TYPE, pins.ledType);
      assert.deepEqual(plannerIssues(result, signals), []);
      assert.deepEqual(quickSuggestions(signals, directives, board), []);
    },
  );
  test(board + ' syncs and removes schematic constraints using the selected board', () => {
    const doc = starterCircuit();
    doc.nodes.push(newCircuitNode(doc, 'clock27', {}));
    const sync = syncBoardConstraints(project(board), null, doc);
    assert.deepEqual(sync.problems, []);
    assert.deepEqual(
      readCst(sync.project)
        .filter((d) => d.kind === 'IO_LOC')
        .map((d) => Number(d.value)),
      [pins.inputs[1], pins.leds[0], pins.inputs[0]],
    );
    assert.deepEqual(readCst(syncBoardConstraints(sync.project, doc, emptyCircuit()).project), []);
  });
}

test('9K keeps the second button on 4 and the oscillator on 52; UART is on 17 and 18', () => {
  assert.equal(pinName('tangnano9k', 4), '4 · S2');
  assert.equal(pinName('tangnano9k', 52), '52 · 27 МГц');
  assert.equal(pinName('tangnano9k', 17), '17 · TX');
  assert.equal(pinName('tangnano9k', 18), '18 · RX');
  assert.equal(pinName('tangnano20k', 4), '4 · 27 МГц');
  assert.equal(pinName('tangnano20k', 17), '17 · LED2');
  assert.ok(
    plannerIssues(
      project('tangnano9k', 'IO_LOC "led" 10; IO_PORT "led" IO_TYPE=LVCMOS33;'),
      signals,
    ).some((s) => s.includes('LVCMOS18')),
  );
});

test('4K moves a known port across banks, preserves custom settings and refuses unknown or invalid moves', () => {
  const original = project(
    'tangnano4k',
    'IO_LOC "led" 13; IO_PORT "led" IO_TYPE=LVCMOS18 DRIVE=4;',
  );
  const edit = { signal: 'led', file: 'board.cst', pin: 27, pull: 'NONE' as const };
  const moved = applyPinEdit(original, signals, edit);
  assert.deepEqual(readPinProperties(readCst(moved), 'led'), {
    IO_TYPE: 'LVCMOS25',
    DRIVE: '4',
    PULL_MODE: 'NONE',
  });
  const released = applyPinEdit(moved, signals, { ...edit, pin: null });
  const reassigned = applyPinEdit(released, signals, { ...edit, pin: 10 });
  assert.equal(readPinProperties(readCst(reassigned), 'led').IO_TYPE, 'LVCMOS33');
  assert.throws(() => applyCstPinEdit(original, edit), /IO_TYPE/);
  assert.throws(() => applyPinEdit(original, signals, { ...edit, pin: 52 }), /QFN48P/);
  assert.throws(() => applyPinEdit(original, signals, { ...edit, pin: 8 }), /питанием/);
  assert.throws(() => applyPinEdit(original, signals, { ...edit, pin: 45 }), /нужен вход/);
});

test('small boards cannot silently assign 20K-only LEDs or part of the six-bit LED bank', () => {
  for (const board of ['tangnano1k', 'tangnano4k'] as const) {
    const doc = emptyCircuit();
    doc.nodes.push(newCircuitNode(doc, 'led', { index: 5 }));
    doc.nodes.push(newCircuitNode(doc, 'ledbank', {}));
    const result = syncBoardConstraints(project(board), null, doc);
    assert.equal(result.problems.length, 2);
    assert.deepEqual(readCst(result.project), []);
  }
});
