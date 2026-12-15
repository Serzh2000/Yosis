import test from 'node:test';
import assert from 'node:assert/strict';
import { boards, type NanoBoardId } from '../shared/boards';
import { defaultBench } from '../src/lib/lab/bench';
import {
  HEADER,
  boardNet,
  headerByFpga,
  headerByFpgaFor,
  headerFor,
  padLabel,
  padTerminal,
  terminalPad,
} from '../src/lib/lab/pads';
import { resolveConnections, toProject } from '../src/components/lab/reference/bridge';
import { allTerminals, mcuBoards } from '../src/components/lab/reference/shared/mcu';
import { solveCircuit } from '../src/components/lab/reference/shared/sim/circuit';
import {
  boardLayout,
  dockedHoles,
  dockLinks,
  dockShift,
  padOfHole,
  terminalSpots,
} from '../src/components/lab/reference/src/mcu/scene/layout';

// Printed labels from the Sipeed pinout cards, ordered from the USB end of each header.
const pinouts = {
  tangnano: {
    left: '15 5V 5V 23 19 24 22 21 20 18 17 16 34 33 32 31 30 29 28 27',
    right: '14 GND GND 3V3 3V3 13 9 8 5 46 10 11 45 44 43 42 41 40 39 38',
    rows: 'hc',
    count: 32,
  },
  tangnano9k: {
    left: '38 37 36 39 25 26 27 28 29 30 33 34 40 35 41 42 51 53 54 55 56 57 68 69',
    right: '63 86 85 84 83 82 81 80 79 77 76 75 74 73 72 71 70 5V 48 49 31 32 GND 3V3',
    rows: 'ib',
    count: 48,
  },
  tangnano4k: {
    left: '15 5V GND GND 1V8 2 33 8 9 16 13 17 18 19 20 21 22 23 27 28 29 30',
    right: '14 7 4 3 6 3V3 2V5 44 46 1 48 47 43 42 41 40 39 10 35 34 32 31',
    rows: 'hb',
    count: 32,
  },
  tangnano1k: {
    left: '13 5V 5V GND GND 47 45 46 11 9 10 24 23 22 18 17 16 15 27 28',
    right: '44 GND GND 3V3 3V3 BL27 BL26 BL23 40 41 38 39 42 35 34 20 19 29 30 31',
    rows: 'hc',
    count: 37,
  },
  tangnano20k: {
    left: '5V GND 75 80 42 41 56 54 51 48 55 49 86 79 GND 3V3 72 71 53 52',
    right: '73 74 76 85 77 15 16 27 28 26 25 29 30 31 17 20 19 18 3V3 GND',
    rows: 'hb',
    count: 40,
  },
} satisfies Record<NanoBoardId, { left: string; right: string; rows: string; count: number }>;

for (const board of Object.keys(pinouts) as NanoBoardId[]) {
  const expected = pinouts[board];
  test(`${board}: the pinout, physical pads and electrical terminals agree`, () => {
    const pads = headerFor(board);
    const pins = boardLayout(board).pins;
    assert.equal(pins.map((pin) => pin.label).join(' '), `${expected.left} ${expected.right}`);
    assert.equal(pads.length, expected.count);
    assert.equal(headerByFpgaFor(board).size, expected.count);
    const project = toProject({ board, parts: [], wires: [] });
    const terminals = allTerminals(project);
    assert.equal(terminals.length, expected.count);
    assert.equal(new Set(terminals).size, expected.count);
    assert.deepEqual(terminals, pins.map((pin) => pin.terminal).filter(Boolean));
    const { values } = solveCircuit(project, []);
    const supplies = { '5V': 5, '3V3': 3.3, GND: 0 };
    for (const [rail, volts] of Object.entries(supplies))
      assert.equal(values.get(`board:${rail}`)?.voltage, volts);
    for (const pad of pads) {
      const terminal = padTerminal(pad.fpga, board);
      assert.equal(terminalPad(terminal, board), pad);
      assert.equal(headerByFpgaFor(board).get(pad.fpga), pad);
      assert.equal(pins[pad.index + (pad.row === 'top' ? 0 : pins.length / 2)].terminal, terminal);
      assert.equal(boardNet(terminal, board), `board:${padLabel(pad)}`);
      if (pad.rail) {
        assert.equal(values.get(terminal)?.voltage, supplies[pad.rail]);
        assert.equal(values.get(terminal), values.get(`board:${pad.rail}`));
      } else {
        assert.ok(pad.fpga > 0 && pad.fpga <= boards[board].pinCount);
        assert.equal(boards[board].reserved[pad.fpga], undefined);
        assert.ok(mcuBoards[board].pins.some((pin) => pin.gpio === pad.fpga));
      }
    }
  });

  test(`${board}: all pins fit the breadboard and jumper rows a and j stay clear`, () => {
    const bench = defaultBench(board);
    const project = toProject(bench);
    const dock = project.dock!;
    const placed = boardLayout(board, dockShift(project));
    const spots = terminalSpots(project);
    const holes = dockedHoles(project);
    const links = new Map(dockLinks(project));
    const connections = resolveConnections(bench);
    assert.deepEqual(connections.shorts, []);
    assert.equal(holes.length, placed.pins.length);
    assert.equal(links.size, expected.count);
    assert.ok(!links.has(''));
    placed.pins.forEach((pin, i) => {
      const side = i < placed.pins.length / 2 ? 0 : 1;
      const column = dock.column + (i % (placed.pins.length / 2));
      const edge = `${dock.on}:${side ? 'a' : 'j'}${column}`;
      assert.equal(holes[i], `${dock.on}:${expected.rows[side]}${column}`);
      assert.ok(Math.abs(spots.get(holes[i])!.x - pin.x) < 1e-8);
      assert.ok(Math.abs(spots.get(holes[i])!.z - pin.z) < 1e-8);
      assert.ok(Math.abs(spots.get(edge)!.z - placed.center.z) > placed.depth / 2);
      const nets = connections.terminalNets.get(edge)!.filter((id) => id.startsWith('board:'));
      if (pin.terminal) {
        assert.equal(links.get(pin.terminal), holes[i]);
        assert.deepEqual(nets, [`board:${pin.label}`]);
        assert.equal(padOfHole(project, edge), pin.label);
      } else {
        assert.deepEqual(nets, []);
        assert.equal(padOfHole(project, edge), undefined);
        assert.equal(terminalPad(`board:${pin.label}`, board), undefined);
      }
    });
  });
}

test('a pin on another Nano or a debugger is not an alias for a missing FPGA contact', () => {
  assert.equal(HEADER, headerFor('tangnano20k'));
  assert.equal(headerByFpga, headerByFpgaFor('tangnano20k'));
  assert.equal(padTerminal(-15), 'board:GND@top-14');
  assert.equal(padTerminal(-119), 'board:3V3@bottom-18');
  assert.equal(padTerminal(-2, 'tangnano1k'), 'board:5V');
  assert.equal(padTerminal(-2), 'board:GND');
  assert.equal(terminalPad('board:GND@top-14', 'tangnano9k'), undefined);
  for (const pin of ['52', ...boards.tangnano9k.leds, ...boards.tangnano9k.buttons])
    assert.equal(terminalPad(`board:${pin}`, 'tangnano9k'), undefined);
  assert.equal(terminalPad('board:29', 'tangnano1k')?.index, 17);
  assert.equal(terminalPad('board:30', 'tangnano1k')?.index, 18);
});
