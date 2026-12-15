import assert from 'node:assert/strict';
import test from 'node:test';
import type { TangBoardId } from '../shared/boards';
import type { LabDesign } from '../shared/lab';
import type { Project } from '../shared/types';
import { boardSimulationSetup, deriveWiring, manualLeds } from '../src/lib/board-wiring';
import { ButtonHolds } from '../src/lib/lab/button-holds';
import {
  BOARD_BUTTONS,
  BOARD_LEDS,
  BOARD_UART,
  initialLabLayout,
  LabRuntime,
} from '../src/lib/lab/runtime';
import { withSupply } from '../src/lib/lab/supply';
import { linkStatus } from '../src/lib/lab/wiring';
import type { BoardPort } from '../src/lib/virtual-board';

function project(board: TangBoardId, pins: Record<string, number>): Project {
  const content = Object.entries(pins)
    .map(([signal, pin]) => `IO_LOC "${signal}" ${pin};`)
    .join('\n');
  return { name: 'lab', top: 'top', board, files: [{ name: 'board.cst', content }] };
}

// Keep the expected pin numbers independent from the board profiles used by LabRuntime.
for (const [board, clock, leds, s1, s2, released, uart] of [
  ['tangnano', 35, [18, 16, 17], 14, 15, 1, null],
  ['tangnano9k', 52, [10, 11, 13, 14, 15, 16], 3, 4, 1, [17, 18]],
  ['tangnano4k', 45, [10], 14, 15, 1, null],
  ['tangnano1k', 47, [9, 11, 10], 13, 44, 1, null],
  ['tangnano20k', 4, [15, 16, 17, 18, 19, 20], 88, 87, 0, [69, 70]],
] as const) {
  test(`${board} uses the physical clock, LED order, button polarity and UART pins`, () => {
    const design: LabDesign = {
      top: 'top',
      nets: 6,
      ports: [
        { name: 'osc', direction: 'input', bits: [2], offset: 0, upto: false },
        { name: 'keys', direction: 'input', bits: [3, 4], offset: 0, upto: false },
        {
          name: 'led',
          direction: 'output',
          bits: leds.map((_, i) => i % 2),
          offset: 0,
          upto: false,
        },
        { name: 'tx', direction: 'output', bits: [5], offset: 0, upto: false },
        { name: 'rx', direction: 'input', bits: [5], offset: 0, upto: false },
      ],
      gates: [],
      dffs: [],
    };
    const pins = {
      osc: clock,
      'keys[0]': s1,
      'keys[1]': s2,
      ...Object.fromEntries(leds.map((pin, i) => [`led[${i}]`, pin])),
      tx: uart?.[0] ?? 69,
      rx: uart?.[1] ?? 70,
    };
    const configured = project(board, pins);
    const runtime = new LabRuntime(design, configured, { parts: [], wires: [] });
    assert.equal(runtime.board, board);
    assert.equal(runtime.hasClock, true);
    assert.equal(runtime.clockHz, board === 'tangnano' ? 24_000_000 : 27_000_000);
    assert.deepEqual(
      runtime.devices.get(BOARD_LEDS)?.view.b,
      leds.map((_, i) => 1 - (i % 2)),
    );

    const holds = new ButtonHolds(runtime);
    function checkButtons(first: boolean, second: boolean) {
      runtime.advance(0, 0);
      assert.deepEqual(runtime.devices.get(BOARD_BUTTONS)?.view.on, [first, second]);
      assert.equal(runtime.sim.values[3], first ? 1 - released : released);
      assert.equal(runtime.sim.values[4], second ? 1 - released : released);
    }
    checkButtons(false, false);
    holds.press(BOARD_BUTTONS, 0, true);
    checkButtons(true, false);
    holds.toggleLatch(BOARD_BUTTONS, 1);
    holds.press(BOARD_BUTTONS, 0, false);
    checkButtons(false, true);
    holds.releaseAll();
    checkButtons(false, false);

    const serial = runtime.devices.get(BOARD_UART);
    assert.equal(!!serial, uart !== null);
    if (serial) {
      assert.equal(runtime.sim.values[5], 1);
      serial.act('send', 'K');
      assert.equal(runtime.advance(3000, Infinity), 3000);
      assert.equal(serial.view.text, 'K');
    }
    assert.equal(runtime.wiringConflict, false);

    const ports = design.ports.map(({ name, direction, bits }) => ({
      name,
      direction,
      width: bits.length,
    }));
    const wiring = deriveWiring(configured, ports);
    assert.equal(wiring.clock, 'osc');
    assert.deepEqual(
      wiring.leds.map((led) => led.pin),
      leds,
    );
    assert.deepEqual(
      wiring.leds.map((led) => led.ref?.bit),
      leds.map((_, i) => i),
    );
    assert.deepEqual(manualLeds(ports, 'led', 0, true, board), wiring.leds);
    assert.equal(boardSimulationSetup(ports, wiring).config.inputs.keys, released ? '3' : '0');
  });
}

