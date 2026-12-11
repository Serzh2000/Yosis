import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { disposeBoardMarks, Stage } from '../src/components/lab/reference/src/mcu/scene/stage';
import { box, setPick } from '../src/components/lab/reference/src/mcu/scene/materials';
import { circuitPart, resolveConnections, toProject } from '../src/components/lab/reference/bridge';
import { liveOf } from '../src/components/lab/reference/live';
import {
  PITCH,
  boardLayout,
  benchLayout,
  dockedHoles,
  dockShift,
  partLayout,
  terminalSpots,
  turnOffset,
} from '../src/components/lab/reference/src/mcu/scene/layout';
import { canMount, moduleProfiles } from '../src/components/lab/reference/shared/physical';
import type { SimulationFrame } from '../src/components/lab/reference/shared/mcu';
import { leadHoles, mountLinks } from '../src/components/lab/reference/shared/mount';
import { partCatalog } from '../src/components/lab/reference/shared/catalog';
import { buildBoard, buildPart } from '../src/components/lab/reference/src/mcu/scene/models';
import { segmentScreen } from '../src/components/lab/reference/src/mcu/scene/textures';
import { addPart } from '../src/lib/lab/layout-ops';
import { analogSensors } from '../src/lib/lab/analog-sensors';
import { migrateLayout } from '../src/lib/lab/migrate';
import { boardRect, meets, overlaps, rectOf } from '../src/lib/lab/footprints';
import { BOARD_CLOCK_HZ } from '../src/lib/lab/devices';
import { ButtonHolds } from '../src/lib/lab/button-holds';
import { withSupply } from '../src/lib/lab/supply';
import { HEADER, padTerminal } from '../src/lib/lab/pads';
import { BOARD_BUTTONS, LabRuntime, type LabLayout, type LabPart } from '../src/lib/lab/runtime';

const part = (def: string, opts: LabPart['opts'] = {}, uid = def): LabPart => ({
  def,
  opts,
  uid,
  x: 700,
  y: 400,
  turn: 0,
});

test('a wheel step zooms the lab by the same amount when reported in pixels, lines or pages', () => {
  const stage = Object.create(Stage.prototype) as Stage;
  Object.assign(stage, {
    pointer: () => ({ x: 280, y: 120 }),
    groundAt: () => new THREE.Vector3(),
    hit: () => null,
    knobAt: () => null,
    width: 400,
    height: 300,
    azimuth: 0,
    disposed: true,
  });

  const zoom = (deltaMode: number, ...deltas: number[]) => {
    stage['zoomGoal'] = 4;
    stage['targetGoal'] = new THREE.Vector3();
    for (const deltaY of deltas) {
      let prevented = false;
      stage['onWheel']({
        deltaMode,
        deltaY,
        preventDefault() {
          prevented = true;
        },
      } as WheelEvent);
      assert.equal(prevented, true);
    }
    return { scale: stage['zoomGoal'] / 4, target: stage['targetGoal'].toArray() };
  };

  const pixel = zoom(0, -120);
  assert.ok(pixel.scale > 1.2 && pixel.scale < 1.3);
  assert.ok(pixel.target[0] > 0);
  assert.deepEqual(zoom(1, -3), pixel);
  assert.deepEqual(zoom(2, -1), pixel);

  const partial = zoom(0, -0.5);
  assert.ok(partial.scale > 1 && partial.scale < 1.01);
  const reversed = zoom(1, -3, 3);
  assert.ok(Math.abs(reversed.scale - 1) < 1e-9);
  assert.ok(reversed.target.every((coordinate) => Math.abs(coordinate) < 1e-9));
  assert.deepEqual(zoom(0, 0), { scale: 1, target: [0, 0, 0] });
});

test('mounted seg1 uses a two-row pin map for both the model and the electrical links', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const display = { ...part('seg1'), mount: { on: 'bb', hole: 'f8' } };
  const parts = [board, display].map(circuitPart);
  const holes = ['f8', 'f9', 'e8', 'e6', 'e5', 'f6', 'f5', 'e9', 'f7', 'e7'];
  assert.deepEqual(leadHoles(parts[1], 'f8', parts[0].value), holes);
  assert.equal(leadHoles(parts[1], 'g8', parts[0].value), null);
  assert.deepEqual(
    mountLinks({ parts }),
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'COM', 'COM'].map((pin, i) => [
      'seg1:' + pin,
      'bb:' + holes[i],
    ]),
  );
  const project = toProject({ parts: [board, display], wires: [] });
  const spots = terminalSpots(project);
  for (const [i, contact] of benchLayout(project).get(display.uid)!.contacts!.entries()) {
    const hole = spots.get('bb:' + holes[i]);
    assert.deepEqual([contact.x, contact.z], [hole?.x, hole?.z]);
  }
  for (const [common, rail] of [
    ['cathode', 'GND'],
    ['anode', '3V3'],
  ]) {
    const layout = {
      parts: [board, { ...display, opts: { common } }],
      wires: [
        { id: 'common', from: 'bb:a7', to: 'board:' + rail },
        { id: 'segment', from: 'bb:j8', to: 'board:75' },
      ],
    };
    const connections = resolveConnections(layout);
    assert.deepEqual(connections.shorts, []);
    assert.deepEqual(connections.netWires.get('seg1:COM'), ['common']);
    assert.equal(connections.wires.find((wire) => wire.pin === 'a')?.fpga, 75);
    const runtime = (layout: LabLayout) =>
      new LabRuntime(
        { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
        { name: 'Digit', top: 'top', board: 'tangnano20k', files: [] },
        layout,
      );
    assert.equal(runtime(layout).unpowered.has(display.uid), false);
    assert.equal(
      runtime({ ...layout, wires: layout.wires.slice(1) }).unpowered.has(display.uid),
      true,
    );
  }
});

