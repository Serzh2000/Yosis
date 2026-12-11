import test from 'node:test';
import assert from 'node:assert/strict';
import type { YosysCell, YosysModule, YosysNetlist } from '../shared/types';
import {
  buildGraph,
  getHierarchy,
  getLutTruthTable,
  getResources,
  getSourceLocations,
  resourceCategory,
} from '../src/lib/netlist';

function cell(type: string, overrides: Partial<YosysCell> = {}): YosysCell {
  return {
    type,
    parameters: {},
    attributes: {},
    port_directions: {},
    connections: {},
    ...overrides,
  };
}
function module(cells: YosysModule['cells'], overrides: Partial<YosysModule> = {}): YosysModule {
  return { attributes: {}, ports: {}, cells, netnames: {}, ...overrides };
}
function netlist(modules: YosysNetlist['modules']): YosysNetlist {
  return { creator: 'test', modules };
}

test('schematic labels index each visible net once and preserve alias preference and bit order', () => {
  let reads = 0;
  const named = (bits: number[], hide_name = 0) => ({
    hide_name,
    attributes: {},
    get bits() {
      reads++;
      return bits;
    },
  });
  const names = Object.fromEntries(
    Array.from({ length: 4096 }, (_, i) => ['spare' + i, named([1000 + i])]),
  );
  const design = netlist({
    top: module(
      {},
      {
        ports: {
          input: { direction: 'input', bits: [2, 3] },
          straight: { direction: 'output', bits: [2, 3] },
          reversed: { direction: 'output', bits: [3, 2] },
        },
        netnames: {
          ...names,
          hidden: named([2, 3], 1),
          bus: named([2, 3]),
          alias: named([2, 3]),
          reversed_bus: named([3, 2]),
        },
      },
    ),
  });
  const graph = buildGraph(design, 'top');
  assert.deepEqual(
    graph.edges.map(({ label }) => label),
    ['bus', 'reversed_bus'],
  );
  assert.equal(reads, 4099);
});

test('hierarchy reuses counts and child lists across instances of a large module', () => {
  let scans = 0;
  const elements = Object.fromEntries(
    Array.from({ length: 250 }, (_, i) => ['lut' + i, cell('LUT4')]),
  );
  const shared = new Proxy(elements, {
    ownKeys(target) {
      scans++;
      return Reflect.ownKeys(target);
    },
  });
  const instances = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => ['instance' + i, cell('unit')]),
  );
  const tree = getHierarchy(netlist({ top: module(instances), unit: module(shared) }), 'top');
  assert.equal(tree.children.length, 300);
  assert.equal(tree.resources.LUT, 75_000);
  assert.equal(tree.children[299].id, 'top/instance299');
  assert.equal(tree.children[299].resources.LUT, 250);
  assert.ok(scans <= 2, 'shared cell table scans: ' + scans);
});

test('LUT4 binary INIT implements (I0 & I1) | I2 and treats I0 as the address LSB', () => {
  const rows = getLutTruthTable(cell('LUT4', { parameters: { INIT: '1111100011111000' } }));
  assert.ok(rows);
  assert.equal(rows.length, 16);
  for (const row of rows) {
    const [a, b, c] = row.inputs;
    assert.equal(row.output, String((a & b) | c), `address ${row.index}`);
  }
  assert.deepEqual(rows[1].inputs, [1, 0, 0, 0]);
  assert.deepEqual(rows[8].inputs, [0, 0, 0, 1]);
});

test('LUT inspector handles internal $lut, numeric/hex INIT and explicit unknowns', () => {
  const internal = getLutTruthTable(
    cell('$lut', { parameters: { WIDTH: '00000010', LUT: '0110' } }),
  );
  assert.deepEqual(
    internal?.map((row) => row.output),
    ['0', '1', '1', '0'],
  );
  const numeric = getLutTruthTable(cell('LUT2', { parameters: { INIT: 6 } }));
  const hex = getLutTruthTable(cell('LUT2', { parameters: { INIT: "4'h6" } }));
  assert.deepEqual(numeric, internal);
  assert.deepEqual(hex, internal);
  assert.deepEqual(
    getLutTruthTable(cell('LUT2', { parameters: { INIT: 'xz10' } }))?.map((row) => row.output),
    ['0', '1', 'z', 'x'],
  );
  assert.deepEqual(
    getLutTruthTable(cell('LUT1'))?.map((row) => row.output),
    ['?', '?'],
  );
  assert.equal(getLutTruthTable(cell('DFF')), null);
});

