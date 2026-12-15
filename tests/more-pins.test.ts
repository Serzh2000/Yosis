import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, pinLocation, pinNumber, isMega, ledConnector, tangIoType } from '../shared/boards';
import { circuitExamplesFor } from '../shared/circuit-examples';
import {
  boardAssignments,
  circuitIssues,
  compileCircuit,
  emptyCircuit,
  libraryForBoard,
  newLibraryNode,
  parseCircuit,
} from '../shared/schematic';
import { syncBoardConstraints } from '../src/lib/circuit-board';
import { explainFunction, explainPad } from '../src/lib/pin-glossary';
import { quickSuggestions, applySuggestions } from '../src/lib/pin-hints';
import {
  assignedPins,
  pinPosition,
  plannerIssues,
  readCst,
  type PlannerSignal,
} from '../src/lib/pin-planner';
import { packagePinsFor } from '../src/lib/tang-pins';
import { tangStarter } from '../src/lib/tang-starter';
import pg484 from '../src/lib/tangmega138k-pins.json';
import fp676 from '../src/lib/tangmega138kpro-pins.json';
import qfn48 from '../src/lib/tangnano-pins.json';

for (const [board, database, count] of [
  ['tangnano', qfn48, 41],
  ['tangmega138k', pg484, 297],
  ['tangmega138kpro', fp676, 312],
  ['tangconsole138k', pg484, 297],
] as const) {
  const profile = boards[board];
  test(board + ' maps every contact to its physical address, I/O bank and glossary entry', () => {
    assert.equal(database.device, profile.device);
    assert.equal(database.package, profile.package);
    assert.equal(database.pins.length, count);
    const entries = new Map(database.pins.map((pin) => [pin.number, pin]));
    const pins = packagePinsFor(board);
    assert.equal(pins.length, profile.pinCount);
    const positions = new Set<string>();
    for (const pin of pins) {
      const db = entries.get(pin.number);
      assert.equal(profile.reserved[pin.number] === 'non-I/O', !db, pin.location);
      if (db && isMega(board))
        assert.equal(
          tangIoType(board, pin.location),
          [6, 7].includes(db.bank) ? 'LVCMOS15' : 'LVCMOS33',
        );
      assert.equal(pinNumber(board, pin.location.toLowerCase()), pin.number);
      assert.equal(pin.reserved, !db || Object.hasOwn(profile.reserved, pin.number));
      if (db) {
        assert.equal(pin.location, db.location);
        assert.equal(pin.io, db.io);
        assert.ok(explainPad(db.io), db.io);
        assert.equal(pin.bank, db.bank);
        assert.deepEqual(pin.functions, db.functions);
        for (const fn of db.functions)
          assert.doesNotMatch(explainFunction(fn).text, /^Специальная функция вывода/, fn);
        assert.equal(tangIoType(board, pin.number), tangIoType(board, pin.location));
      }
      const { x, y, side, pitch } = pinPosition(pin.number, board);
      if (isMega(board)) {
        assert.equal(side, 'grid');
        assert.ok(pitch && pitch >= 24 && x > 38 && x < 662 && y > 38 && y < 662);
      } else assert.notEqual(side, 'grid');
      positions.add([x, y].join(','));
    }
    assert.equal(positions.size, pins.length);
  });

  test(
    board + ' suggests the right channel for every LED and button and restores the CST addresses',
    () => {
      const signals: PlannerSignal[] = [
        { name: 'clk' + profile.clockMHz + 'm', direction: 'input' },
        ...profile.buttons.map((_, index) => ({
          name: 's' + (index + 1),
          direction: 'input' as const,
        })),
        ...profile.leds.map((_, index) => ({
          name: 'led[' + index + ']',
          direction: 'output' as const,
        })),
      ];
      const expected = [profile.clock, ...profile.buttons, ...profile.leds];
      const suggestions = quickSuggestions(signals, [], board);
      assert.deepEqual(
        suggestions.map((s) => pinLocation(board, s.pin)),
        expected,
      );
      const project = applySuggestions(
        tangStarter(board, 'verilog', false),
        signals,
        suggestions,
        'board.cst',
      );
      const cst = readCst(project);
      assert.deepEqual(
        assignedPins(cst, board).map((n) => pinLocation(board, n)),
        expected,
      );
      assert.deepEqual(plannerIssues(project, signals), []);
      const connector = ledConnector(board);
      if (connector)
        for (const location of profile.leds)
          assert.ok(
            packagePinsFor(board)[pinNumber(board, location) - 1].hint?.includes(connector),
          );
      if (board === 'tangnano')
        assert.deepEqual(
          quickSuggestions(
            ['r', 'g', 'b'].map((name) => ({ name, direction: 'output' })),
            [],
            board,
          ).map((s) => pinLocation(board, s.pin)),
          ['18', '16', '17'],
        );
    },
  );

  test(
    board +
      ' schematic examples respect button and LED polarity, available pins and oscillator frequency',
    () => {
      const catalog = libraryForBoard(board);
      assert.equal(
        catalog.filter((entry) => entry.kind === 'button').length,
        profile.buttons.length,
      );
      assert.equal(
        catalog.some((entry) => entry.kind === 'ledbank'),
        profile.leds.length >= 6,
      );
      const examples = circuitExamplesFor(board);
      assert.ok(examples.length >= 3);
      for (const example of examples) {
        const doc = example.build(board);
        assert.deepEqual(circuitIssues(doc, board), [], example.id);
        const code = compileCircuit(doc, 'top', board);
        if (example.id === 'button-led') {
          assert.match(code, /wire __ys_pressed_s1 = ~s1;/);
          assert.match(
            code,
            profile.ledsActiveLow
              ? /assign led0 = ~__ys_pressed_s1;/
              : /assign led0 = __ys_pressed_s1;/,
          );
        }
        const synced = syncBoardConstraints(tangStarter(board, 'verilog', false), null, doc);
        assert.deepEqual(synced.problems, [], example.id);
        assert.deepEqual(
          assignedPins(readCst(synced.project), board),
          boardAssignments(doc, board).map((a) => a.pin),
        );
        for (const node of doc.nodes)
          if (node.kind === 'divider' || node.kind === 'debounce')
            assert.equal(node.params.clockHz, profile.clockMHz * 1_000_000);
      }
    },
  );
}

