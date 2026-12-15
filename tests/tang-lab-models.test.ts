import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as THREE from 'three';
import { boards } from '../shared/boards';
import { boardParts } from '../src/components/lab/reference/src/mcu/scene/board-parts';
import { boardPackages } from '../src/components/lab/reference/src/mcu/scene/board-packages';
import { boardLayout } from '../src/components/lab/reference/src/mcu/scene/layout';
import { buildBoard } from '../src/components/lab/reference/src/mcu/scene/models';
import { Stage } from '../src/components/lab/reference/src/mcu/scene/stage';
import { tangInk } from '../src/components/lab/reference/src/mcu/scene/tang-layout';

const profiles = [
  ['tangnano', 20, -1, ['14', '15'], ['usb', 'fpc']],
  ['tangnano9k', 24, -1, ['3', '4'], ['usb', 'hdmi', 'fpc', 'spi']],
  ['tangnano4k', 22, -1, ['14', '15'], ['usb', 'hdmi', 'camera']],
  ['tangnano1k', 20, 1, ['13', '44'], ['usb', 'fpc']],
] as const;

test('a wire over a reserved pad does not snap to the nearest active pin at low zoom', () => {
  for (const board of ['tangnano', 'tangnano4k', 'tangnano1k'] as const) {
    const { pins } = boardLayout(board);
    const stage = Object.create(Stage.prototype) as Stage;
    const project = (pin: { x: number; z: number }) => ({ x: pin.x * 2, y: pin.z * 2 });
    Object.assign(stage, {
      board: { pins },
      project,
      input: { project: { board } },
      spots: new Map(pins.filter((p) => p.terminal).map((p) => [p.terminal, p])),
      underBoard: new Set(),
      hidden: new Set(),
      zoom: 2,
    });
    assert.ok(pins.some((pin) => pin.label && !pin.terminal));
    for (const pin of pins) {
      assert.equal(
        stage['terminalAt'](project(pin), '', 'board', 22, true),
        pin.terminal,
        pin.label,
      );
      assert.equal(stage['terminalAt'](project(pin), '', '', 30), pin.terminal, pin.label);
    }
  }
});

function visual(context: TestContext, board: (typeof profiles)[number][0]) {
  const ink: string[] = [];
  const g = new Proxy(
    {
      measureText: () => ({ width: 1 }),
      fillText: (value: string) => ink.push(value),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => g }) },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const model = buildBoard(boardLayout(board));
  context.after(() => model.dispose());
  return { model, ink };
}

for (const [board, count, side, buttons, connectors] of profiles) {
  test(board + ' footprints and legends clear one another and the headers', () => {
    const { width, depth, spacing, first } = boardPackages[board];
    const layout = boardLayout(board);
    assert.equal(layout.pins.length, count * 2);
    assert.ok(first - 1.27 >= -width / 2 && first + (count - 1) * 2.54 + 1.27 <= width / 2);
    assert.ok(spacing + 2.54 <= depth);
    const parts = boardParts(board, width, depth);
    assert.equal(new Set(parts.map((p) => p.id)).size, parts.length);
    assert.deepEqual(
      parts
        .filter((p) => ['usb', 'fpc', 'camera', 'spi', 'hdmi'].includes(p.id))
        .map((p) => p.id)
        .sort(),
      [...connectors].sort(),
    );
    assert.deepEqual(boards[board].buttons, buttons);
    for (const [i, pin] of buttons.entries()) {
      const key = parts.find((p) => p.id === 's' + (i + 1))!;
      assert.equal(Math.sign(key.z), i ? -side : side);
      assert.match(key.detail, new RegExp('\\b' + pin + '\\b'));
    }
    for (const [i, a] of parts.entries()) {
      assert.ok(a.title.length && a.detail.length, a.id);
      // Buttons on a 4K and 1K sit beside the USB jack, ahead of the first header.
      assert.ok(Math.abs(a.z) + a.d / 2 <= depth / 2, a.id);
      for (const pin of layout.pins) {
        assert.ok(
          Math.abs(a.x - (pin.x - layout.center.x)) >= a.w / 2 + 1.27 ||
            Math.abs(a.z - (pin.z - layout.center.z)) >= a.d / 2 + 1.27,
          a.id + ' overlaps header ' + pin.label,
        );
      }
      for (const b of parts.slice(i + 1))
        assert.ok(
          Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2,
          a.id + ' overlaps ' + b.id,
        );
      for (const label of tangInk(board)) {
        const along = label.size * label.text.length * 0.61;
        const w = label.angle ? label.size : along,
          d = label.angle ? along : label.size;
        assert.ok(
          Math.abs(a.x - label.x) >= (a.w + w) / 2 || Math.abs(a.z - label.z) >= (a.d + d) / 2,
          a.id + ' covers ' + label.text,
        );
      }
    }
  });

  test(board + ' builds identifiable hardware, pressable keys and independent LEDs', (context) => {
    const { model, ink } = visual(context, board);
    const { group } = model;
    assert.ok(ink.includes(boards[board].name.toUpperCase()));
    assert.ok(!ink.includes('EN') && !ink.includes('BOOT'));
    assert.equal(model.ledPin, boards[board].leds[0]);
    for (const pin of model.pins) if (pin.label) assert.ok(ink.includes(pin.label), pin.label);
    for (const id of connectors) assert.ok(group.getObjectByName(id)?.children.length, id);
    const keys = ['s1', 's2'].map((id) => group.getObjectByName(id)!);
    for (const [i, cap] of keys.entries()) {
      assert.deepEqual(cap.userData.pick, { type: 'board-key', id: 'S' + (i + 1) });
      const rest = cap.position.y;
      model.setBoardKeys!([!i, !!i]);
      for (let frame = 1; frame <= 20; frame++) model.animate!(16 * frame);
      assert.ok(cap.position.y < rest - 0.5);
      assert.equal(keys[1 - i]!.position.y, rest);
      model.setBoardKeys!([]);
      for (let frame = 21; frame <= 40; frame++) model.animate!(16 * frame);
      assert.equal(cap.position.y, rest);
    }
    const lights: THREE.Sprite[] = [];
    group.traverse((child) => {
      if (child instanceof THREE.Sprite) lights.push(child);
    });
    if (board === 'tangnano1k' || board === 'tangnano') {
      assert.equal(lights.length, 1);
      for (const color of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1, 0.5, 0.2],
        [0, 0, 0],
      ]) {
        model.setBoardLeds!(color);
        assert.deepEqual(lights[0]!.material.color.toArray(), color);
        assert.equal(lights[0]!.visible, color.some(Boolean));
      }
    } else {
      assert.equal(lights.length, board === 'tangnano9k' ? 6 : 1);
      for (const [i] of lights.entries()) {
        const levels = lights.map((_, j) => Number(i === j));
        model.setBoardLeds!(levels);
        assert.deepEqual(
          lights.map((light) => light.visible),
          levels.map(Boolean),
        );
      }
    }
  });
}
