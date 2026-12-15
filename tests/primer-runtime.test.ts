import assert from 'node:assert/strict';
import test from 'node:test';
import { pinLocation, pinNumber, type PrimerBoardId } from '../shared/boards';
import type { LabDesign } from '../shared/lab';
import type { Project } from '../shared/types';
import { liveOf } from '../src/components/lab/reference/live';
import { boardSimulationSetup, deriveWiring, manualLeds } from '../src/lib/board-wiring';
import { ButtonHolds } from '../src/lib/lab/button-holds';
import { BusBench } from '../src/lib/lab/bus/bench';
import { Hd44780 } from '../src/lib/lab/bus/hd44780';
import { partById } from '../src/lib/lab/catalog';
import { createDevice, type DeviceHost } from '../src/lib/lab/devices';
import { BOARD_BUTTONS, BOARD_LEDS, BOARD_UART, LabRuntime } from '../src/lib/lab/runtime';
import { withSupply } from '../src/lib/lab/supply';
import { linkStatus } from '../src/lib/lab/wiring';

function project(board: PrimerBoardId, pins: Record<string, string>): Project {
  const content = Object.entries(pins)
    .map(([signal, pin]) => `IO_LOC "${signal}" ${pin};`)
    .join('\n');
  return { name: 'lab', top: 'top', board, files: [{ name: 'board.cst', content }] };
}

function port(name: string, direction: 'input' | 'output', ...bits: number[]) {
  return { name, direction, bits, offset: 0, upto: false };
}

// Independent fixtures exercise both shared FPGA packages and their different carrier boards.
for (const [board, clock, mhz, leds, activeLow, buttons, idle, uart] of [
  [
    'tangprimer20k',
    'H11',
    27,
    ['C13', 'A13', 'N16', 'N14', 'L14', 'L16'],
    true,
    ['T10', 'T3', 'T2', 'D7', 'C7'],
    1,
    ['M11', 'T13'],
  ],
  ['tangprimer20klite', 'H11', 27, ['N16', 'N14'], false, ['T10', 'T2'], 1, null],
  ['tangprimer25k', 'E2', 50, ['E8'], false, ['H11', 'H10'], 0, ['C3', 'B3']],
] as const) {
  test(`${board} maps the oscillator, LEDs, buttons and USB terminal to package balls`, () => {
    const keys = buttons.map((_, i) => 4 + i);
    const design: LabDesign = {
      top: 'top',
      nets: 4 + keys.length,
      gates: [],
      dffs: [],
      ports: [
        port('osc', 'input', 2),
        port('rx', 'input', 3),
        port('tx', 'output', 3),
        port('keys', 'input', ...keys),
        port('led', 'output', ...leds.map((_, i) => 1 - (i % 2))),
      ],
    };
    const configured = project(board, {
      osc: clock,
      ...Object.fromEntries(buttons.map((pin, i) => [`keys[${i}]`, pin])),
      ...Object.fromEntries(leds.map((pin, i) => [`led[${i}]`, pin])),
      ...(uart && { tx: uart[0], rx: uart[1] }),
    });
    const layout = { board, parts: [], wires: [] };
    const runtime = new LabRuntime(design, configured, layout);
    assert.equal(runtime.hasClock, true);
    assert.equal(runtime.clockHz, mhz * 1e6);
    assert.deepEqual(
      runtime.devices.get(BOARD_LEDS)?.view.b,
      leds.map((_, i) => (activeLow ? i % 2 : 1 - (i % 2))),
    );

    const holds = new ButtonHolds(runtime);
    assert.equal(holds.press(BOARD_BUTTONS, keys.length, true), false);
    keys.forEach((net, index) => {
      assert.equal(runtime.sim.values[net], idle);
      assert.ok(holds.press(BOARD_BUTTONS, index, true));
      runtime.advance(0, 0);
      assert.deepEqual(
        liveOf(runtime, layout).boardKeys,
        keys.map((_, i) => i === index),
      );
      assert.equal(runtime.sim.values[net], 1 - idle);
      holds.releaseAll();
      runtime.advance(0, 0);
      assert.equal(runtime.sim.values[net], idle);
    });

    const serial = runtime.devices.get(BOARD_UART);
    assert.equal(!!serial, !!uart);
    serial?.act('send', 'K');
    runtime.advance(3000, Infinity);
    if (serial) assert.equal(serial.view.text, mhz === 50 ? '' : 'K');
    runtime.advance(mhz * 1000 - 3000, Infinity);
    if (serial) assert.equal(serial.view.text, 'K');
    assert.equal(liveOf(runtime, layout).frame.time, 1);
    assert.equal(runtime.wiringConflict, false);

    const ports = design.ports.map(({ name, direction, bits }) => ({
      name,
      direction,
      width: bits.length,
    }));
    const wiring = deriveWiring(configured, ports);
    assert.equal(wiring.clock, 'osc');
    assert.deepEqual(
      wiring.leds.map((led) => pinLocation(board, led.pin)),
      leds,
    );
    assert.deepEqual(manualLeds(ports, 'led', 0, activeLow, board), wiring.leds);
    assert.equal(
      boardSimulationSetup(ports, wiring).config.inputs.keys,
      String(idle * ((1 << keys.length) - 1)),
    );
  });
}

test('the fifth button on Primer 20K Dock can supply a synchronous reset', () => {
  const ports = [
    { name: 'clk', direction: 'input', width: 1 },
    { name: 'rst_n', direction: 'input', width: 1 },
  ] as const;
  const wiring = deriveWiring(project('tangprimer20k', { clk: 'H11', rst_n: 'C7' }), [...ports]);
  const setup = boardSimulationSetup([...ports], wiring);
  assert.equal(setup.resetOnButton, 'rst_n');
  assert.deepEqual(setup.seedStimuli, [{ cycle: 2, inputs: { rst_n: '1' } }]);
});

