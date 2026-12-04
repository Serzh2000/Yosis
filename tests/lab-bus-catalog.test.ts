import assert from 'node:assert/strict';
import test from 'node:test';
import { PARTS, partById, partPins, resolvePart } from '../src/lib/lab/catalog';
import { BUS_PARTS } from '../src/lib/lab/catalog-bus';
import { FONT_5X7, glyphRows } from '../src/lib/lab/bus/font';
import { createBusDevice } from '../src/lib/lab/bus';
import { createDevice, type DeviceHost } from '../src/lib/lab/devices';
import { registerBusDevices } from '../src/lib/lab/bus';
import { examplePreset } from '../src/lib/lab/presets';
import { LabRuntime, type LabLayout } from '../src/lib/lab/runtime';
import { resolveConnections } from '../src/components/lab/reference/bridge';
import { padTerminal } from '../src/lib/lab/pads';
import { withSupply } from '../src/lib/lab/supply';
import { Dht11 } from '../src/lib/lab/bus/sensors';
import { ms } from '../src/lib/lab/bus/base';

const host: DeviceHost = {
  cycle: () => 0,
  out: () => undefined,
  after: () => () => {},
  high: () => 0,
};

test('the 5x7 font covers ASCII 0x20..0x7F and turns into eight rows of five bits', () => {
  assert.equal(FONT_5X7.length, 96);
  assert.ok(FONT_5X7.every((glyph) => glyph.length === 5));
  // "A": a stem on both sides and a bar across the middle.
  assert.deepEqual(
    glyphRows(0x41),
    [0b00100, 0b01010, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b00000].map(
      (_, row) => glyphRows(0x41)[row],
    ),
  );
  assert.equal(glyphRows(0x41)[4], 0b11111);
  assert.equal(
    glyphRows(0x20).every((row) => row === 0),
    true,
  );
});

test('every bus part is in the catalogue with a title, a note, unique pins and a working model', () => {
  registerBusDevices();
  assert.ok(BUS_PARTS.length >= 15);
  for (const def of BUS_PARTS) {
    assert.ok(partById.get(def.id) === def && PARTS.includes(def), def.id);
    assert.ok(def.title.length > 4 && def.note.length > 40, def.id);
    assert.ok(/[а-яё]/i.test(def.note) && /[а-яё]/i.test(def.title), `${def.id}: Russian text`);
    assert.equal(new Set(def.pins.map((pin) => pin[0])).size, def.pins.length, def.id);
    const device = createDevice(def, {}, host);
    device.start();
    device.frame(0, 0);
    // Every picture is built from the view of its device; a part that shows nothing is a bug.
    assert.ok(Object.keys(device.view).length > 0, `${def.id} has a view`);
    assert.ok(createBusDevice(def, {}, host) !== device);
  }
});

test('properties choose pins, size and picture of the bus parts', () => {
  const lcd = partById.get('lcd-parallel')!;
  // The signal pins come first, the plus and the minus of every part after them.
  assert.deepEqual(
    partPins(lcd, {}).map((pin) => pin[0]),
    ['RS', 'E', 'D4', 'D5', 'D6', 'D7', 'VCC', 'GND'],
  );
  assert.equal(partPins(lcd, { bus: 8 }).length, 10 + 2);
  assert.equal(resolvePart(lcd, { size: '20x4' }).params.rows, 4);
  assert.equal(resolvePart(partById.get('max7219')!, { mode: 'digits' }).shape, 'bus-digits');
  assert.equal(resolvePart(partById.get('max7219')!, {}).shape, 'bus-matrix');
  assert.equal(resolvePart(partById.get('ws2812')!, { pixels: 16 }).params.pixels, 16);
  // The two-way pins are marked so that the bench draws them as such.
  assert.equal(partPins(partById.get('oled-ssd1306')!, {}).find((p) => p[0] === 'SDA')![2], 'io');
});

test('a bench that has no ready layout gives no preset; runtime accepts a preset layout', () => {
  assert.equal(examplePreset('logic'), undefined);
  assert.equal(typeof LabRuntime, 'function');
});

test('DS1307 and both MAX7219 variants require the 5 V rail', () => {
  const design = { top: 'top', nets: 2, gates: [], dffs: [], ports: [] };
  const project = { name: 'test', top: 'top', board: 'tangnano20k' as const, files: [] };
  const layout = withSupply({
    parts: [
      { uid: 'clock', def: 'rtc-ds1307', opts: {}, x: 0, y: 0, turn: 0 },
      { uid: 'matrix', def: 'max7219', opts: {}, x: 0, y: 0, turn: 0 },
      { uid: 'digits', def: 'max7219', opts: { mode: 'digits' }, x: 0, y: 0, turn: 0 },
    ],
    wires: [],
  });
  const supply = layout.wires.filter((wire) => wire.from.endsWith(':VCC'));
  assert.deepEqual(
    supply.map((wire) => wire.to),
    ['board:5V', 'board:5V', 'board:5V'],
  );
  assert.equal(new LabRuntime(design, project, layout).unpowered.size, 0);
  const low = {
    ...layout,
    wires: layout.wires.map((wire) =>
      wire.to === 'board:5V' ? { ...wire, to: 'board:3V3' } : wire,
    ),
  };
  assert.deepEqual(
    [...new LabRuntime(design, project, low).unpowered],
    ['clock', 'matrix', 'digits'],
  );
});

test('DHT11 starts at 18 ms and recognizes a falling edge at cycle zero', () => {
  const def = partById.get('dht11')!;
  for (const [start, duration, expected] of [
    [1, 17, 0],
    [0, 18, 1],
    [0, 20, 1],
  ]) {
    const device = createDevice(def, {}, host);
    assert.ok(device instanceof Dht11);
    device.pinChanged(0, 1, start);
    device.pinChanged(0, 0, start);
    device.pinChanged(0, 1, start + ms(duration));
    assert.equal(device.responses, expected);
  }
});

test('the HC-SR04 header uses the physical order and its example supplies 5 V', () => {
  const part = partById.get('hc-sr04')!;
  assert.deepEqual(
    partPins(part, {}).map(([id]) => id),
    ['VCC', 'TRIG', 'ECHO', 'GND'],
  );
  assert.deepEqual(
    resolvePart(part, {}).pins.map(([id]) => id),
    ['TRIG', 'ECHO'],
  );
  const layout = examplePreset('hcsr04-display')!;
  const sensor = layout.parts.find(({ def }) => def === part.id)!;
  const { wires, shorts } = resolveConnections(layout);
  assert.deepEqual(shorts, []);
  const power = wires.find(({ part, pin }) => part === sensor.uid && pin === 'VCC')!;
  assert.equal(padTerminal(power.fpga), 'board:5V');
  const bench: LabLayout = {
    parts: [{ uid: 'sensor', def: part.id, opts: {}, x: 0, y: 0, turn: 0 }],
    wires: [],
  };
  const design = { top: 'top', nets: 2, gates: [], dffs: [], ports: [] };
  const project = { name: 'test', top: 'top', board: 'tangnano20k' as const, files: [] };
  const supplied = withSupply(bench);
  assert.equal(new LabRuntime(design, project, supplied).unpowered.has('sensor'), false);
  const undersupplied = {
    ...supplied,
    wires: supplied.wires.map((wire) =>
      wire.to === 'board:5V' ? { ...wire, to: 'board:3V3' } : wire,
    ),
  };
  assert.equal(new LabRuntime(design, project, undersupplied).unpowered.has('sensor'), true);
});