test('two-row breakouts with incompatible row spacing stay loose and wire from two rows', () => {
  for (const def of ['sr165', 'adc-mcp3008', 'pcf8574']) {
    const model = circuitPart(part(def));
    const layout = partLayout(model);
    assert.equal(new Set(layout.pins.map((pin) => pin.z)).size, 2, def);
    for (const turn of [0, 1, 2, 3] as const)
      assert.equal(leadHoles({ ...model, turn }, 'e8', 1), null, def);
  }
});

test('switch supply contacts are distinct when picked or carried and keep their hole assignments', () => {
  const board = circuitPart(part('breadboard', { columns: 63 }, 'bb'));
  for (const item of [
    part('button', { latching: true }),
    part('sw-toggle'),
    part('sw-slide'),
    part('sw-rocker'),
  ]) {
    const model = circuitPart(item);
    for (const bare of [false, true]) {
      const layout = partLayout(model, undefined, bare);
      assert.equal(new Set(layout.pins.map(({ x, z }) => x + ':' + z)).size, 3, item.def);
    }
    assert.deepEqual(leadHoles(model, 'e12', board.value), ['e12', 'e13', 'e14']);
  }
});

test('a mounted DIP keeps the two rows and pin identities of its loose model', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const dip = part('dip', { count: 4 });
  const free = partLayout(circuitPart(dip));
  const mount = { on: 'bb', hole: 'e12' };
  const mounted = { ...dip, mount };
  const layout: LabLayout = { parts: [board, mounted], wires: [] };
  const project = toProject(layout);
  const holes = ['e12', 'e13', 'e14', 'e15', 'f12', 'f15'];
  assert.deepEqual(leadHoles(project.parts[1], mount.hole, project.parts[0].value), holes);
  const plugged = benchLayout(project).get(dip.uid)!;
  const links = new Map(mountLinks(project));
  for (const [i, pin] of plugged.pins.entries()) {
    assert.equal(links.get(pin.terminal), 'bb:' + holes[i]);
    assert.ok(Math.abs(pin.x - plugged.center.x - (free.pins[i].x - free.center.x)) < 1e-8);
    assert.ok(Math.abs(pin.z - plugged.center.z - (free.pins[i].z - free.center.z)) < 1e-8);
  }

  const old: LabLayout = {
    ...layout,
    version: 2,
    wires: [{ id: 'clock', from: 'bb:a15', to: 'board:75' }],
  };
  const migrated = migrateLayout(old)!;
  assert.equal(migrated.parts[1].mount, undefined);
  assert.deepEqual(migrated.wires[0], old.wires[0]);
  assert.equal(resolveConnections(migrated).wires.find(({ id }) => id === 'dip:4')?.fpga, 75);
  assert.deepEqual(migrateLayout(migrated), migrated);
});

test('a six-digit counter paints 000001 after the first rising clock edge', (context) => {
  const item = part('counter', { digits: 6 });
  const layout: LabLayout = {
    parts: [item],
    wires: [
      { id: 'power', from: 'counter:VCC', to: 'board:3V3' },
      { id: 'ground', from: 'counter:GND', to: 'board:GND' },
    ],
  };
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'Counter', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  const counter = runtime.devices.get(item.uid)!;
  counter.pinChanged(0, 1, 0);
  counter.frame(0, 0);
  const state = liveOf(runtime, layout).frame.devices![item.uid];
  assert.equal(state.matrix?.length, 6);
  assert.notEqual(state.matrix?.[0], state.matrix?.[5]);
  const model = circuitPart(item);
  assert.notEqual(model.kind, circuitPart(part('counter', { digits: 4 })).kind);
  const segments: number[] = [];
  const paint = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect(x: number) {
        if (x >= 340) segments.push(paint.globalAlpha);
      },
      globalAlpha: 1,
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => paint }) },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const visual = buildPart(partLayout(model));
  try {
    segments.length = 0;
    visual.update({ state, leds: [], powered: true, time: 0 });
    assert.equal(segments.length, 7);
    assert.equal(segments.filter((alpha) => alpha === 1).length, 2);
  } finally {
    visual.dispose();
  }
});

test('the byte display orders three decimal digits from left to right', () => {
  const item = part('byte-display');
  const layout = withSupply({ parts: [item], wires: [] });
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'Byte display', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  const device = runtime.devices.get(item.uid)!;
  assert.equal(partCatalog[circuitPart(item).kind].segmentDigits, 3);
  for (const [value, masks] of [
    [123, [0x06, 0x5b, 0x4f]],
    [7, [0, 0, 0x07]],
  ] as const) {
    device.view = { value };
    assert.deepEqual(liveOf(runtime, layout).frame.devices?.[item.uid].matrix, masks);
  }
});

test('placement checks the protruding counter case and the rotated UART phone', () => {
  const remoteBoard = { x0: 500, x1: 520, z0: 500, z1: 520 };
  const first = partLayout(circuitPart(part('counter', { digits: 6 }, 'a')), { x: 0, y: 0, z: 0 });
  const second = partLayout(circuitPart(part('counter', { digits: 6 }, 'b')), {
    x: 44,
    y: 0,
    z: 0,
  });
  assert.equal(meets(rectOf(first), rectOf(second)), false, 'both PCBs clear');
  assert.deepEqual(
    overlaps(
      new Map([
        ['a', first],
        ['b', second],
      ]),
      remoteBoard,
    ).map(({ ids }) => ids),
    [['a', 'b']],
  );

  const uart = partLayout({ ...circuitPart(part('uart')), turn: 1 }, { x: 0, y: 0, z: 0 });
  const led = partLayout(circuitPart(part('led')), { x: 2, y: 0, z: uart.width / 2 + 22 });
  const parts = new Map([
    ['uart', uart],
    ['led', led],
  ]);
  assert.equal(meets(rectOf(uart), rectOf(led)), false, 'the terminal PCB clears');
  assert.deepEqual(
    overlaps(parts, remoteBoard).map(({ ids }) => ids),
    [['led', 'uart']],
  );
  const straight = partLayout({ ...uart.part, turn: 0 }, uart.center);
  parts.set('uart', straight);
  assert.deepEqual(overlaps(parts, remoteBoard), []);
});

