import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCircuit, newLibraryNode } from '../shared/schematic';
import { moveNodes, pasteSelection, serializeSelection } from '../shared/circuit-edit';
import { circuitGeometry, type Point } from '../src/lib/circuit-geometry';
import { canvasPoint, zoomCanvas } from '../src/lib/canvas-view';
import {
  centerOf,
  fitCircuit,
  fits,
  freePosition,
  libraryPosition,
  nearestPin,
  visibleWorld,
  wireLabelPosition,
} from '../src/lib/circuit-placement';

test('fit centres a small off-origin circuit at the capped scale in the visible area', () => {
  const area = { x: 214, y: 8, width: 1100, height: 800 };
  for (const selected of [true, false]) {
    for (const bounds of [
      { x: 620, y: 330, width: 70, height: 60 },
      { x: -8000, y: -8000, width: 13000, height: 15000 },
    ]) {
      const fit = fitCircuit(area, bounds, selected);
      assert.ok(fit.scale <= (selected ? 2.5 : 1.6));
      assert.ok(fits(visibleWorld(fit, area), bounds));
      const center = canvasPoint(fit, centerOf(area));
      const expected = centerOf(bounds);
      assert.ok(Math.hypot(center.x - expected.x, center.y - expected.y) < 1e-8);
      assert.ok(zoomCanvas(fit, 1.25, centerOf(area)).scale <= fit.scale * 1.25);
    }
  }
});

test('new blocks use the free area in every direction before growing the sheet', () => {
  const area = { x: -540, y: 770, width: 510, height: 440 };
  const size = { width: 70, height: 60 };
  const occupied: (Point & typeof size)[] = [];
  for (let i = 0; i < 9; i++) {
    const node = { ...size, ...freePosition(size, occupied, area) };
    assert.ok(fits(area, node));
    assert.equal(Math.abs(node.x % 10) + Math.abs(node.y % 10), 0);
    assert.ok(
      !occupied.some(
        (other) => Math.abs(node.x - other.x) < 110 && Math.abs(node.y - other.y) < 110,
      ),
    );
    occupied.push(node);
  }
  const center = occupied[0];
  for (const key of ['x', 'y'] as const) {
    assert.ok(occupied.some((box) => box[key] < center[key]));
    assert.ok(occupied.some((box) => box[key] > center[key]));
  }
});

test('sources, logic and sinks prefer distinct columns in any insertion order after panning', () => {
  const area = { x: -1400, y: 790, width: 710, height: 400 };
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    const doc = emptyCircuit();
    const kinds = ['input', 'not', 'output'];
    const x: number[] = [];
    for (const index of order) {
      const node = newLibraryNode(doc, kinds[Number(index)]);
      const pos = libraryPosition(node, doc.nodes, area);
      x[Number(index)] = pos.x;
      doc.nodes.push({ ...node, ...pos });
    }
    assert.ok(x[0] < x[1] && x[1] < x[2]);
    assert.equal(new Set(doc.nodes.map((n) => n.y)).size, 1);
  }
});

test('consecutive inputs follow the top-to-bottom pin order when both rows are free', () => {
  const doc = emptyCircuit();
  const area = { x: 0, y: 0, width: 760, height: 580 };
  for (let i = 0; i < 2; i++) {
    const node = newLibraryNode(doc, 'input');
    doc.nodes.push({ ...node, ...libraryPosition(node, doc.nodes, area) });
  }
  assert.equal(doc.nodes[0].x, doc.nodes[1].x);
  assert.ok(doc.nodes[0].y < doc.nodes[1].y);
});

test('live values avoid nearby labels and are omitted if a readable label would cover a symbol', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  const obstacles = [{ x: 0, y: -40, width: 100, height: 38 }];
  assert.deepEqual(wireLabelPosition(line, '0xCAFE', obstacles), { x: 50, y: 14 });
  assert.equal(wireLabelPosition(line, '0x1234', obstacles), null);
  assert.equal(
    wireLabelPosition(
      [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
      ],
      '1',
      [],
    ),
    null,
  );
});

test('drag, arrows and paste preserve relative positions at all document limits', () => {
  const doc = emptyCircuit();
  doc.nodes.push({ ...newLibraryNode(doc, 'input'), x: 9800, y: -9990 });
  doc.nodes.push({ ...newLibraryNode(doc, 'output'), x: 9990, y: -9730 });
  const ids = doc.nodes.map((n) => n.id);
  const text = serializeSelection(doc, ids);
  for (const dx of [-20000, 500]) {
    for (const dy of [-600, 20000]) {
      const moved = moveNodes(doc, ids, dx, dy).nodes;
      const pasted = pasteSelection(emptyCircuit(), text, dx, dy).doc.nodes;
      for (const pair of [moved, pasted]) {
        assert.equal(pair[1].x - pair[0].x, 190);
        assert.equal(pair[1].y - pair[0].y, 260);
        assert.ok(pair.every((n) => Math.abs(n.x) <= 10000 && Math.abs(n.y) <= 10000));
      }
    }
  }
});

test('touch selects the closest rotated pin even when the hit circles overlap', () => {
  const gate = newLibraryNode(emptyCircuit(), 'and');
  for (const rot of [0, 90, 180, 270] as const) {
    const node = { ...gate, rot };
    for (const pin of circuitGeometry(node).pins) {
      const point = { x: node.x + pin.x + 3, y: node.y + pin.y - 2 };
      assert.deepEqual(nearestPin([node], point, 0.5, true), { node: node.id, pin: pin.name });
    }
    assert.equal(nearestPin([node], { x: 900, y: 900 }, 0.5, true), null);
  }
});
