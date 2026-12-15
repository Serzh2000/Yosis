import assert from 'node:assert/strict';
import test from 'node:test';
import { pinLocation, pinNumber, type MegaBoardId } from '../shared/boards';
import type { LabDesign } from '../shared/lab';
import { LAB_LAYOUT_VERSION, validateProjectBackup } from '../shared/project-backup';
import type { Project } from '../shared/types';
import { liveOf } from '../src/components/lab/reference/live';
import { boardSimulationSetup, deriveWiring } from '../src/lib/board-wiring';
import { defaultBench, padHole } from '../src/lib/lab/bench';
import { ButtonHolds } from '../src/lib/lab/button-holds';
import { migrateLayout } from '../src/lib/lab/migrate';
import { BOARD_BUTTONS, BOARD_UART, LabRuntime } from '../src/lib/lab/runtime';
import { withSupply } from '../src/lib/lab/supply';
import { wireFpga } from '../src/lib/lab/wire-info';

function project(board: MegaBoardId, pins: Record<string, string>): Project {
  const content = Object.entries(pins)
    .map(([signal, pin]) => `IO_LOC "${signal}" ${pin};`)
    .join('\n');
  return { name: 'mega', top: 'top', board, files: [{ name: 'board.cst', content }] };
}

function port(name: string, direction: 'input' | 'output', ...bits: number[]) {
  return { name, direction, bits, offset: 0, upto: false };
}

// Keep the independent carrier pin lists in logical order. Console and Mega
// Dock share a chip but only the selected PMOD should light up.
for (const [board, clock, lights, keys, tx, rx, jumper] of [
  [
    'tangmega138k',
    'V22',
    ['P19', 'R19', 'T21', 'U21', 'P16', 'R17', 'R18', 'T18'],
    ['AA13', 'AB13', 'Y12'],
    'U15',
    'V14',
    'AB22',
  ],
  [
    'tangmega138kpro',
    'P16',
    ['J14', 'R26', 'L20', 'M25', 'N21', 'N23'],
    ['K16', 'F15', 'G15'],
    'P15',
    'N16',
    'AC26',
  ],
  [
    'tangconsole138k',
    'V22',
    ['W19', 'F19', 'E22', 'W20', 'F20'],
    ['AB13', 'Y12'],
    'U15',
    'V14',
    'AA21',
  ],
] as const) {
  test(`${board} lights every channel independently, reads active-low controls and clocks UART`, () => {
    const keyNets = keys.map((_, i) => i + 4);
    const levels = lights.map((_, i) => i % 2);
    const design: LabDesign = {
      top: 'top',
      nets: 4 + keyNets.length,
      gates: [],
      dffs: [],
      ports: [
        port('osc', 'input', 2),
        port('rx', 'input', 3),
        port('tx', 'output', 3),
        port('keys', 'input', ...keyNets),
        port('lights', 'output', ...levels),
      ],
    };
    const configured = project(board, {
      osc: clock,
      tx,
      rx,
      ...Object.fromEntries(lights.map((pin, i) => [`lights[${i}]`, pin])),
      ...Object.fromEntries(keys.map((pin, i) => [`keys[${i}]`, pin.toLowerCase()])),
    });
    const bench = defaultBench(board);
    assert.equal(bench.dock, undefined);
    const runtime = new LabRuntime(design, configured, bench);
    assert.equal(runtime.clockHz, 50_000_000);
    assert.ok(runtime.hasClock);
    assert.deepEqual(
      liveOf(runtime, bench).boardLeds,
      board === 'tangmega138kpro' ? levels.map((level) => 1 - level) : levels,
    );
    const holds = new ButtonHolds(runtime);
    for (const [i, net] of keyNets.entries()) {
      assert.equal(runtime.sim.values[net], 1);
      assert.ok(holds.press(BOARD_BUTTONS, i, true));
      runtime.advance(0, 0);
      assert.equal(runtime.sim.values[net], 0);
      assert.deepEqual(
        liveOf(runtime, bench).boardKeys,
        keys.map((_, idx) => i === idx),
      );
      holds.releaseAll();
      runtime.advance(0, 0);
      assert.equal(runtime.sim.values[net], 1);
    }
    const serial = runtime.devices.get(BOARD_UART);
    assert.ok(serial);
    serial.act('send', 'X');
    runtime.advance(3_000, Infinity);
    assert.equal(serial.view.text, '');
    runtime.advance(47_000, Infinity);
    assert.equal(serial.view.text, 'X');
    assert.equal(liveOf(runtime, bench).frame.time, 1);
    assert.equal(runtime.wiringConflict, false);
    const ports = design.ports.map(({ name, direction, bits }) => ({
      name,
      direction,
      width: bits.length,
    }));
    const wiring = deriveWiring(configured, ports);
    assert.deepEqual(
      wiring.leds.map((led) => pinLocation(board, led.pin)),
      lights,
    );
    assert.deepEqual(
      wiring.leds.map((led) => led.ref?.bit),
      lights.map((_, i) => i),
    );
    assert.equal(
      boardSimulationSetup(ports, wiring).config.inputs.keys,
      String(2 ** keys.length - 1),
    );
  });

  test(`${board} preserves a double-letter GPIO through a bench backup and external LED connection`, () => {
    const base = defaultBench(board);
    const wire = { id: 'output', from: 'lamp:A', to: `board:${jumper}` };
    const bench = withSupply({
      ...base,
      version: LAB_LAYOUT_VERSION,
      parts: [...base.parts, { uid: 'lamp', def: 'led', x: 1200, y: 500, turn: 0, opts: {} }],
      wires: [wire],
    });
    const configured = project(board, { y: jumper });
    configured.files.unshift({
      name: 'top.v',
      content: "module top(output wire y); assign y=1'b1; endmodule",
    });
    const backup = validateProjectBackup(
      JSON.parse(JSON.stringify({ ...configured, labBench: bench })),
    );
    const restored = migrateLayout(backup.labBench, board);
    assert.deepEqual(restored, bench);
    assert.ok(restored);
    assert.equal(
      migrateLayout(restored, board === 'tangconsole138k' ? 'tangmega138k' : 'tangconsole138k'),
      null,
    );
    assert.equal(padHole({ on: 'bb1', column: 3 }, jumper, board), undefined);
    const design: LabDesign = {
      top: 'top',
      nets: 2,
      ports: [port('y', 'output', 1)],
      gates: [],
      dffs: [],
    };
    const runtime = new LabRuntime(design, configured, restored);
    assert.equal(runtime.wireState(wire.id), 'ok');
    assert.equal(wireFpga(runtime.connections, wire), pinNumber(board, jumper));
    const live = liveOf(runtime, restored);
    assert.equal(live.frame.pins[0]?.id, jumper);
    assert.deepEqual(live.solution.leds.lamp, [1]);
    assert.equal(live.solution.values.get('lamp:A')?.voltage, 3.3);
  });
}
