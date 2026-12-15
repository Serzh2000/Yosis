import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as THREE from 'three';
import { boards, isMega, pinLocation } from '../shared/boards';
import { headerFor, headerTerminals } from '../shared/tang-headers';
import { mcuBoards, type McuProject } from '../src/components/lab/reference/shared/mcu';
import { boardParts } from '../src/components/lab/reference/src/mcu/scene/board-parts';
import { boardPackages } from '../src/components/lab/reference/src/mcu/scene/board-packages';
import {
  boardLayout,
  dockLinks,
  dockShift,
  terminalSpots,
} from '../src/components/lab/reference/src/mcu/scene/layout';
import { buildBoard } from '../src/components/lab/reference/src/mcu/scene/models';
import { pinNote } from '../src/components/lab/reference/src/mcu/scene/pin-info';
import { Stage } from '../src/components/lab/reference/src/mcu/scene/stage';

const carriers = [
  [
    'tangmega138k',
    92,
    12,
    ['som', 'pmod-led', 'ddr0', 'ddr1', 'ethernet', 'hdmi', 'usb-a', 'debug'],
  ],
  [
    'tangmega138kpro',
    76,
    36,
    ['som', 'sfp0', 'sfp1', 'ddr0', 'ddr1', 'ethernet', 'hdmi', 'hdmi-rx', 'debug'],
  ],
  ['tangconsole138k', 92, 12, ['som', 'pmod-led', 'ddr0', 'ddr1', 'jtag']],
  ['tangprimer20k', 48, 48, ['sodimm', 'ddr', 'jtag', 'usb', 'usb-otg', 'ethernet', 'hdmi']],
  ['tangprimer20klite', 116, 0, ['sodimm', 'ddr', 'jtag', 'pmod-led-j8']],
  ['tangprimer25k', 76, 36, ['core-25k', 'debug', 'usb', 'usb-a', 'flash']],
] as const;

function canvas(context: TestContext) {
  const ink: string[] = [];
  const paint = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      fillText: (label: string) => ink.push(label),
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
  return ink;
}

