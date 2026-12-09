import test from 'node:test';
import assert from 'node:assert/strict';
import { clampCanvas } from '../src/lib/canvas-view';

test('the drawing cannot be dragged out of the viewport', () => {
  const far = clampCanvas({ x: -5000, y: 4000, scale: 1 }, 800, 600);
  assert.ok(far.x <= 800 - 800 / 3 && far.x + 800 >= 800 / 3);
  assert.ok(far.y <= 600 - 200);
  assert.deepEqual(clampCanvas({ x: 10, y: 10, scale: 1 }, 800, 600), { x: 10, y: 10, scale: 1 });
});