test('resource totals expand each module instance without counting library implementation internals', () => {
  const design = netlist({
    top: module({ first: cell('unit'), second: cell('unit'), input: cell('IBUF') }),
    unit: module({ lut: cell('LUT3'), reg: cell('DFF'), blackbox: cell('DPB') }),
    LUT3: module({ implementation: cell('$and') }, { attributes: { blackbox: '00000001' } }),
    DFF: module({ implementation: cell('$dff') }, { attributes: { blackbox: 1 } }),
    DPB: module({ implementation: cell('$mem') }, { attributes: { blackbox: 1 } }),
  });
  assert.deepEqual(getResources(design, 'top'), {
    LUT: 2,
    FF: 2,
    ALU: 0,
    BRAM: 2,
    DSP: 0,
    IO: 1,
    other: 0,
    total: 7,
  });
  const hierarchy = getHierarchy(design, 'top');
  assert.deepEqual(
    hierarchy.children.map((item) => item.id),
    ['top/first', 'top/second'],
  );
  assert.equal(hierarchy.children[0].resources.total, 3);
  assert.equal(hierarchy.children[0].children.length, 0);
});

test('DSP and distributed memory categories reflect physical primitive families', () => {
  assert.equal(resourceCategory('ALU54D'), 'DSP');
  assert.equal(resourceCategory('ALU'), 'ALU');
  assert.equal(resourceCategory('MULT9X9'), 'DSP');
  assert.equal(resourceCategory('DPB'), 'BRAM');
  assert.equal(resourceCategory('SP'), 'BRAM');
  assert.equal(resourceCategory('RAM16S4'), 'other');
  assert.equal(resourceCategory('TBUF'), 'IO');
  for (const type of [
    '$dlatch',
    '$adlatch',
    '$dlatchsr',
    '$_DLATCH_P_',
    '$_DLATCH_NN0_',
    '$_DLATCHSR_PNP_',
    '$aldff',
    '$aldffe',
    '$ff',
    '$_FF_',
    '$sr',
  ]) {
    assert.equal(resourceCategory(type), 'FF', type);
  }
  assert.equal(resourceCategory('$unknown_dff'), 'other');
});

test('source locations preserve multiple mappings and Windows drive letters', () => {
  assert.deepEqual(
    getSourceLocations({ src: 'C:\\fpga\\logic.v:2.1-5.12|helper.v:9.3-9.8|helper.v:9.3-9.8' }),
    [
      { file: 'C:\\fpga\\logic.v', line: 2, endLine: 5 },
      { file: 'helper.v', line: 9, endLine: 9 },
    ],
  );
  assert.deepEqual(getSourceLocations({ src: 1 }), []);
});

test('graph connects bus ports, constants and output ports using signal bits', () => {
  const design = netlist({
    top: module(
      {
        logic: cell('$add', {
          port_directions: { A: 'input', B: 'input', Y: 'output' },
          connections: { A: [2, 3], B: ['0', '0'], Y: [4, 5] },
        }),
      },
      {
        ports: {
          a: { direction: 'input', bits: [2, 3] },
          y: { direction: 'output', bits: [4, 5] },
        },
        netnames: { a: { bits: [2, 3] }, y: { bits: [4, 5] } },
      },
    ),
  });
  const graph = buildGraph(design, 'top');
  assert.equal(graph.edges.length, 3);
  assert.deepEqual(
    graph.edges.map((edge) => [edge.source, edge.target, edge.width, edge.label]),
    [
      ['cell:logic', 'port:y', 2, 'y'],
      ['port:a', 'cell:logic', 2, 'a'],
      ['constant:00', 'cell:logic', 2, '2 бита'],
    ],
  );
  assert.ok(graph.nodes.find((node) => node.id === 'constant:00'));
});

test('bus fanout repeating a bit does not multiply its drivers', () => {
  const design = netlist({
    top: module({
      source: cell('SOURCE', { port_directions: { Y: 'output' }, connections: { Y: [2, 2] } }),
      target: cell('TARGET', { port_directions: { A: 'input' }, connections: { A: [2, 2] } }),
    }),
  });
  const graph = buildGraph(design, 'top');
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].width, 2);
});

test('capped graphs disclose omitted cells and include selected hidden cell without inventing undriven inputs', () => {
  const design = netlist({
    top: module({
      producer: cell('SOURCE', { port_directions: { Y: 'output' }, connections: { Y: [2] } }),
      consumer: cell('TARGET', { port_directions: { A: 'input' }, connections: { A: [2] } }),
    }),
  });
  const graph = buildGraph(design, 'top', { maxCells: 1, selectedCell: 'consumer' });
  assert.equal(graph.hiddenCells, 1);
  assert.ok(graph.nodes.find((node) => node.cellName === 'consumer'));
  assert.equal(
    graph.nodes.some((node) => node.kind === 'undriven'),
    false,
  );
  assert.equal(graph.edges.length, 0);
});

test('recursive module references terminate and hierarchy marks recursion', () => {
  const design = netlist({ top: module({ recursive: cell('top'), gate: cell('LUT1') }) });
  assert.equal(getResources(design, 'top').LUT, 1);
  assert.equal(getHierarchy(design, 'top').children[0].recursive, true);
});
