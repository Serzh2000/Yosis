import assert from 'node:assert/strict';
import test from 'node:test';
import type { Bit, YosysModule } from '../shared/types';
import { buildGraph, type GraphEdge, type NetlistGraph } from '../src/lib/netlist';
import { addBusConnectors } from '../src/lib/schematic-buses';
import { getBusTapAnnotation, getHighlightedGraphItems } from '../src/lib/schematic-labels';

function graphFor(
  ports: YosysModule['ports'],
  cells: YosysModule['cells'] = {},
  maxEdges?: number,
) {
  return buildGraph(
    { creator: 'test', modules: { top: { attributes: {}, netnames: {}, ports, cells } } },
    'top',
    { maxEdges },
  );
}

const output = (bits: Bit[]) => ({ direction: 'output' as const, bits });
const literal = (word: string) => [...word].reverse();

function tap(graph: NetlistGraph, edge: GraphEdge) {
  const ports = graph.nodes.flatMap((node) => node.ports);
  return getBusTapAnnotation(
    edge,
    ports.find((port) => port.id === edge.sourcePort),
    ports.find((port) => port.id === edge.targetPort),
  );
}

test('blink shows a single 25-bit threshold and a scalar replicated onto six LED outputs', () => {
  const threshold = literal((13_500_000 - 1).toString(2).padStart(25, '0'));
  const counter = Array.from({ length: 25 }, (_, i) => i + 4);
  const graph = graphFor(
    {
      cnt: { direction: 'input', bits: counter },
      state: { direction: 'input', bits: [2] },
      led: output(Array(6).fill(3)),
    },
    {
      compare: {
        attributes: {},
        type: '$eq',
        parameters: {},
        port_directions: { A: 'input', B: 'input', Y: 'output' },
        connections: { A: counter, B: threshold, Y: [29] },
      },
      inv: {
        attributes: {},
        type: '$_NOT_',
        parameters: {},
        port_directions: { A: 'input', Y: 'output' },
        connections: { A: [2], Y: [3] },
      },
    },
  );
  const constants = graph.nodes.filter((node) => node.kind === 'constant');
  assert.equal(constants.length, 1);
  assert.equal(constants[0].name, '13\u202f499\u202f999');
  assert.deepEqual(constants[0].ports[0].bits, threshold);
  const inputs = graph.edges.filter((edge) => edge.targetPort === 'cell:compare/p:B');
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].width, 25);
  assert.deepEqual(inputs[0].bits, threshold);
  assert.equal(tap(graph, inputs[0]), null);
  const led = graph.edges.find((edge) => edge.target === 'port:led')!;
  assert.equal(led.width, 6);
  assert.equal(tap(graph, led)?.label, 'Y → led[5:0] (×6)');
  assert.equal(tap(graph, led)?.repeat, 6);
  assert.equal(tap(graph, led)?.short, '×6');
  assert.deepEqual(getHighlightedGraphItems(graph, [3]), {
    nodes: new Set(['port:led', 'cell:inv']),
    edges: new Set([led.id]),
  });
});

test('constant words share a driver only when value, width and unknown lanes agree', () => {
  const graph = graphFor({
    zero: output(['0']),
    zero2: output(['0', '0']),
    zero2b: output(['0', '0']),
    xz: output(literal('10xz')),
    zx: output(literal('10zx')),
    unknown: output(literal('xxxx')),
    wide: output(literal('1' + '0'.repeat(63) + '1')),
  });
  const constants = graph.nodes.filter((node) => node.kind === 'constant');
  assert.equal(constants.length, 6);
  assert.equal(graph.edges.length, 7);
  assert.equal(graph.edges[1].source, graph.edges[2].source);
  assert.notEqual(graph.edges[0].source, graph.edges[1].source);
  assert.deepEqual(
    constants.map((node) => node.name),
    ['0', '0', "4'b10XZ", "4'b10ZX", "4'bX", "65'h10000000000000001"],
  );
  for (const edge of graph.edges) {
    const driver = constants.find((node) => node.id === edge.source)!;
    assert.deepEqual(driver.ports[0].bits, edge.bits);
    assert.equal(tap(graph, edge), null);
  }
});

test('interleaved literals have one ordered branch and the exact destination indices', () => {
  const graph = graphFor({
    data: { direction: 'input', bits: [2, 3] },
    mixed: { ...output(['1', 2, '0', 3, '1']), offset: 4, upto: 1 },
  });
  assert.equal(graph.edges.length, 2);
  const word = graph.edges.find((edge) => edge.source === 'constant:101')!;
  assert.deepEqual(word.bits, ['1', '0', '1']);
  assert.equal(tap(graph, word)?.label, 'mixed{4,6,8}');
  assert.doesNotMatch(tap(graph, word)!.description, /один и тот же сигнал/);
  const data = graph.edges.find((edge) => edge.source === 'port:data')!;
  assert.equal(tap(graph, data)?.label, 'mixed{5,7}');
  assert.deepEqual(getHighlightedGraphItems(graph, [2]).edges, new Set([data.id]));
});