test('the DS1307, LM75 and AT24C02 packages have four leads along each long edge', (t) => {
  const g = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));

  for (const [def, center, span] of [
    ['rtc-ds1307', -6, 7],
    ['lm75', 0, 7],
    ['eeprom-24c02', 0, 9],
  ] as const) {
    const model = buildPart(partLayout(circuitPart(part(def))));
    t.after(() => model.dispose());
    const leadCounts: number[] = [];
    model.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.computeBoundingBox();
      const bounds = object.geometry.boundingBox!;
      const size = bounds.getSize(new THREE.Vector3());
      if (
        Math.abs(bounds.getCenter(new THREE.Vector3()).x - center) < 0.01 &&
        Math.abs(size.y - 0.3) < 0.01 &&
        Math.abs(size.z - span) < 0.01
      )
        leadCounts.push(object.geometry.getAttribute('position').count / 24);
    });
    assert.deepEqual(leadCounts, [8], def);
  }
});

test('the wired UART phone displays bytes received by the simulated terminal', (t) => {
  const item = part('uart');
  const layout = withSupply({ parts: [item], wires: [] });
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'UART', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  const device = runtime.devices.get(item.uid)!;
  const period = BOARD_CLOCK_HZ / 115_200;
  let cycle = 100;
  let previous = 1;
  for (const byte of [79, 75]) {
    for (const level of [0, ...Array.from({ length: 8 }, (_, bit) => (byte >> bit) & 1), 1]) {
      if (level !== previous) device.pinChanged(0, level as 0 | 1, Math.round(cycle));
      cycle += period;
      previous = level;
    }
  }
  device.frame(Math.ceil(cycle), 0);
  assert.equal(device.view.text, 'OK');
  const state = liveOf(runtime, layout).frame.devices![item.uid];

  const text: string[] = [];
  const g = new Proxy(
    {
      fillText: (value: string) => text.push(value),
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const model = buildPart(partLayout(circuitPart(item)));
  t.after(() => model.dispose());
  text.length = 0;
  model.update({ state, powered: true, leds: [], time: 0 });
  assert.deepEqual(text, ['UART', 'OK']);
});

test('MAX7219 and LCD model keys follow the display mode and dimensions', () => {
  const check = (def: string, small: LabPart['opts'], large: LabPart['opts'], looks: string[]) => {
    const models = [small, large].map((opts) => circuitPart(part(def, opts)));
    assert.notEqual(models[0].kind, models[1].kind);
    assert.deepEqual(
      models.map(({ kind }) => partCatalog[kind].look),
      looks,
    );
  };
  check('max7219', { mode: 'matrix' }, { mode: 'digits' }, ['max7219', 'max7219seg']);
  check('lcd-i2c', { size: '16x2' }, { size: '20x4' }, ['lcd1602', 'lcd2004']);
  check('lcd-parallel', { size: '16x2' }, { size: '20x4' }, ['lcd1602p', 'lcd2004']);
});

test('all parallel 8×8 matrix contacts are inside the PCB outline', () => {
  const layout = partLayout(circuitPart(part('matrix', { size: '8x8' })));
  assert.equal(layout.pins.length, 18);
  for (const pin of layout.pins) {
    assert.ok(Math.abs(pin.x - layout.center.x) + 1 <= layout.width / 2);
    assert.ok(Math.abs(pin.z - layout.center.z) + 1 <= layout.depth / 2);
  }
});

test('the shift-register breakout keeps its two-row geometry and contacts when mounted', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const shift = part('sr595');
  const free = partLayout(circuitPart(shift));
  const mounted = { ...shift, mount: { on: 'bb', hole: 'f8' } };
  const project = toProject({ parts: [board, mounted], wires: [] });
  const [breadboard, item] = project.parts;
  const holes = leadHoles(item, 'f8', breadboard.value)!;
  assert.deepEqual(holes, ['f8', 'f9', 'f10', 'a8', 'a9', 'a10']);
  assert.equal(leadHoles(item, 'e8', breadboard.value), null);
  const plugged = benchLayout(project).get(shift.uid)!;
  assert.equal(plugged.mounted, true);
  const links = new Map(mountLinks(project));
  const terminals = terminalSpots(project);
  for (const [i, pin] of plugged.pins.entries()) {
    assert.equal(links.get(pin.terminal), 'bb:' + holes[i]);
    assert.equal(pin.x, terminals.get('bb:' + holes[i])?.x);
    assert.equal(pin.z, terminals.get('bb:' + holes[i])?.z);
    assert.ok(Math.abs(pin.x - plugged.center.x - (free.pins[i].x - free.center.x)) < 1e-8);
    assert.ok(Math.abs(pin.z - plugged.center.z - (free.pins[i].z - free.center.z)) < 1e-8);
  }
});

test('the 3D strip and ring render and address every configured LED', (context) => {
  const paint = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => paint }) },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));
  for (const [def, count] of [
    ['ws2812', 8],
    ['ws2812', 16],
    ['ring', 12],
  ] as const) {
    const model = buildPart(partLayout(circuitPart(part(def, { pixels: count }))));
    try {
      const materials: THREE.MeshStandardMaterial[] = [];
      model.group.traverse((object) => {
        if (
          object instanceof THREE.Mesh &&
          object.material instanceof THREE.MeshStandardMaterial &&
          object.material.emissiveIntensity === 1.4
        )
          materials.push(object.material);
      });
      assert.equal(materials.length, count);
      const colors = Array<number>(count).fill(0);
      colors[count - 1] = 0xff0000;
      model.update({ leds: [], powered: true, time: 0, state: { powered: true, colors } });
      assert.ok(materials.slice(0, -1).every((material) => material.emissive.r === 0));
      assert.equal(materials[count - 1].emissive.r, 1);
    } finally {
      model.dispose();
    }
  }
});

