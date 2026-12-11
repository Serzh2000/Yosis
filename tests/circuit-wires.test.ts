import assert from 'node:assert/strict';
import test from 'node:test';
import { circuitExamples } from '../shared/circuit-examples';
import {
  emptyCircuit,
  newLibraryNode,
  type CircuitDocument,
  type CircuitNode,
} from '../shared/schematic';
import {
  circuitGeometry,
  endpointPoint,
  routeCircuitWires,
  routeWire,
  type Point,
} from '../src/lib/circuit-geometry';

function segment(a: Point, b: Point) {
  assert.notEqual(a.x === b.x, a.y === b.y, 'non-empty orthogonal segment');
  const horizontal = a.y === b.y;
  const axis = horizontal ? 'x' : 'y';
  return {
    horizontal,
    fixed: horizontal ? a.y : a.x,
    lo: Math.min(a[axis], b[axis]),
    hi: Math.max(a[axis], b[axis]),
  };
}

function checkLayout(doc: CircuitDocument) {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const layout = routeCircuitWires(nodes, doc.wires);
  const tracks: (ReturnType<typeof segment> & { signal: string })[] = [];
  assert.equal(layout.paths.size, doc.wires.length);
  for (const wire of doc.wires) {
    const signal = `${wire.from.node}.${wire.from.pin}`;
    const a = endpointPoint(nodes, wire.from)!,
      b = endpointPoint(nodes, wire.to)!;
    const path = layout.paths.get(wire.id)!;
    assert.deepEqual(path[0], { x: a.x, y: a.y });
    assert.deepEqual(path.at(-1), { x: b.x, y: b.y });
    assert.ok((path[1].x - a.x) * a.dx + (path[1].y - a.y) * a.dy > 0, 'leave the source outward');
    assert.ok(
      (path.at(-2)!.x - b.x) * b.dx + (path.at(-2)!.y - b.y) * b.dy > 0,
      'enter from outside',
    );
    for (let i = 1; i < path.length; i++) {
      const run = segment(path[i - 1], path[i]);
      for (const other of tracks) {
        if (
          run.horizontal === other.horizontal &&
          run.fixed === other.fixed &&
          signal !== other.signal
        ) {
          assert.ok(run.hi < other.lo || other.hi < run.lo, `${signal} touches ${other.signal}`);
        }
      }
      for (const node of nodes.values()) {
        const { width, height } = circuitGeometry(node);
        const { horizontal, fixed, lo, hi } = run;
        const inside = horizontal
          ? fixed > node.y && fixed < node.y + height && lo < node.x + width && hi > node.x
          : fixed > node.x && fixed < node.x + width && lo < node.y + height && hi > node.y;
        assert.ok(!inside, `${wire.id} enters ${node.name}`);
      }
      tracks.push({ ...run, signal });
    }
  }
  for (const p of layout.junctions) {
    const directions = new Set<string>();
    const signals = new Set<string>();
    for (const { signal, fixed, horizontal, lo, hi } of tracks) {
      const along = horizontal ? p.x : p.y;
      if ((horizontal ? p.y : p.x) !== fixed || along < lo || along > hi) continue;
      signals.add(signal);
      if (lo < along) directions.add(horizontal ? 'left' : 'up');
      if (hi > along) directions.add(horizontal ? 'right' : 'down');
    }
    assert.equal(signals.size, 1, 'a junction never bridges independent signals');
    assert.ok(directions.size >= 3, 'a junction must have at least three arms');
  }
  return layout;
}

for (const example of circuitExamples)
  test(`designer routes ${example.id} around symbols and keeps independent signals apart`, () => {
    const doc = example.build();
    const original = structuredClone(doc);
    const layout = checkLayout(doc);
    assert.deepEqual(doc, original, 'routing leaves the document unchanged');
    assert.deepEqual(checkLayout(doc), layout);
    if (example.id === 'two-buttons-gates') assert.equal(layout.junctions.length, 4);
  });

function pair() {
  const doc = emptyCircuit();
  for (const x of [0, 300]) doc.nodes.push({ ...newLibraryNode(doc, 'not'), x, y: 0 });
  doc.wires.push({ id: 'w1', from: { node: 'n1', pin: 'Y' }, to: { node: 'n2', pin: 'A' } });
  return doc;
}