for (const [board, padCount, sockets, packages] of carriers) {
  const profile = boards[board],
    layout = boardLayout(board);
  const { pins, width, depth, center } = layout;
  const parts = boardParts(board, width, depth);
  const project: McuProject = {
    board,
    version: 1,
    name: 'Primer',
    source: '',
    parts: [],
    wires: [],
  };

  test(
    board + ' has aligned dual-row connectors with a separate target for every active contact',
    () => {
      const rows = headerTerminals(board);
      assert.equal(pins.length, padCount);
      const pads = headerFor(board);
      assert.equal(new Set(pads.map((p) => p.fpga)).size, pads.length);
      if (isMega(board)) {
        assert.equal(pads.length, board === 'tangconsole138k' ? 92 : 76);
        for (const pad of pads)
          if (!pad.rail) {
            assert.ok(!profile.reserved[pad.fpga]);
            assert.ok(!profile.leds.includes(pinLocation(board, pad.fpga)));
          }
      }
      assert.equal(pins.filter((pin) => pin.insertion === 0).length, sockets);
      assert.deepEqual(
        pins.map((pin) => pin.terminal).filter(Boolean),
        [...rows.left, ...rows.right].filter(Boolean),
      );
      const spots = terminalSpots(project);
      assert.equal(spots.size, headerFor(board).length);
      const stage = Object.create(Stage.prototype) as Stage;
      const projectPoint = (point: { x: number; z: number }) => ({
        x: point.x * 2,
        y: point.z * 2,
      });
      Object.assign(stage, {
        board: { pins },
        project: projectPoint,
        input: { project },
        spots,
        underBoard: new Set(),
        hidden: new Set(),
        zoom: 2,
      });
      for (const [i, pin] of pins.entries()) {
        assert.equal(
          stage['terminalAt'](projectPoint(pin), '', 'board', 22, true),
          pin.terminal,
          pin.label,
        );
        const x = pin.x - center.x,
          z = pin.z - center.z;
        assert.ok(Math.abs(x) + 1.27 <= width / 2 && Math.abs(z) + 1.27 <= depth / 2);
        assert.ok(
          pins
            .slice(i + 1)
            .every((p) => Math.max(Math.abs(pin.x - p.x), Math.abs(pin.z - p.z)) >= 2.539),
        );
        for (const [hx, hz] of boardPackages[board].holes)
          assert.ok(Math.hypot(x - hx, z - hz) > 2.8, pin.label);
        for (const part of parts)
          assert.ok(
            Math.abs(x - part.x) >= part.w / 2 + 1.27 || Math.abs(z - part.z) >= part.d / 2 + 1.27,
            part.id + ' ' + pin.label,
          );
        if (i < pins.length / 2) {
          const peer = pins[i + pins.length / 2]!;
          assert.ok(Math.abs(Math.hypot(pin.x - peer.x, pin.z - peer.z) - 2.54) < 0.001);
        }
      }
      const stale: McuProject = {
        ...project,
        dock: { on: 'b', column: 1 },
        parts: [{ id: 'b', kind: 'breadboard', x: 0, y: 0, value: 63, label: 'BB', color: '' }],
      };
      assert.equal(dockShift(stale), undefined);
      assert.deepEqual(dockLinks(stale), []);
    },
  );

  test(
    board + ' exposes package locations, frequency and actual rails in the model and tooltips',
    () => {
      const device = mcuBoards[board];
      assert.equal(device.clock, profile.clockMHz * 1_000_000);
      assert.equal(pinLocation(board, device.ledPin), profile.leds[0]);
      assert.equal(pinLocation(board, device.buttonPin), profile.buttons[0]);
      for (const pin of device.pins) {
        assert.ok(
          pins.some((p) => p.label === pin.id && p.terminal),
          pin.id,
        );
        if (pin.gpio === undefined) continue;
        assert.equal(pin.id, pinLocation(board, pin.gpio));
        const note = pinNote(board, pin.id);
        assert.ok(note.title.includes(pin.id));
        assert.match(note.title, /LVCMOS/);
        assert.ok(!note.facts.join('').includes('pinMode'));
      }
      if (board === 'tangprimer20klite') {
        assert.ok(!pins.some((p) => p.label === 'N16' || p.label === 'N14'));
        assert.ok(!pins.some((p) => p.x - center.x > 36 && p.z - center.z > 3));
      }
    },
  );

  test(
    board + ' builds the matching carrier and individually animated buttons and LEDs',
    (context) => {
      const ink = canvas(context);
      const model = buildBoard(layout);
      context.after(() => model.dispose());
      assert.ok(ink.includes('GOWIN'));
      assert.ok(!ink.includes('BOOT') && !ink.includes('EN'));
      assert.equal(model.ledPin, profile.leds[0]);
      for (const name of packages)
        assert.ok(model.group.getObjectByName(name)?.children.length, name);
      for (const [i, part] of parts.entries()) {
        assert.ok(part.title.length && part.detail.length);
        for (const next of parts.slice(i + 1))
          assert.ok(
            Math.abs(part.x - next.x) >= (part.w + next.w) / 2 ||
              Math.abs(part.z - next.z) >= (part.d + next.d) / 2,
            part.id + ' ' + next.id,
          );
      }
      const caps = profile.buttons.map((_, i) => model.group.getObjectByName('s' + (i + 1))!);
      // Cast the same oblique ray as the lab camera. A correct pick tag alone
      // would not catch a tall connector obscuring a key in the default view.
      model.group.updateMatrixWorld(true);
      const stage = Object.create(Stage.prototype) as Stage;
      Object.assign(stage, { azimuth: (36 * Math.PI) / 180 });
      const { direction } = stage['cameraBasis']();
      let now = 0;
      for (const [i, cap] of caps.entries()) {
        assert.deepEqual(cap.userData.pick, { type: 'board-key', id: 'S' + (i + 1) });
        const target = cap.getWorldPosition(new THREE.Vector3());
        const ray = new THREE.Raycaster(
          target.addScaledVector(direction, 100),
          direction.clone().negate(),
        );
        const hit = ray.intersectObject(model.group, true)[0]!;
        assert.deepEqual(hit.object.userData.pick, cap.userData.pick, cap.name);
        assert.ok(parts.find((p) => p.id === cap.name)!.detail.includes(profile.buttons[i]!));
        const rest = cap.position.y;
        model.setBoardKeys!(caps.map((_, j) => i === j));
        for (let frame = 0; frame < 20; frame++) model.animate!((now += 16));
        assert.ok(cap.position.y < rest - 0.5);
        assert.ok(caps.every((c, j) => j === i || c.position.y === rest));
        model.setBoardKeys!([]);
        for (let frame = 0; frame < 20; frame++) model.animate!((now += 16));
        assert.equal(cap.position.y, rest);
      }
      const lights: THREE.Sprite[] = [];
      model.group.traverse((item) => {
        if (item instanceof THREE.Sprite) lights.push(item);
      });
      assert.equal(lights.length, profile.leds.length);
      for (const [i, pin] of profile.leds.entries()) {
        assert.ok(parts.find((p) => p.id === 'led' + i)!.detail.includes(pin));
        const active = lights.map((_, j) => i === j);
        model.setBoardLeds!(active.map(Number));
        assert.deepEqual(
          lights.map((light) => light.visible),
          active,
        );
      }
    },
  );
}