test('9K S2 on pin 4 is not the 20K clock, and an LED wired to an input stays dark', () => {
  const design: LabDesign = {
    top: 'top',
    nets: 4,
    ports: [
      { name: 's2', direction: 'input', bits: [2], offset: 0, upto: false },
      { name: 'wrong', direction: 'input', bits: [3], offset: 0, upto: false },
    ],
    gates: [],
    dffs: [],
  };
  const runtime = new LabRuntime(design, project('tangnano9k', { s2: 4, wrong: 10 }), {
    parts: [],
    wires: [],
  });
  assert.equal(runtime.hasClock, false);
  assert.equal(runtime.wireState(`${BOARD_LEDS}:LED0`), 'direction');
  assert.deepEqual(runtime.devices.get(BOARD_LEDS)?.view.b, [0, 0, 0, 0, 0, 0]);
});

test('an active-low reset wired to 9K S1 is released to 1 after two clock periods', () => {
  const ports: BoardPort[] = [
    { name: 'clk', width: 1, direction: 'input' },
    { name: 'rst_n', width: 1, direction: 'input' },
  ];
  const wiring = deriveWiring(project('tangnano9k', { clk: 52, rst_n: 3 }), ports);
  const setup = boardSimulationSetup(ports, wiring);
  assert.equal(setup.resetOnButton, 'rst_n');
  assert.equal(setup.config.inputs.rst_n, '0');
  assert.deepEqual(setup.seedStimuli, [{ cycle: 2, inputs: { rst_n: '1' } }]);
});

test('9K GPIO, supply and link diagnostics use the correct headers, independent of the 20K bench', () => {
  const configured = project('tangnano9k', { s1: 3, copy: 38 });
  configured.origin = { exampleId: 'oled-hello', sourceHash: '', copyHash: '' };
  const fresh = initialLabLayout(configured);
  assert.equal(fresh.board, 'tangnano9k');
  assert.deepEqual(
    fresh.parts.map((part) => part.def),
    ['breadboard'],
  );
  const design: LabDesign = {
    top: 'top',
    nets: 3,
    ports: [
      { name: 's1', direction: 'input', bits: [2], offset: 0, upto: false },
      { name: 'copy', direction: 'output', bits: [2], offset: 0, upto: false },
    ],
    gates: [],
    dffs: [],
  };
  const layout = withSupply({
    board: 'tangnano9k',
    parts: [{ uid: 'lamp', def: 'led', x: 400, y: 100, turn: 0, opts: {} }],
    wires: [{ id: 'output', from: 'lamp:A', to: 'board:38' }],
  });
  const runtime = new LabRuntime(design, configured, layout);
  assert.equal(linkStatus('in', 38, runtime.targets, runtime.board).ok, true);
  assert.equal(linkStatus('out', 38, runtime.targets, runtime.board).ok, false);
  assert.equal(linkStatus('in', 38, runtime.targets, 'tangnano20k').ok, false);
  assert.equal(runtime.wireState('output'), 'ok');
  assert.equal(runtime.unpowered.size, 0);
  const lamp = runtime.devices.get('lamp')!;
  assert.deepEqual(lamp.view.b, [1]);
  new ButtonHolds(runtime).press(BOARD_BUTTONS, 0, true);
  runtime.advance(0, 0);
  assert.deepEqual(lamp.view.b, [0]);
});