test('a third block moved across a wire changes its path and moving it back restores it', () => {
  const doc = pair();
  const obstacle = { ...newLibraryNode(doc, 'and'), x: 120, y: 130 };
  doc.nodes.push(obstacle);
  const first = checkLayout(doc);
  assert.equal(first.paths.get('w1')!.length, 2);
  const drag = { ...doc, nodes: [...doc.nodes.slice(0, 2), { ...obstacle, y: 0 }] };
  assert.ok(checkLayout(drag).paths.get('w1')!.length > 2);
  assert.deepEqual(checkLayout(doc), first);
});

test('dragging either end past rotated and mirrored blocks never sends a wire through its pins', () => {
  const doc = pair();
  const rotations: CircuitNode['rot'][] = [0, 90, 180, 270];
  for (const first of rotations)
    for (const second of rotations)
      for (const flip of [true, false])
        for (const [x, y] of [
          [-160, 0],
          [0, -150],
          [0, 150],
          [160, 0],
          [70, 10],
          [-150, 80],
        ]) {
          const nodes = [
            { ...doc.nodes[0], rot: first, flip },
            { ...doc.nodes[1], rot: second, x, y },
          ];
          checkLayout({ ...doc, nodes });
          const map = new Map(nodes.map((node) => [node.id, node]));
          const a = endpointPoint(map, doc.wires[0].from)!,
            b = endpointPoint(map, doc.wires[0].to)!;
          const path = routeWire(a, b);
          assert.ok((path[1].x - a.x) * a.dx + (path[1].y - a.y) * a.dy > 0);
          assert.ok((path.at(-2)!.x - b.x) * b.dx + (path.at(-2)!.y - b.y) * b.dy > 0);
        }
});

test('a crossing without a shared source has no junction', () => {
  const doc = pair();
  doc.nodes.push({ ...newLibraryNode(doc, 'not'), x: 150, y: -100, rot: 90 });
  doc.nodes.push({ ...newLibraryNode(doc, 'not'), x: 150, y: 100, rot: 90 });
  doc.wires.push({ id: 'w2', from: { node: 'n3', pin: 'Y' }, to: { node: 'n4', pin: 'A' } });
  const { paths, junctions } = checkLayout(doc);
  assert.equal(paths.get('w1')!.length, 2);
  assert.equal(paths.get('w2')!.length, 2);
  assert.deepEqual(junctions, []);
});

test('moving a group by a fractional offset translates the complete wiring without jumping', () => {
  const doc = circuitExamples.find((item) => item.id === 'two-buttons-gates')!.build();
  const layout = checkLayout(doc);
  const shift = (p: Point) => ({ x: p.x + 7.25, y: p.y - 3.5 });
  const moved = checkLayout({ ...doc, nodes: doc.nodes.map((n) => ({ ...n, ...shift(n) })) });
  for (const [id, points] of layout.paths) assert.deepEqual(moved.paths.get(id), points.map(shift));
  assert.deepEqual(moved.junctions, layout.junctions.map(shift));
});

test('neighbouring terminals retain separate tracks in a 20-unit channel', () => {
  const doc = circuitExamples.find((item) => item.id === 'debounced-toggle')!.build();
  const sync = doc.nodes.find((n) => n.name === 'sync')!;
  sync.x += 20;
  sync.rot = 180;
  checkLayout(doc);
});

test('a dense array of parallel connections avoids passing through the intervening gates', () => {
  const doc = emptyCircuit();
  for (let n = 0; n < 100; n++)
    doc.nodes.push({
      ...newLibraryNode(doc, 'not'),
      x: 180 * (n % 10),
      y: 100 * Math.floor(n / 10),
    });
  doc.wires = doc.nodes.slice(7).map((target, i) => ({
    id: `w${i + 1}`,
    from: { node: doc.nodes[i].id, pin: 'Y' },
    to: { node: target.id, pin: 'A' },
  }));
  assert.deepEqual(checkLayout(doc).junctions, []);
});

test('an unresolved endpoint does not create a phantom branch or hide valid wires', () => {
  const doc = pair();
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const expected = routeCircuitWires(nodes, doc.wires);
  doc.wires.push({ id: 'w2', from: { node: 'n1', pin: 'Y' }, to: { node: 'n2', pin: 'gone' } });
  assert.deepEqual(routeCircuitWires(nodes, doc.wires), expected);
});