test('parallel displays use their configured digits and address each decimal point independently', (context) => {
  for (const digits of [2, 3, 4]) {
    const item = circuitPart(part('segn', { digits }));
    assert.equal(partCatalog[item.kind].segmentDigits, digits);
  }
  assert.equal(partCatalog[circuitPart(part('tm1637')).kind].segmentDigits, undefined);

  const dots: number[] = [];
  const g = {
    fillRect() {},
    beginPath() {},
    arc() {
      dots.push(g.globalAlpha);
    },
    fill() {},
    globalAlpha: 1,
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  context.after(() => {
    Reflect.deleteProperty(globalThis, 'document');
  });
  const parallel = segmentScreen('red', 3, false);
  parallel.paint({ powered: true, displayOn: true, matrix: [0x80, 0, 0x80] }, []);
  assert.deepEqual(dots, [1, 0.08, 1]);
  dots.length = 0;
  segmentScreen('red', 4, true).paint({ powered: true, displayOn: true, matrix: [0, 0x80] }, []);
  assert.deepEqual(dots, [1, 1]);
  for (let intensity = 0; intensity <= 15; intensity++) {
    dots.length = 0;
    segmentScreen('red', 2, false, 15).paint(
      { powered: true, displayOn: true, matrix: [0, 0x80], intensity },
      [],
    );
    assert.deepEqual(dots, [0.08, 0.45 + 0.55 * (intensity / 15)]);
  }
});

test('all Tang supply contacts are selectable and contacts on one rail share a net', () => {
  const pins = boardLayout('tangnano20k').pins;
  assert.deepEqual(
    pins.map(({ label }) => label),
    HEADER.map((pad) => pad.rail ?? String(pad.fpga)),
  );
  for (const rail of ['GND', '3V3']) {
    const railPins = pins.filter((pin) => pin.label === rail);
    assert.equal(railPins.length, rail === 'GND' ? 3 : 2);
    assert.equal(new Set(railPins.map((pin) => pin.terminal)).size, railPins.length);
    assert.equal(railPins[0].terminal, 'board:' + rail);
    const layout: LabLayout = {
      parts: [part('led')],
      wires: [
        { id: 'w1', from: railPins[0].terminal, to: railPins[1].terminal },
        { id: 'w2', from: railPins[1].terminal, to: 'led:' + (rail === 'GND' ? 'GND' : 'VCC') },
      ],
    };
    const connections = resolveConnections(layout);
    assert.deepEqual(connections.shorts, []);
    assert.equal(padTerminal(connections.wires[0].fpga), railPins[0].terminal);
  }
});

test('every breadboard power row has a continuous stripe clear of sockets and marks at both ends', (context) => {
  type Area = { color: string; x: number; y: number; width: number; height: number };
  const faces: Area[][] = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        const areas: Area[] = [];
        faces.push(areas);
        const paint = {
          fillStyle: '',
          fillRect(x: number, y: number, width: number, height: number) {
            areas.push({ color: this.fillStyle, x, y, width, height });
          },
          fillText() {},
        };
        return { getContext: () => paint };
      },
    },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));

  for (const [value, count] of [
    [0, 1],
    [1, 1],
    [2, 2],
  ]) {
    const model = buildPart(partLayout({ ...circuitPart(part('breadboard')), value }));
    context.after(() => model.dispose());
    assert.equal(faces.length, count);
    for (const areas of faces.splice(0)) {
      const power = areas.filter(({ color }) => color === '#b83c35' || color === '#315fa5');
      const stripes = power
        .filter(({ width }) => width > areas[0].width / 2)
        .sort((a, b) => a.y - b.y);
      assert.deepEqual(
        stripes.map(({ color }) => color),
        ['#b83c35', '#315fa5', '#315fa5', '#b83c35'],
      );
      const sockets = areas.filter(({ color }) => color === '#e1d7c4');
      for (const stripe of stripes) {
        assert.ok(
          sockets.every(
            (hole) => hole.y >= stripe.y + stripe.height || hole.y + hole.height <= stripe.y,
          ),
        );
      }
      const marks = power.filter((area) => !stripes.includes(area));
      assert.equal(marks.filter(({ x }) => x < stripes[0].x).length, 6);
      assert.equal(marks.filter(({ x }) => x > stripes[0].x + stripes[0].width).length, 6);
    }
  }
});

test('Tang Nano user LEDs only glow when driven and show red PWM levels independently', (context) => {
  const paint = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => paint }) },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const board = buildBoard(boardLayout('tangnano20k'));
  context.after(() => board.dispose());

  const halos: THREE.Sprite[] = [];
  board.group.traverse((object) => {
    if (object instanceof THREE.Sprite) halos.push(object);
  });
  halos.sort((first, second) => first.position.x - second.position.x);
  assert.equal(halos.length, 6);
  const isDark = (halo: THREE.Sprite) => !halo.visible && halo.material.opacity === 0;
  assert.ok(halos.every(isDark));

  board.setBoardLeds?.([0, 0.25, 1]);
  assert.deepEqual(
    halos.map(({ visible }) => visible),
    [false, true, true, false, false, false],
  );
  const dim = halos[1].material;
  const bright = halos[2].material;
  assert.ok(dim.opacity > 0 && dim.opacity < bright.opacity);
  assert.ok(bright.color.r < 0.7);
  assert.ok(bright.color.r > 4 * Math.max(bright.color.g, bright.color.b));

  board.setBoardLeds?.([]);
  assert.ok(halos.every(isDark));
});

