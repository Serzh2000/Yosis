import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGraph } from '../src/lib/netlist';
import { getHighlightedGraphItems } from '../src/lib/schematic-labels';

test('wide buses highlight only intersecting graph items without searching the selected array', () => {
  const left = Array.from({ length: 4096 }, (_, index) => index + 2);
  const right = left.map((bit) => bit + left.length);
  const graph = buildGraph(
    {
      creator: 'test',
      modules: {
        top: {
          attributes: {},
          netnames: {},
          cells: {},
          ports: {
            a: { direction: 'input', bits: left },
            b: { direction: 'input', bits: right },
            y: { direction: 'output', bits: left },
            z: { direction: 'output', bits: right },
          },
        },
      },
    },
    'top',
  );
  const selected = right.slice();
  selected.includes = () => assert.fail('membership must use the selected-bit set');
  const matching = graph.edges.find((edge) => edge.bits[0] === right[0])!;
  assert.equal(graph.edges.length, 2);
  const highlighted = getHighlightedGraphItems(graph, selected);
  assert.deepEqual(highlighted.edges, new Set([matching.id]));
  assert.deepEqual(highlighted.nodes, new Set([matching.source, matching.target]));
  assert.deepEqual(getHighlightedGraphItems(graph, []), { edges: new Set(), nodes: new Set() });
});
