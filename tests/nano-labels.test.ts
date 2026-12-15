import assert from 'node:assert/strict';
import test from 'node:test';
import { PinLabels, type LabelPin } from '../src/components/lab/reference/src/mcu/scene/pin-labels';

test('header labels stay outside the two rows and clear of LED bodies, even after rotation', () => {
  const pins: LabelPin[] = [
    ...[-1, 1].flatMap((z) =>
      Array.from({ length: 6 }, (_, i) => ({
        x: 20 + i * 22,
        y: 0,
        z,
        owner: 'board',
        text: String((z + 1) * 10 + i),
        rank: 1,
      })),
    ),
    { x: 64, y: 0, z: 0, owner: 'board-part', text: 'LED0', rank: 3, keepClear: true },
  ];
  for (const sign of [1, -1]) {
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const context = {
      setTransform() {},
      clearRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      fill() {},
      fillRect() {},
      measureText(text: string) {
        return { width: text.length * 6 };
      },
      roundRect(x: number, y: number, w: number, h: number) {
        assert.ok(x >= 0 && y >= 0 && x + w <= 160 && y + h <= 200);
        assert.ok(x + w < 55 || x > 73 || y + h < 92 || y > 108);
        for (const b of boxes)
          assert.ok(x + w < b.x || x > b.x + b.w || y + h < b.y || y > b.y + b.h);
        boxes.push({ x, y, w, h });
      },
      fillText(text: string, _x: number, y: number) {
        const pin = pins.find((p) => p.text === text)!;
        if (pin.owner === 'board') assert.ok((y - 100) * pin.z * sign > 35);
      },
    };
    PinLabels.prototype.draw.call(
      {
        canvas: { classList: { toggle() {} } },
        context,
        enabled: true,
        ratio: 1,
      } as unknown as PinLabels,
      pins,
      ({ x, z }) => ({ x, y: 100 + sign * z * 35 }),
      { width: 160, height: 200 },
      true,
      new Set(),
    );
    assert.equal(boxes.length, pins.length);
  }
});