test('Tang Nano header pins have no simulated glow, including after a board switch', (context) => {
  const geometry = new THREE.PlaneGeometry();
  const material = new THREE.MeshBasicMaterial();
  const pinGlow = new THREE.InstancedMesh(geometry, material, 2);
  context.after(() => {
    pinGlow.dispose();
    geometry.dispose();
    material.dispose();
  });
  const stage = Object.create(Stage.prototype) as Stage;
  Object.assign(stage, {
    pinGlow: null,
    spots: new Map([
      ['board:15', { x: 0, y: 0, z: 0 }],
      ['board:13', { x: 0, y: 0, z: 0 }],
    ]),
  });
  const high = (id: string): SimulationFrame => ({
    time: 0,
    serial: '',
    edges: [],
    pins: [{ id, mode: 'OUTPUT', level: 1, duty: 1 }],
  });

  stage['syncPinGlow']('tangnano20k', high('15'));
  assert.equal(stage['pinGlow'], null);

  Object.assign(stage, { pinGlow });
  stage['syncPinGlow']('uno', high('13'));
  assert.equal(pinGlow.count, 1);
  stage['syncPinGlow']('tangnano20k', high('15'));
  assert.equal(pinGlow.count, 0);
  stage['syncPinGlow']('uno', high('13'));
  assert.equal(pinGlow.count, 1);
});

test('ADC silkscreen uses MCP3008 and retains its SPI pins', () => {
  const adc = circuitPart(part('adc-mcp3008'));
  assert.equal(moduleProfiles[adc.kind]?.marking, 'MCP3008');
  const digital = ['CS', 'CLK', 'DIN', 'DOUT', 'VCC', 'GND'];
  const analog = Array.from({ length: 8 }, (_, channel) => `CH${channel}`);
  assert.deepEqual(partCatalog[adc.kind].pins, [...digital, ...analog]);
  const pins = partLayout(adc).pins;
  for (const group of [pins.slice(0, digital.length), pins.slice(digital.length)]) {
    assert.equal(new Set(group.map((pin) => pin.z)).size, 1);
    assert.equal(new Set(group.map((pin) => pin.x)).size, group.length);
  }
  assert.notEqual(pins[0]!.z, pins.at(-1)!.z);
});

test('each analog sensor uses four adjacent leads both loose and seated', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const directions = [
    { turn: 0, holes: ['e60', 'e61', 'e62', 'e63'] },
    { turn: 2, holes: ['e4', 'e3', 'e2', 'e1'] },
  ] as const;
  const pins = ['OUT', 'VCC', 'GND', 'AO'];
  for (const def of Object.keys(analogSensors)) {
    for (const { turn, holes } of directions) {
      const sensor = { ...part(def), turn, mount: { on: 'bb', hole: holes[0] } };
      const project = toProject({ parts: [board, sensor], wires: [] });
      assert.deepEqual(
        mountLinks(project),
        pins.map((pin, i) => [`${def}:${pin}`, `bb:${holes[i]}`]),
        `${def} turn ${turn}`,
      );
      const layouts = benchLayout(project);
      const placed = layouts.get(sensor.uid)!;
      assert.ok(placed.mounted);
      assert.deepEqual(
        placed.contacts?.map((pin) => pin.label),
        pins,
      );
      const spots = terminalSpots(project, layouts);
      for (const [i, pin] of pins.entries()) {
        const { x, y, z } = spots.get(`bb:${holes[i]}`)!;
        assert.deepEqual(spots.get(`${def}:${pin}`), {
          terminal: `${def}:${pin}`,
          label: pin,
          x,
          y,
          z,
        });
      }
    }
    for (const turn of [0, 1, 2, 3] as const) {
      const loose = partLayout(circuitPart({ ...part(def), turn }));
      assert.deepEqual(
        loose.pins.map(({ label }) => label),
        pins,
      );
      const first = loose.pins[0]!;
      for (const [i, pin] of loose.pins.entries()) {
        const offset = turnOffset(i * PITCH, 0, turn);
        assert.equal(pin.y, first.y);
        assert.equal(pin.insertion, first.insertion);
        assert.ok(Math.abs(pin.x - first.x - offset.x) < 1e-6);
        assert.ok(Math.abs(pin.z - first.z - offset.z) < 1e-6);
      }
    }
  }
});