test('138K Dock assigns LED6 and LED7 after a six-bit bank and keeps the bank width on reload', () => {
  const board = 'tangmega138k';
  const doc = emptyCircuit();
  for (const name of ['ledbank', 'led', 'led']) doc.nodes.push(newLibraryNode(doc, name, board));
  assert.deepEqual(
    doc.nodes.slice(1).map((n) => n.params.index),
    [6, 7],
  );
  assert.deepEqual(
    boardAssignments(parseCircuit(JSON.stringify(doc)), board).map((a) =>
      pinLocation(board, a.pin),
    ),
    boards[board].leds,
  );
});

test('the final BGA rows have unique two-letter names, including empty power rows', () => {
  assert.equal(pinLocation('tangmega138k', 484), 'AB22');
  assert.equal(pinLocation('tangmega138kpro', 676), 'AF26');
  assert.equal(pinNumber('tangmega138k', 'AA13'), 453);
  assert.equal(pinNumber('tangmega138kpro', 'AE16'), 640);
  const board = 'tangconsole138k';
  const project = tangStarter(board, 'verilog', false);
  project.files[1].content = 'IO_LOC "s1" ab13; IO_LOC "s2" AB13; IO_LOC "s3" AC1;';
  const issues = plannerIssues(
    project,
    ['s1', 's2', 's3'].map((name) => ({ name, direction: 'input' })),
  );
  assert.ok(issues.some((msg) => msg.includes('AB13') && msg.includes('конфликт')));
  assert.ok(issues.some((msg) => msg.includes('AC1') && msg.includes('PBGA484A')));
});
