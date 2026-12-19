import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGraph } from '../src/lib/netlist';
import { addBusConnectors, clockBits, inlineConstants } from '../src/lib/schematic-buses';
import { getRtlSymbol } from '../src/components/RtlSymbol';
import type { YosysCell, YosysNetlist } from '../shared/types';

const cell = (
  type: string,
  directions: Record<string, 'input' | 'output'>,
  connections: YosysCell['connections'],
): YosysCell => ({
  type,
  attributes: {},
  parameters: {},
  port_directions: directions,
  connections,
});

function diagram(
  ports: YosysNetlist['modules'][string]['ports'],
  cells: Record<string, YosysCell> = {},
) {
  const net = buildGraph(
    { creator: 'test', modules: { top: { attributes: {}, ports, cells, netnames: {} } } },
    'top',
  );
  return { net, graph: inlineConstants(addBusConnectors(net)) };
}

const word = (value: number, width: number) =>
  Array.from({ length: width }, (_, i) => ((value >> i) & 1 ? '1' : '0'));

test('a literal is written at the pin it feeds: no block and no wire', () => {
  const a = [2, 3, 4, 5];
  const { net, graph } = diagram(
    { a: { direction: 'input', bits: a }, y: { direction: 'output', bits: [6] } },
    {
      eq: cell('$eq', { A: 'input', B: 'input', Y: 'output' }, { A: a, B: word(9, 4), Y: [6] }),
    },
  );
  assert.equal(net.nodes.filter((node) => node.kind === 'constant').length, 1);
  assert.equal(graph.nodes.filter((node) => node.kind === 'constant').length, 0);
  assert.equal(graph.edges.length, net.edges.length - 1);
  const compare = graph.nodes.find((node) => node.cellName === 'eq')!;
  assert.equal(compare.ports.find((port) => port.name === 'B')!.constant, '9');
  assert.equal(compare.ports.find((port) => port.name === 'A')!.constant, undefined);
  const symbol = getRtlSymbol(compare)!;
  assert.equal(symbol.ports.find((port) => port.name === 'B')!.label, 'B[3:0] = 9');
  assert.equal(symbol.label, '==');
  // The netlist graph the selection and the counters use is left as it was.
  assert.equal(net.nodes.find((node) => node.cellName === 'eq')!.ports[1].constant, undefined);
});

test('a literal that drives an output stays a block, so the output is not left open', () => {
  const { graph } = diagram({ y: { direction: 'output', bits: ['1'] } });
  assert.equal(graph.nodes.filter((node) => node.kind === 'constant').length, 1);
  assert.equal(graph.edges.length, 1);
});

test('one literal feeding a pin and an output keeps the block for the output only', () => {
  const { graph } = diagram(
    { a: { direction: 'input', bits: [2] }, tied: { direction: 'output', bits: ['1'] } },
    { and: cell('$and', { A: 'input', B: 'input', Y: 'output' }, { A: [2], B: ['1'], Y: [3] }) },
  );
  const constants = graph.nodes.filter((node) => node.kind === 'constant');
  assert.equal(constants.length, 1);
  assert.deepEqual(
    graph.edges.filter((edge) => edge.source === constants[0].id).map((edge) => edge.target),
    ['port:tied'],
  );
});

test('a literal lane of an assembled bus is written on its tap', () => {
  const { graph } = diagram({
    d: { direction: 'input', bits: [2, 3] },
    y: { direction: 'output', bits: [2, 3, '0', '0'] },
  });
  const join = graph.nodes.find((node) => node.kind === 'bus')!;
  assert.deepEqual(
    join.ports.slice(1).map((port) => [port.name, port.constant]),
    [
      ['y[3:2]', '0'],
      ['y[1:0]', undefined],
    ],
  );
  assert.equal(graph.nodes.filter((node) => node.kind === 'constant').length, 0);
});

test('only the nets that clock registers count as clocks', () => {
  const { net } = diagram(
    {
      clk: { direction: 'input', bits: [2] },
      d: { direction: 'input', bits: [3] },
      q: { direction: 'output', bits: [4] },
    },
    {
      ff: cell('$dff', { CLK: 'input', D: 'input', Q: 'output' }, { CLK: [2], D: [3], Q: [4] }),
      gate: cell('$_DFF_P_', { C: 'input', D: 'input', Q: 'output' }, { C: [2], D: [4], Q: [5] }),
      mux: cell('$and', { A: 'input', B: 'input', Y: 'output' }, { A: [3], B: [4], Y: [6] }),
    },
  );
  assert.deepEqual([...clockBits(net)], [2]);
});