test('KY-028 renders all four metal legs at their selectable terminals', (t) => {
  const context = new Proxy(
    { measureText: () => ({ width: 1 }), createLinearGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => context }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const board = part('breadboard', { columns: 63 }, 'bb');
  const sensor = { ...part('sensor-heat'), turn: 2 as const };
  for (const mounted of [false, true]) {
    const item = mounted ? { ...sensor, mount: { on: 'bb', hole: 'e39' } } : sensor;
    const project = toProject({ parts: [board, item], wires: [] });
    const layout = benchLayout(project).get(sensor.uid)!;
    assert.equal(!!layout.mounted, mounted);
    const model = buildPart(layout);
    t.after(() => model.dispose());
    model.group.updateMatrixWorld(true);
    const metal = model.group.children.at(-1)!.children[1] as THREE.Mesh;
    const positions = metal.geometry.getAttribute('position');
    const corners = Array.from({ length: positions.count }, (_, i) =>
      metal.localToWorld(new THREE.Vector3().fromBufferAttribute(positions, i)),
    );
    for (const pin of layout.pins) {
      const leg = corners.filter(
        ({ x, z }) => Math.abs(x - pin.x) < 0.33 && Math.abs(z - pin.z) < 0.33,
      );
      assert.equal(leg.length, 24, pin.label);
      const limits = new THREE.Box3().setFromPoints(leg);
      const center = limits.getCenter(new THREE.Vector3());
      assert.ok(Math.abs(center.x - pin.x) < 1e-6);
      assert.ok(Math.abs(center.z - pin.z) < 1e-6);
      if (mounted) assert.ok(limits.min.y < pin.y);
      assert.ok(Math.abs(limits.max.y - pin.y) < 1e-6);
    }
  }
});

test('the EEPROM board and the chip on it are both marked AT24C02', (t) => {
  const markings: string[] = [];
  const g = new Proxy(
    {
      fillText: (value: string) => markings.push(value),
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const item = circuitPart(part('eeprom-24c02'));
  assert.equal(moduleProfiles[item.kind]?.marking, 'AT24C02');
  const model = buildPart(partLayout(item));
  t.after(() => model.dispose());
  assert.ok(markings.filter((text) => text === 'AT24C02').length >= 2, JSON.stringify(markings));
});

test('5×7 and 8×8 textures light the leftmost column from their highest bit', (t) => {
  let dots: { x: number; y: number; color: string }[] = [];
  const g = new Proxy(
    {
      fillStyle: '',
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      arc(x: number, y: number) {
        dots.push({ x, y, color: g.fillStyle });
      },
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  for (const [columns, rows] of [
    [5, 7],
    [8, 8],
  ]) {
    const model = buildPart(
      partLayout(circuitPart(part('matrix', { size: `${columns}x${rows}` }))),
    );
    t.after(() => model.dispose());
    dots = [];
    model.update({
      leds: [],
      powered: true,
      time: 0,
      state: { powered: true, displayOn: true, matrix: [1 << (columns - 1), 1] },
    });
    assert.equal(dots.length, columns * rows);
    assert.deepEqual(
      dots.filter(({ color }) => color.startsWith('rgba')).map(({ x, y }) => [x, y]),
      [
        [10, 10],
        [10 + (columns - 1) * 20, 30],
      ],
    );
  }
});

test('the derived LED ring stays loose and old saved mounts keep their electrical links', () => {
  const bench = { parts: [part('breadboard', {}, 'bb')], wires: [] };
  const ring = part('ring');
  assert.equal(canMount(circuitPart(ring).kind), false);
  assert.equal(addPart(bench, 'ring').layout.parts.at(-1)?.mount, undefined);
  const old: LabLayout = {
    version: 1,
    parts: [...bench.parts, { ...ring, mount: { on: 'bb', hole: 'f2' } }],
    wires: [{ id: 'signal', from: 'bb:h2', to: 'board:75' }],
  };
  const before = resolveConnections(old).wires;
  assert.equal(before.length, 1);
  const migrated = migrateLayout(old)!;
  assert.equal(migrated.parts.at(-1)?.mount, undefined);
  assert.deepEqual(resolveConnections(migrated).wires, before);
});

test('docking preserves both header rows and the board collision bounds', () => {
  const bench: LabLayout = {
    parts: [part('breadboard', { columns: 63 }, 'bb')],
    wires: [],
    dock: { on: 'bb', column: 8 },
  };
  const project = toProject(bench);
  const layout = boardLayout(project.board, dockShift(project));
  const spots = terminalSpots(project);
  const holes = dockedHoles(project);
  assert.equal(holes.length, 40);
  layout.pins.forEach((pin, i) => {
    assert.ok(Math.abs(pin.x - layout.center.x) < layout.width / 2);
    assert.ok(Math.abs(pin.z - layout.center.z) < layout.depth / 2);
    assert.ok(Math.abs(pin.x - spots.get(holes[i])!.x) < 1e-8);
    assert.ok(Math.abs(pin.z - spots.get(holes[i])!.z) < 1e-8);
  });
  const rect = boardRect(bench);
  const edge = layout.center.x + layout.width / 2 + 1.5;
  assert.ok(Math.abs(rect.x1 - edge) < 1e-8);
  assert.ok(meets(rect, { x0: edge - 0.5, x1: edge + 1, z0: rect.z0, z1: rect.z1 }, 0));
  assert.ok(!meets(rect, { x0: edge + 0.5, x1: edge + 1, z0: rect.z0, z1: rect.z1 }, 0));
});

test('a docked board receives button presses and shields the breadboard under it', (context) => {
  const content = new THREE.Group();
  const material = new THREE.MeshBasicMaterial();
  const pcb = box(24, 2, 16, material, 0, 5, 0);
  const keys = (['S1', 'S2'] as const).map((id, index) => {
    const key = box(6, 2, 4, material, index === 0 ? -7 : 7, 7, 1);
    setPick(key, { type: 'board-key', id });
    return { id, key };
  });
  const button = box(4, 2, 4, material, 20, 3, -12);
  content.add(
    setPick(pcb, { type: 'board' }),
    setPick(button, { type: 'control', id: 'button' }),
    ...keys.map(({ key }) => key),
  );
  content.updateMatrixWorld(true);
  context.after(() => {
    material.dispose();
    pcb.geometry.dispose();
    button.geometry.dispose();
    for (const { key } of keys) key.geometry.dispose();
  });

  const camera = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 200);
  camera.position.set(0, 50, 50);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  // Lower a point along the view direction so its breadboard hole shares the same screen point.
  const underneath = ({ x, y, z }: THREE.Vector3) => ({ x, y: 0, z: z - y });
  const blank = new THREE.Vector3(0, 7, 0);
  const openHole = { x: 20, y: 0, z: 0 };
  const header = { x: 10, y: 10, z: 7 };
  const presses: [string, boolean][] = [];
  // Use the stage's actual picking code with a camera and meshes, without creating a renderer.
  const stage = Object.create(Stage.prototype) as Stage;
  Object.assign(stage, {
    content,
    camera,
    width: 400,
    height: 400,
    zoom: 4,
    raycaster: new THREE.Raycaster(),
    boardBounds: new THREE.Box3().setFromObject(pcb),
    boardOcclusionRay: new THREE.Ray(),
    boardIntersection: new THREE.Vector3(),
    spots: new Map([
      ...keys.map(({ id, key }) => [`bb:${id}`, underneath(key.position)] as const),
      ['bb:covered', underneath(blank)],
      ['bb:open', openHole],
      ['board:5V', header],
    ]),
    hidden: new Set(),
    underBoard: new Set(),
    input: { project: toProject({ parts: [], wires: [] }) },
    host: { focus() {} },
    renderer: {
      domElement: { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    },
    targetGoal: new THREE.Vector3(),
    velocity: new THREE.Vector2(),
    events: { hover() {}, boardKey: (id: string, down: boolean) => presses.push([id, down]) },
    disposed: true,
  });
  const press = (point: { x: number; y: number; z: number }) => {
    const { x, y } = stage.project(point);
    stage['onPointerDown']({
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: x,
      clientY: y,
    } as PointerEvent);
    return stage['mode'];
  };

  for (const { id, key } of keys) {
    assert.deepEqual(press(key.position), { kind: 'boardkey', id });
    assert.deepEqual(stage['contextTarget'](stage.project(key.position)), {
      type: 'board-key',
      id,
    });
  }
  assert.deepEqual(stage['contextTarget'](stage.project(button.position)), {
    type: 'part',
    id: 'button',
  });
  assert.deepEqual(presses, [
    ['S1', true],
    ['S2', true],
  ]);
  assert.equal(press(blank).kind, 'pan');
  assert.equal(stage['terminalAt'](stage.project(blank), '', '', 20), '');
  for (const [terminal, point] of [
    ['bb:open', openHole],
    ['board:5V', header],
  ] as const) {
    const mode = press(point);
    assert.equal(mode.kind, 'pull');
    assert.equal(mode.from, terminal);
  }
});

test('a latched button stays down while other board and bench buttons are pressed', () => {
  const benchButton = part('button', {}, 'bench-button');
  const mechanicalLatch = part('button', { latching: true }, 'mechanical-latch');
  const layout = withSupply({
    parts: [benchButton, mechanicalLatch],
    wires: [{ id: 'bench-input', from: 'bench-button:OUT', to: 'board:75' }],
  });
  const runtime = new LabRuntime(
    {
      top: 'top',
      nets: 5,
      gates: [],
      dffs: [],
      ports: ['first', 'second', 'bench'].map((name, index) => ({
        name,
        direction: 'input',
        bits: [index + 2],
        offset: 0,
        upto: false,
      })),
    },
    {
      name: 'Button combination',
      top: 'top',
      board: 'tangnano20k',
      files: [
        {
          name: 'board.cst',
          content: 'IO_LOC "first" 88;\nIO_LOC "second" 87;\nIO_LOC "bench" 75;',
        },
      ],
    },
    layout,
  );
  const holds = new ButtonHolds(runtime);
  const levels = () => {
    runtime.advance(0, 0);
    return Array.from(runtime.sim.values.slice(2, 5));
  };

  assert.deepEqual(levels(), [0, 0, 0]);
  assert.equal(holds.canHold(mechanicalLatch.uid), false);
  holds.toggleLatch(BOARD_BUTTONS, 0);
  holds.press(BOARD_BUTTONS, 0, true);
  holds.press(BOARD_BUTTONS, 0, false);
  holds.press(BOARD_BUTTONS, 1, true);
  holds.toggleLatch(benchButton.uid, 0);
  assert.deepEqual(levels(), [1, 1, 1]);
  assert.deepEqual(liveOf(runtime, layout).boardKeys, [true, true]);
  assert.equal(liveOf(runtime, layout).inputs.get(benchButton.uid)?.value, 1);

  holds.press(BOARD_BUTTONS, 1, false);
  holds.press(benchButton.uid, 0, true);
  holds.toggleLatch(benchButton.uid, 0);
  assert.deepEqual(levels(), [1, 0, 1]);
  holds.press(benchButton.uid, 0, false);
  assert.deepEqual(levels(), [1, 0, 0]);
  assert.deepEqual(benchButton.opts, {});

  assert.equal(holds.releaseAll(), true);
  assert.equal(holds.isLatched(BOARD_BUTTONS, 0), false);
  assert.deepEqual(levels(), [0, 0, 0]);
});

test('clearing highlights releases geometries and both material types', () => {
  const group = new THREE.Group();
  const fill = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(fill.geometry),
    new THREE.LineBasicMaterial(),
  );
  group.add(fill, outline);
  let disposed = 0;
  for (const item of [fill.geometry, outline.geometry, fill.material, outline.material]) {
    item.addEventListener('dispose', () => {
      disposed++;
    });
  }
  disposeBoardMarks(group);
  assert.equal(group.children.length, 0);
  assert.equal(disposed, 4);
  disposeBoardMarks(group);
  assert.equal(disposed, 4);
});

test('all copper pads of a loose 12-LED ring fit on the annulus', () => {
  const layout = partLayout(circuitPart(part('ring', { pixels: 12 })));
  assert.equal(layout.pins.length, 14);
  for (const pad of layout.pins) {
    const radial = Math.hypot(pad.x - layout.center.x, pad.z - (layout.center.z - 4));
    assert.ok(radial - 1.35 >= 12.5 && radial + 1.35 <= 19, pad.label);
  }
});

test('an LM75 header keeps its pitch and a saved skewed mount retains the old wire endpoints', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const chip = part('lm75');
  const boardModel = circuitPart(board);
  const model = circuitPart(chip);
  for (const [turn, holes] of [
    [0, ['d12', 'd13', 'd14', 'd15']],
    [2, ['d12', 'd11', 'd10', 'd9']],
  ] as const) {
    const mounted = { ...chip, turn, mount: { on: board.uid, hole: 'd12' } };
    assert.deepEqual(leadHoles(circuitPart(mounted), 'd12', boardModel.value), holes);
    const layout = toProject({ parts: [board, mounted], wires: [] });
    const onBoard = benchLayout(layout).get(chip.uid)!;
    const free = partLayout(circuitPart(mounted));
    for (const [i, pin] of onBoard.pins.entries()) {
      assert.ok(Math.abs(pin.x - onBoard.center.x - (free.pins[i].x - free.center.x)) < 1e-8);
      assert.ok(Math.abs(pin.z - onBoard.center.z - (free.pins[i].z - free.center.z)) < 1e-8);
    }
  }
  for (const [turn, hole] of [
    [1, 'd12'],
    [3, 'g12'],
    [1, 'a12'],
  ] as const)
    assert.equal(leadHoles({ ...model, turn }, hole, boardModel.value), null);
  const old: LabLayout = {
    version: 3,
    parts: [board, { ...chip, turn: 1, mount: { on: board.uid, hole: 'd12' } }],
    wires: [],
  };
  const migrated = migrateLayout(old)!;
  assert.equal(migrated.parts[1].mount, undefined);
  assert.deepEqual(
    migrated.wires.map((wire) => wire.to),
    ['bb:d12', 'bb:e12', 'bb:f12', 'bb:g12'],
  );
  assert.deepEqual(migrateLayout(migrated), migrated);
});

test('the scene lights only the active stepper coils', () => {
  const item = part('stepper');
  const layout = withSupply({
    parts: [item],
    wires: [{ id: 'coil', from: 'stepper:IN1', to: 'board:75' }],
  });
  const runtime = new LabRuntime(
    {
      top: 'top',
      nets: 2,
      gates: [],
      dffs: [],
      ports: [{ name: 'coil', direction: 'output', bits: [1], offset: 0, upto: false }],
    },
    {
      name: 'Stepper',
      top: 'top',
      board: 'tangnano20k',
      files: [{ name: 'board.cst', content: 'IO_LOC "coil" 75;' }],
    },
    layout,
  );
  assert.deepEqual(runtime.devices.get(item.uid)?.view.coils, [1, 0, 0, 0]);
  assert.deepEqual(liveOf(runtime, layout).frame.devices?.[item.uid].matrix, [1]);
});

test('the hexadecimal model uses one digit without a colon', (context) => {
  const item = part('hex-display');
  const model = circuitPart(item);
  assert.equal(partCatalog[model.kind].segmentDigits, 1);
  let segments = 0;
  const dots: number[] = [];
  const g = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      fillRect() {
        segments++;
      },
      arc(_x: number, _y: number, radius: number) {
        dots.push(radius);
      },
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const built = buildPart(partLayout(model));
  context.after(() => built.dispose());
  segments = 0;
  dots.length = 0;
  built.update({
    state: { powered: true, displayOn: true, matrix: [0x71] },
    leds: [],
    powered: true,
    time: 0,
  });
  assert.equal(segments, 8, 'background and seven segments');
  assert.deepEqual(dots, [4], 'a decimal point without a colon');
});

test('a new board is built in steps and drawn only once its shaders are ready', async (t) => {
  const paint = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => paint }) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));

  const bench = withSupply({
    parts: [part('breadboard', { columns: 63 }, 'bb'), part('led'), part('button')],
    wires: [{ id: 'clock', from: 'board:75', to: 'bb:a7' }],
  });
  const project = toProject(bench);
  // A stage without a renderer: what the build touches is real, the drawing is written down.
  const log: string[] = [];
  const stage = Object.create(Stage.prototype) as Stage;
  const idle = {
    drawMarks() {},
    syncPolarity() {},
    drawGuidePins() {},
    syncTools() {},
    syncLive() {},
    syncSelection() {},
    placeCamera() {},
    drawPinLabels() {},
  };
  Object.assign(stage, idle, {
    content: new THREE.Group(),
    board: null,
    boardId: '',
    boardBounds: new THREE.Box3(),
    boardMarks: new THREE.Group(),
    boardPartList: [],
    parts: new Map(),
    wires: new Map(),
    polarity: new Map(),
    knobHolders: new Map(),
    drops: new Map(),
    layouts: new Map(),
    spots: new Map(),
    hidden: new Set(),
    underBoard: new Set(),
    carrying: '',
    landing: '',
    fitted: false,
    input: null,
    steps: null,
    build: 0,
    made: 0,
    held: new Set<number>(),
    holdSerial: 0,
    sceneKey: '',
    scene: Object.assign(new THREE.Scene(), { environment: new THREE.Texture() }),
    shadowLight: new THREE.DirectionalLight(),
    renderer: { shadowMap: { needsUpdate: false } },
    events: {
      preparing: (on: boolean) => log.push(on ? 'preparing' : 'shown'),
      view() {},
    },
    lightRoom: () => log.push('room'),
    // Framing is not what this test is about; the request for a frame is.
    fit: () => log.push('fit'),
    requestRender: () => log.push('requested'),
    outline: {
      prepare: async () => {
        log.push('compiling');
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push('compiled');
      },
    },
  });
  const input = {
    project,
    frame: {} as SimulationFrame,
    solution: {} as never,
    selected: '',
    pending: '',
  };
  // Lets the staged build and the shader compilation finish, however long this machine takes.
  const settle = async () => {
    const limit = performance.now() + 5000;
    while (stage['held'].size && performance.now() < limit)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };

  stage.sync(input);
  // Nothing is built in the caller's turn, and the hold is on before anything else can draw.
  assert.deepEqual(log, ['preparing', 'requested']);
  assert.equal(stage['parts'].size, 0);
  assert.equal(stage['held'].size, 1, 'frames are held while the scene is being built');
  await settle();
  assert.ok(stage['board']);
  assert.equal(stage['parts'].size, project.parts.length);
  assert.equal(stage['wires'].size, project.wires.length);
  assert.equal(stage['steps'], null);
  assert.equal(stage['held'].size, 0);
  assert.ok(log.indexOf('room') < log.indexOf('compiling'), 'the room comes first');
  assert.ok(
    log.indexOf('compiled') < log.lastIndexOf('shown'),
    'the scene is shown after its shaders',
  );
  assert.ok(
    log.lastIndexOf('requested') > log.indexOf('compiled'),
    'a frame is asked for once all is ready',
  );

  // The same project again, with a new frame of the simulation: nothing is built another time.
  log.length = 0;
  const builds = stage['build'];
  stage.sync({ ...input, frame: {} as SimulationFrame });
  assert.equal(stage['build'], builds);
  assert.deepEqual(log, ['requested']);

  // A part added while the student works is built at once, and its shaders compiled before a frame.
  log.length = 0;
  const larger = toProject(addPart(bench, 'led').layout);
  stage.sync({ ...input, project: larger });
  assert.equal(stage['parts'].size, larger.parts.length);
  assert.deepEqual(log, ['requested', 'preparing', 'compiling']);
  await settle();
  // The hold goes first: a frame asked for while held would be dropped, and none would follow.
  assert.deepEqual(log.slice(3), ['compiled', 'shown', 'requested']);
  assert.equal(stage['held'].size, 0);
});
