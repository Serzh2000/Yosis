import assert from 'node:assert/strict';
import test from 'node:test';
import type { ElkNode, ElkPoint } from 'elkjs/lib/elk-api.js';
import { buildGraph, type GraphEdge, type GraphPort } from '../src/lib/netlist';
import { addBusConnectors, wiresToRoute } from '../src/lib/schematic-buses';
import { routeSchematic } from '../src/lib/schematic-routing';

type Wire = {
  points: [number, number][];
  width?: number;
  junctions?: ElkPoint[];
  repeat?: number;
};

test('a tri-state pad and its readback share a net without a visual loop', () => {
  const ports = {
    pad: { direction: 'inout' as const, bits: [4] },
    q: { direction: 'output' as const, bits: [4] },
  };
  const cells = {
    mux: {
      type: '$mux',
      attributes: {},
      parameters: {},
      port_directions: { Y: 'output' as const },
      connections: { Y: [4] },
    },
  };
  const graph = buildGraph(
    {
      creator: 'test',
      modules: { top: { attributes: {}, ports, cells, netnames: {} } },
    },
    'top',
  );
  const pins = new Map(graph.nodes.flatMap((n) => n.ports.map((p) => [p.id, p] as const)));
  const routes = wiresToRoute(graph.edges, pins);
  assert.equal(graph.edges.length, 3);
  assert.deepEqual(
    routes.map((r) => [r.source, r.target]),
    [
      ['cell:mux', 'port:pad'],
      ['cell:mux', 'port:q'],
    ],
  );
});

test('two bidirectional pins have one wire and preserve independent bus slices', () => {
  const pins = new Map<string, GraphPort>(
    ['pad', 'child', 'rx'].map((id) => [
      id,
      { id, name: id, direction: id === 'rx' ? 'input' : 'inout', bits: [2, 3] },
    ]),
  );
  const wire = (id: string, source: string, target: string, bits: number[]) => ({
    id,
    source,
    target,
    sourcePort: source,
    targetPort: target,
    bits,
    width: bits.length,
    label: '',
  });
  const routes = wiresToRoute(
    [
      wire('send', 'child', 'pad', [2, 3]),
      wire('receive', 'pad', 'child', [2, 3]),
      wire('low', 'pad', 'rx', [2]),
      wire('high', 'child', 'rx', [3]),
    ],
    pins,
  );
  assert.deepEqual(
    routes.map((r) => r.id),
    ['send', 'low', 'high'],
  );
});

function draw(wires: Wire[], children: ElkNode[] = []) {
  const edges = new Map<string, GraphEdge>();
  const ports = new Map<string, GraphPort>();
  const layout: ElkNode = {
    id: 'root',
    children,
    edges: wires.map(({ points, width = 1, junctions, repeat }, i) => {
      const id = String(i);
      const sourcePort = 'out' + i;
      const targetPort = 'in' + i;
      const bits = Array.from({ length: repeat ?? width }, (_, bit) => (repeat ? 2 : bit + 2));
      ports.set(sourcePort, {
        id: sourcePort,
        name: 'Y',
        bits: repeat ? [2] : bits,
        direction: 'output',
      });
      ports.set(targetPort, { id: targetPort, name: 'D', bits, direction: 'input' });
      edges.set(id, {
        id,
        source: 'a',
        target: 'b',
        sourcePort,
        targetPort,
        bits,
        label: '',
        width: bits.length,
      });
      const line = points.map(([x, y]) => ({ x, y }));
      return {
        id,
        sources: [sourcePort],
        targets: [targetPort],
        junctionPoints: junctions,
        sections: [
          {
            id: 'line' + i,
            startPoint: line[0],
            endPoint: line.at(-1)!,
            bendPoints: line.slice(1, -1),
          },
        ],
      };
    }),
  };
  return routeSchematic(layout, edges, ports);
}

test('a crossing shifts the bus label without suggesting an electrical junction', () => {
  const wires: Wire[] = [
    {
      points: [
        [0, 100],
        [200, 100],
      ],
      width: 25,
    },
    {
      points: [
        [100, 20],
        [100, 180],
      ],
    },
  ];
  const { labels, junctions, routes } = draw(wires);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].text, '/25');
  assert.ok(Math.abs(labels[0].x - 100) > 18);
  assert.deepEqual(junctions, []);
  assert.deepEqual(routes[0].paths, ['M0,100 L200,100']);
  assert.deepEqual(draw(wires).labels, labels);
});