for (const [board, location, volts] of [
  ['tangprimer20k', 'N8', 3.3],
  ['tangprimer20klite', 'T5', 1.5],
  ['tangprimer25k', 'K1', 3.3],
] as const) {
  test(`${board} uses ${location} on the bench, in live GPIO and in diagnostics`, () => {
    const layout = withSupply({
      board,
      parts: [{ uid: 'lamp', def: 'led', x: 400, y: 100, turn: 0, opts: {} }],
      wires: [{ id: 'output', from: 'lamp:A', to: `board:${location}` }],
    });
    const design: LabDesign = {
      top: 'top',
      nets: 2,
      ports: [port('y', 'output', 1)],
      gates: [],
      dffs: [],
    };
    const runtime = new LabRuntime(design, project(board, { y: location }), layout);
    assert.equal(runtime.wireState('output'), 'ok');
    assert.deepEqual(runtime.devices.get('lamp')?.view.b, [1]);
    const live = liveOf(runtime, layout);
    assert.deepEqual(
      live.frame.pins.map((pin) => pin.id),
      [location],
    );
    assert.equal(live.solution.values.get('lamp:A')?.voltage, volts);
    const invalid = linkStatus('out', pinNumber(board, location), runtime.targets, board);
    assert.ok(invalid.reason?.includes(location));
  });
}

test('Primer 25K measures a 50 Hz servo PWM signal and rejects analog wires to FPGA pins', () => {
  const layout = withSupply({
    board: 'tangprimer25k',
    parts: [
      { uid: 'motor', def: 'servo', x: 400, y: 100, turn: 0, opts: {} },
      { uid: 'light', def: 'sensor-light', x: 550, y: 100, turn: 0, opts: {} },
    ],
    wires: [
      { id: 'pwm', from: 'motor:PWM', to: 'board:K1' },
      { id: 'invalid', from: 'light:AO', to: 'board:K2' },
    ],
  });
  const design: LabDesign = {
    top: 'top',
    nets: 3,
    gates: [],
    dffs: [],
    ports: [port('source', 'input', 2), port('pwm', 'output', 2)],
  };
  const runtime = new LabRuntime(design, project('tangprimer25k', { pwm: 'K1' }), layout);
  assert.equal(runtime.wireState('invalid'), 'analog');
  assert.equal(runtime.wireState('pwm'), 'ok');
  runtime.sim.setInputAt(1, 2, 1);
  runtime.sim.setInputAt(75_001, 2, 0);
  runtime.sim.setInputAt(1_000_001, 2, 1);
  runtime.advance(1_000_002, Infinity);
  const servo = runtime.devices.get('motor')!;
  assert.equal(servo.view.frequency, 50);
  assert.equal(servo.view.pulseMs, 1.5);
  assert.equal(servo.view.angle, 90);
});

test('the 50 MHz bench times a pulse source, analyzer, RTC and LCD in physical units', () => {
  let next = 0;
  const host: DeviceHost = {
    clockHz: 50_000_000,
    cycle: () => 0,
    high: () => 0,
    out() {},
    after(cycle) {
      next = cycle;
      return () => {};
    },
  };
  createDevice(partById.get('pulse')!, { hz: 2 }, host).start();
  assert.equal(next, 12_500_000);
  const analyzer = createDevice(partById.get('analyzer')!, { window: 27_000_000 }, host);
  analyzer.frame(0, 0);
  assert.equal(analyzer.view.window, 50_000_000);
  const rtc = createDevice(partById.get('rtc-ds1307')!, { start: Date.UTC(2000, 0, 1) }, host);
  rtc.start();
  rtc.frame(49_999_999, 49_999_999);
  assert.equal(rtc.view.time, '00:00:00');
  rtc.frame(50_000_000, 1);
  assert.equal(rtc.view.time, '00:00:01');
  const lcd = new Hd44780(16, 2, host.clockHz);
  lcd.byte(0, 1, 0);
  assert.equal(lcd.status(75_999), 0x80);
  assert.equal(lcd.status(76_000), 0);
});

test('Primer 25K bus devices use 50 MHz thresholds and package locations', () => {
  const design: LabDesign = {
    top: 'top',
    nets: 4,
    ports: [port('trig', 'output', 2), port('echo', 'input', 3)],
    gates: [],
    dffs: [],
  };
  const bench = new BusBench(design, project('tangprimer25k', { trig: 'K1', echo: 'K2' }), [
    { def: partById.get('hc-sr04')!, wires: { TRIG: 'K1', ECHO: 'K2' }, opts: { distance: 2 } },
    { def: partById.get('ws2812')!, wires: {} },
  ]);
  const [sonar, strip] = bench.devices;
  assert.ok(sonar.probes[0]);
  sonar.pinChanged(0, 1, 0);
  sonar.pinChanged(0, 0, 499);
  sonar.pinChanged(0, 1, 500);
  sonar.pinChanged(0, 0, 1000);
  // advance(n) processes the half-open interval [0, n).
  bench.advance(11_000);
  assert.equal(bench.sim.values[3], 0);
  bench.advance(1);
  assert.equal(bench.sim.values[3], 1);
  bench.advance(5800);
  assert.equal(bench.sim.values[3], 0);

  for (let i = 0; i < 24; i++) {
    strip.pinChanged(0, 1, 64 * i);
    strip.pinChanged(0, 0, 64 * i + (i === 0 ? 40 : 20));
  }
  strip.pinChanged(0, 1, 64 * 23 + 20 + 2501);
  strip.frame(5000, 5000);
  assert.deepEqual(Array.from((strip.view.colors as Uint8Array).slice(0, 3)), [0, 128, 0]);
});
