import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { disposeBoardMarks } from '../src/components/lab/reference/src/mcu/scene/stage';
import { circuitPart, resolveConnections, toProject } from '../src/components/lab/reference/bridge';
import {
  boardLayout,
  benchLayout,
  dockedHoles,
  dockShift,
  partLayout,
  terminalSpots,
} from '../src/components/lab/reference/src/mcu/scene/layout';
import { moduleProfiles } from '../src/components/lab/reference/shared/physical';
import { leadHoles, mountLinks } from '../src/components/lab/reference/shared/mount';
import { partCatalog } from '../src/components/lab/reference/shared/catalog';
import { buildPart } from '../src/components/lab/reference/src/mcu/scene/models';
import { segmentScreen } from '../src/components/lab/reference/src/mcu/scene/textures';
import { boardRect, meets } from '../src/lib/lab/footprints';
import { HEADER, padTerminal } from '../src/lib/lab/pads';
import type { LabLayout, LabPart } from '../src/lib/lab/runtime';

const part = (def: string, opts: LabPart['opts'] = {}, uid = def): LabPart => ({
  def,
  opts,
  uid,
  x: 700,
  y: 400,
  turn: 0,
});

test('mounted seg1 uses a two-row pin map for both the model and the electrical links', () => {
  const board = part('breadboard', { columns: 63 }, 'bb');
  const display = { ...part('seg1'), mount: { on: 'bb', hole: 'f8' } };
  const parts = [board, display].map(circuitPart);
  const holes = ['f8', 'f9', 'e8', 'e6', 'e5', 'f6', 'f5', 'e9', 'e7', 'f7'];
  assert.deepEqual(leadHoles(parts[1], 'f8', parts[0].value), holes);
  assert.equal(leadHoles(parts[1], 'g8', parts[0].value), null);
  assert.deepEqual(
    mountLinks({ parts }),
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'VCC', 'GND'].map((pin, i) => [
      'seg1:' + pin,
      'bb:' + holes[i],
    ]),
  );
  const spots = terminalSpots(toProject({ parts: [board, display], wires: [] }));
  for (const [pin, hole] of mountLinks({ parts })) {
    assert.equal(spots.get(pin)?.x, spots.get(hole)?.x);
    assert.equal(spots.get(pin)?.z, spots.get(hole)?.z);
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

test('ADC silkscreen uses MCP3008 and retains its SPI pins', () => {
  const adc = circuitPart(part('adc-mcp3008'));
  assert.equal(moduleProfiles[adc.kind]?.marking, 'MCP3008');
  for (const pin of ['CS', 'CLK', 'DIN', 'DOUT'])
    assert.ok(partCatalog[adc.kind].pins.includes(pin));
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