test('actual branches have a single junction marker and preserve bends and endpoints', () => {
  const junctions = [{ x: 75, y: 100 }];
  const plan = draw([
    {
      points: [
        [0, 100],
        [200, 100],
      ],
      junctions,
    },
    {
      points: [
        [0, 100],
        [75, 100],
        [75, 160],
        [200, 160],
      ],
      junctions,
    },
  ]);
  assert.deepEqual(plan.junctions, junctions);
  assert.deepEqual(plan.routes[1].paths, ['M0,100 L75,100 L75,160 L200,160']);
});

test('avoid nearby bodies and prefer a replication label over a redundant width', () => {
  const plan = draw(
    [
      {
        points: [
          [0, 100],
          [100, 100],
        ],
        repeat: 6,
      },
      {
        points: [
          [0, 142],
          [100, 142],
        ],
        width: 8,
      },
    ],
    [{ id: 'obstacle', x: 0, y: 50, width: 100, height: 40 }],
  );
  assert.deepEqual(
    plan.labels.map(({ text }) => text),
    ['×6', '/8'],
  );
  assert.ok(plan.labels[0].y > 100);
  assert.ok(plan.labels[1].y > 142);
  assert.equal(plan.routes[0].tap?.label, 'Y → D[5:0] (×6)');
});

test('vertical runs can take an annotation and cramped wires retain their tooltip only', () => {
  const { labels, routes } = draw([
    {
      points: [
        [50, 20],
        [50, 160],
      ],
      width: 16,
    },
    {
      points: [
        [200, 60],
        [208, 60],
      ],
      repeat: 4,
    },
  ]);
  assert.deepEqual(
    labels.map((l) => l.text),
    ['/16'],
  );
  assert.notEqual(labels[0].x, 50);
  assert.equal(routes[1].tap?.repeat, 4);
});

test('splitters share a pin only for identical lanes, including non-zero ascending ranges', () => {
  const input = { direction: 'input' as const, bits: [2, 3, 4], upto: 1, offset: 4 };
  const out = (bits: number[]) => ({ direction: 'output' as const, bits });
  const ports = { d: input, a: out([3]), b: out([3]), high: out([4]), full: out([2, 3, 4]) };
  const net = buildGraph(
    { creator: 'test', modules: { top: { attributes: {}, ports, cells: {}, netnames: {} } } },
    'top',
  );
  const graph = addBusConnectors(net);
  assert.equal(net.edges.length, 4);
  assert.equal(graph.edges.length, 5);
  const split = graph.nodes.find((node) => node.kind === 'bus')!;
  assert.equal(split.ports.length, 4);
  assert.deepEqual(
    split.ports
      .slice(1)
      .map((port) => port.name)
      .sort(),
    ['d[4:6]', 'd[4]', 'd[5]'],
  );
  assert.equal(graph.edges[0].sourcePort, graph.edges[1].sourcePort);
  assert.notEqual(graph.edges[0].sourcePort, graph.edges[2].sourcePort);
  assert.equal(net.edges[0].sourcePort, 'port:d/p:d');
});

test('joining independent signals keeps each lane distinct, even after a split', () => {
  const ports = {
    a: { direction: 'input' as const, bits: [2, 3] },
    y: { direction: 'output' as const, bits: [2, '1', '0'] },
    z: { direction: 'output' as const, bits: [3, '1'] },
  };
  const net = buildGraph(
    { creator: 'test', modules: { top: { attributes: {}, ports, cells: {}, netnames: {} } } },
    'top',
  );
  const graph = addBusConnectors(net);
  const buses = graph.nodes.filter((node) => node.kind === 'bus');
  assert.equal(buses.length, 3);
  const join = buses.find((node) => node.name === 'y')!;
  assert.deepEqual(
    join.ports.map((p) => p.name),
    ['y', 'y[2:1]', 'y[0]'],
  );
  const branches = graph.edges.filter((e) => e.target === join.id);
  assert.equal(new Set(branches.map((e) => e.targetPort)).size, 2);
  assert.deepEqual(
    branches.map((e) => e.bits),
    [[2], ['1', '0']],
  );
  const pins = new Set(graph.nodes.flatMap((n) => n.ports.map((p) => p.id)));
  for (const edge of graph.edges) {
    assert.ok(pins.has(edge.sourcePort));
    assert.ok(pins.has(edge.targetPort));
  }
});
