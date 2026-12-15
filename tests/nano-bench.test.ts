import assert from 'node:assert/strict';
import test from 'node:test';
import { nanoBoardIds } from '../shared/boards';
import { liveOf } from '../src/components/lab/reference/live';
import { LabRuntime } from '../src/lib/lab/runtime';
import {
  LAB_LAYOUT_VERSION,
  validateLabBench,
  validateProjectBackup,
} from '../shared/project-backup';
import { resolveConnections, toProject } from '../src/components/lab/reference/bridge';
import { defaultBench, padHole, padName } from '../src/lib/lab/bench';
import { migrateLayout } from '../src/lib/lab/migrate';
import { boardNet, headerFor, padTerminal } from '../src/lib/lab/pads';
import { partPower, withSupply } from '../src/lib/lab/supply';
import { wireFpga } from '../src/lib/lab/wire-info';
import { tangStarter } from '../src/lib/tang-starter';

for (const [board, pin, voltage] of [
  ['tangnano9k', 86, 1.8],
  ['tangnano9k', 38, 3.3],
  ['tangnano4k', 27, 2.5],
] as const) {
  test(`${board} shows ${voltage} V on an output driven high at pin ${pin}`, () => {
    const layout = withSupply({
      board,
      parts: [{ uid: 'lamp', def: 'led', x: 400, y: 100, turn: 0, opts: {} }],
      wires: [{ id: 'out', from: 'lamp:A', to: 'board:' + pin }],
    });
    const runtime = new LabRuntime(
      {
        top: 'top',
        nets: 2,
        gates: [],
        dffs: [],
        ports: [{ name: 'out', direction: 'output', bits: [1], offset: 0, upto: false }],
      },
      {
        name: 'high',
        top: 'top',
        board,
        files: [{ name: 'board.cst', content: `IO_LOC "out" ${pin};` }],
      },
      layout,
    );
    const live = liveOf(runtime, layout);
    assert.equal(live.solution.values.get('lamp:A')?.voltage, voltage);
    assert.equal(live.solution.values.get('lamp:A')?.level, 1);
  });
}

for (const board of nanoBoardIds) {
  test(`${board} routes jumpers to every active header through the breadboard`, () => {
    const base = defaultBench(board);
    assert.equal(toProject(base).board, board);
    assert.equal(padHole(base.dock!, 'BL27', board), undefined);
    const nets = resolveConnections(base);
    assert.deepEqual(nets.shorts, []);
    const holes = new Set<string>();
    for (const pad of headerFor(board)) {
      const terminal = padTerminal(pad.fpga, board);
      const hole = padHole(base.dock!, padName(terminal), board);
      assert.ok(hole && !holes.has(hole), terminal);
      holes.add(hole);
      assert.ok(nets.terminalNets.get(hole)?.includes(boardNet(terminal, board)), terminal);
    }
    const pad = headerFor(board).find((p) => !p.rail)!;
    const hole = padHole(base.dock!, String(pad.fpga), board)!;
    const wire = { id: 'w1', from: 'lamp:A', to: hole };
    const layout = withSupply({
      ...base,
      parts: [...base.parts, { uid: 'lamp', def: 'led', x: 500, y: 100, turn: 0, opts: {} }],
      wires: [wire],
    });
    const connections = resolveConnections(layout);
    assert.equal(wireFpga(connections, wire), pad.fpga);
    const power = partPower(layout.parts, connections.wires, layout.board);
    assert.equal(power.volts.get('lamp'), 3.3);
    assert.equal(power.unpowered.size, 0);
  });
  test(`${board} round-trips the lab with the right board and dock`, () => {
    const project = tangStarter(board, 'verilog', true);
    const labBench = { ...defaultBench(board), version: LAB_LAYOUT_VERSION };
    const backup = validateProjectBackup(JSON.parse(JSON.stringify({ ...project, labBench })));
    assert.deepEqual(backup.labBench, labBench);
    assert.deepEqual(migrateLayout(backup.labBench, board), labBench);
    if (board === 'tangnano20k') assert.equal('board' in labBench, false);
    else {
      assert.equal(labBench.board, board);
      assert.equal(migrateLayout(labBench, 'tangnano20k'), null);
      assert.throws(
        () => validateProjectBackup({ ...project, board: 'tangnano20k', labBench }),
        /другой платы/,
      );
    }
  });
}

test('bench format refuses invalid hardware identifiers before layout or simulation', () => {
  for (const board of ['saylinx', 'unknown', '__proto__', null, {}]) {
    const layout = { ...defaultBench(), version: LAB_LAYOUT_VERSION, board };
    assert.throws(() => validateLabBench(layout));
    assert.equal(migrateLayout(layout), null);
  }
});

test('an old 20K bench or a hand-edited backup cannot connect to an internal LED on 9K', () => {
  const project = tangStarter('tangnano9k', 'verilog', true);
  const legacy = {
    ...defaultBench(),
    version: LAB_LAYOUT_VERSION,
    wires: [{ id: 'w1', from: 'board:15', to: 'lamp:A' }],
  };
  assert.throws(() => validateProjectBackup({ ...project, labBench: legacy }), /другой платы/);
  assert.equal(migrateLayout(legacy, 'tangnano9k'), null);
  const edited = {
    ...legacy,
    board: 'tangnano9k' as const,
    parts: [{ uid: 'lamp', def: 'led', x: 0, y: 0, turn: 0 as const, opts: {} }],
  };
  assert.throws(() => validateLabBench(edited), /недоступному контакту/);
  const nets = resolveConnections(edited);
  assert.deepEqual(nets.wires, []);
  assert.equal(nets.wireNets.has('w1'), false);
});