test('a repeated input respects the declared range and a regular bus keeps its own width', () => {
  const graph = graphFor({
    flag: { direction: 'input', bits: [2] },
    value: { direction: 'input', bits: [3, 4] },
    flags: { ...output([2, 2, 2, 2]), offset: 4, upto: 1 },
    data: output([3, 4]),
  });
  assert.equal(tap(graph, graph.edges[0])?.label, 'flag → flags[4:7] (×4)');
  assert.equal(tap(graph, graph.edges[1]), null);
});

test('unconnected signals retain their own net IDs for selection', () => {
  const graph = graphFor({ a: output([2, 3]), b: output([4, 5]) });
  assert.equal(graph.nodes.filter((node) => node.kind === 'undriven').length, 2);
  const second = graph.edges.find((edge) => edge.target === 'port:b')!;
  assert.deepEqual(getHighlightedGraphItems(graph, [5]).nodes, new Set([second.source, 'port:b']));
});

test('the visual edge limit counts omitted buses and leaves no orphan constant nodes', () => {
  const graph = graphFor(
    { a: { direction: 'input', bits: [2] }, y: output([2, '0', '1', '0']) },
    {},
    1,
  );
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.hiddenEdges, 1);
  assert.equal(
    graph.nodes.some((node) => node.kind === 'constant'),
    false,
  );
});

test('a bidirectional SDA net and its internal driver reach the same bus pin', () => {
  // Like the I²C receiver shift register, both drivers of SDA are on one net.
  const net = graphFor(
    {
      sda: { direction: 'inout', bits: [26] },
      data: { direction: 'input', bits: [27, 28] },
      rx: output([26, 27, 28]),
    },
    {
      drive: {
        type: '$mux',
        attributes: {},
        parameters: {},
        port_directions: { Y: 'output' },
        connections: { Y: [26] },
      },
    },
  );
  const diagram = addBusConnectors(net);
  const join = diagram.nodes.find((node) => node.kind === 'bus' && node.name === 'rx')!;
  assert.deepEqual(
    join.ports.map((p) => p.name),
    ['rx', 'rx[2:1]', 'rx[0]'],
  );
  const wires = diagram.edges.filter((edge) => edge.targetPort === join.ports[2].id);
  assert.deepEqual(
    wires.map((edge) => edge.source),
    ['port:sda', 'cell:drive'],
  );
  assert.ok(wires.every((edge) => edge.width === 1 && edge.bits[0] === 26));
});

test('interleaved bus joins follow the most significant occupied lane, including ascending ranges', () => {
  const net = graphFor({
    a: { direction: 'input', bits: [2] },
    b: { direction: 'input', bits: [3] },
    mixed: { ...output(['1', 2, 3, 2, '1']), offset: 4, upto: 1 },
  });
  const diagram = addBusConnectors(net);
  const join = diagram.nodes.find((node) => node.kind === 'bus')!;
  assert.deepEqual(
    join.ports.slice(1).map((p) => [p.name, p.bits]),
    [
      ['mixed{4,8}', ['1', '1']],
      ['mixed{5,7}', [2, 2]],
      ['mixed[6]', [3]],
    ],
  );
});

test('all 216 three-lane combinations of two nets and 0/1/X/Z retain exact bit order', () => {
  const values = [2, 3, '0', '1', 'x', 'z'];
  const ports: YosysModule['ports'] = { data: { direction: 'input', bits: [2, 3] } };
  for (const a of values)
    for (const b of values) for (const c of values) ports[`out_${a}${b}${c}`] = output([a, b, c]);

  const net = graphFor(ports);
  const original = structuredClone(net);
  const diagram = addBusConnectors(net);
  assert.deepEqual(net, original, 'adding drawing-only connectors must not alter the netlist');
  const pins = new Map(
    diagram.nodes.flatMap((node) => node.ports.map((port) => [port.id, port.bits] as const)),
  );
  const wires = new Map(diagram.edges.map((edge) => [edge.id, edge.bits]));
  for (const edge of original.edges) assert.deepEqual(wires.get(edge.id), edge.bits);
  for (const edge of diagram.edges) {
    assert.deepEqual(pins.get(edge.sourcePort), edge.bits, edge.sourcePort);
    assert.deepEqual(pins.get(edge.targetPort), edge.bits, edge.targetPort);
  }
});
