import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boards,
  pinLocation,
  pinNumber,
  primerBoardIds,
  tangIoType,
  type PrimerBoardId,
} from '../shared/boards';
import type { Project } from '../shared/types';
import { explainFunction, explainPad, explainPin } from '../src/lib/pin-glossary';
import {
  applySuggestions,
  ledBusPlan,
  pinDetails,
  quickSuggestions,
  suggestPinForSignal,
} from '../src/lib/pin-hints';
import {
  applyCstPinEdit,
  applyPinEdit,
  assignedPins,
  pinCompatibility,
  pinPosition,
  plannerIssues,
  readCst,
  readPinProperties,
  removeObsoletePinAssignment,
  type PlannerSignal,
} from '../src/lib/pin-planner';
import { packageLabel, packagePinsFor, pinName } from '../src/lib/tang-pins';
import pg256 from '../src/lib/tangprimer20k-pins.json';
import mg121 from '../src/lib/tangprimer25k-pins.json';

const signals: PlannerSignal[] = [
  { name: 'clk', direction: 'input' },
  { name: 's1', direction: 'input' },
  { name: 's2', direction: 'input' },
  { name: 'led', direction: 'output' },
];

function project(board: PrimerBoardId, cst?: string): Project {
  return {
    name: board,
    top: 'top',
    board,
    files: [
      {
        name: 'top.v',
        content: 'module top(input clk, input s1, input s2, output led); endmodule',
      },
      ...(cst ? [{ name: 'board.cst', content: cst }] : []),
    ],
  };
}

const expected = {
  tangprimer20k: {
    inputs: ['H11', 'T10', 'T3'],
    leds: ['C13', 'A13', 'N16', 'N14', 'L14', 'L16'],
    uart: ['M11', 'T13'],
  },
  tangprimer20klite: { inputs: ['H11', 'T10', 'T2'], leds: ['N16', 'N14'], uart: [] },
  tangprimer25k: { inputs: ['E2', 'H11', 'H10'], leds: ['E8'], uart: ['C3', 'B3'] },
};

for (const board of primerBoardIds) {
  const is25 = board === 'tangprimer25k';
  const rows = is25 ? 'ABCDEFGHJKL' : 'ABCDEFGHJKLMNPRT';
  const database = is25 ? mg121 : pg256;
  const { inputs, leds, uart } = expected[board];
  const pins = packagePinsFor(board);
  const ball = (name: string) => pins[pinNumber(board, name) - 1];
  const address = (entry: { pin: number }) => pinLocation(board, entry.pin);

  test(board + ' maps every BGA address, including gaps, in top view', () => {
    assert.equal(packageLabel(board), database.package);
    assert.equal(boards[board].device, database.device);
    assert.equal(pins.length, rows.length ** 2);
    assert.equal(pins.filter((pin) => pin.io).length, is25 ? 82 : 207);
    const contacts = new Map(database.pins.map((pin) => [pin.location, pin]));
    const positions = new Set<string>();
    for (const pin of pins) {
      const { number, location, functions, bank, io } = pin;
      assert.equal(
        location,
        rows[Math.floor((number - 1) / rows.length)] + String(1 + ((number - 1) % rows.length)),
      );
      assert.equal(pinNumber(board, location.toLowerCase()), number);
      assert.equal(pinLocation(board, number), location);
      const pad = contacts.get(location);
      assert.equal(io, pad?.io);
      assert.equal(bank, pad?.bank);
      assert.equal(pin.reserved, !io || Object.hasOwn(boards[board].reserved, number));
      if (io) {
        assert.ok(explainPad(io), io);
        assert.equal(
          tangIoType(board, number),
          !is25 && [4, 5, 6].includes(bank!) ? 'LVCMOS15' : 'LVCMOS33',
          location,
        );
        for (const fn of functions)
          assert.doesNotMatch(explainFunction(fn).text, /^Специальная функция вывода/, fn);
      }
      const { x, y, side, pitch } = pinPosition(number, board);
      assert.equal(side, 'grid');
      assert.ok(pitch && pitch >= 39 && x > 38 && x < 662 && y > 38 && y < 662);
      positions.add([x, y].join(','));
    }
    assert.equal(positions.size, pins.length);
    for (const bad of [
      '4',
      'I1',
      'O1',
      'ZZ',
      'A0',
      'A01',
      is25 ? 'L12' : 'T17',
      is25 ? 'M1' : 'U1',
    ]) {
      assert.ok(Number.isNaN(pinNumber(board, bad)), bad);
      const issues = plannerIssues(project(board, `IO_LOC "clk" ${bad};`), signals);
      assert.ok(
        issues.some((issue) => issue.includes(bad) && issue.includes(database.package)),
        bad,
      );
    }
  });

  test(
    board + ' suggests the board clock, buttons, LED and UART and writes physical names in CST',
    () => {
      const suggestions = quickSuggestions(signals, [], board);
      assert.deepEqual(suggestions.map(address), [...inputs, leds[0]]);
      for (const item of suggestions) assert.ok(item.reason.includes(address(item)));
      assert.equal(
        suggestPinForSignal({ name: is25 ? 'clk27' : 'clk50', direction: 'input' }, board),
        null,
      );
      assert.equal(
        suggestPinForSignal({ name: is25 ? 'clk50m' : 'clk27m', direction: 'input' }, board)?.pin,
        ball(inputs[0]).number,
      );
      const result = applySuggestions(project(board), signals, suggestions, 'board.cst');
      const directives = readCst(result);
      assert.deepEqual(
        directives.filter((d) => d.kind === 'IO_LOC').map((d) => d.value),
        [...inputs, leds[0]],
      );
      assert.deepEqual(
        directives.filter((d) => d.kind === 'CLOCK_LOC').map((d) => [d.signal, d.value]),
        [['clk', 'BUFG']],
      );
      assert.deepEqual(
        assignedPins(directives, board),
        suggestions.map((s) => s.pin),
      );
      assert.deepEqual(readPinProperties(directives, 's2'), {
        IO_TYPE: is25 ? 'LVCMOS33' : 'LVCMOS15',
        PULL_MODE: is25 ? 'DOWN' : 'UP',
      });
      assert.deepEqual(plannerIssues(result, signals), []);
      assert.deepEqual(quickSuggestions(signals, directives, board), []);
      assert.deepEqual(
        quickSuggestions(
          [
            { name: 'tx', direction: 'output' },
            { name: 'rx', direction: 'input' },
          ],
          [],
          board,
        ).map(address),
        uart,
      );
      const led = ball(leds[0]);
      assert.ok(pinName(board, led.number).startsWith(leds[0] + ' · LED0'));
      assert.deepEqual(pinDetails(led, directives).assignedTo, ['led']);
      assert.ok(pinCompatibility(signals[0], led)?.includes(led.location));
      assert.ok(pinCompatibility(signals[3], ball(inputs[0]))?.includes(inputs[0]));
      assert.match(led.label, board === 'tangprimer20k' ? /при 0/ : /при 1/);
      assert.match(led.hint ?? '', is25 ? /READY/ : board === 'tangprimer20k' ? /DONE/ : /J8/);
      const bus = leds.map((_, i): PlannerSignal => ({ name: `led[${i}]`, direction: 'output' }));
      assert.deepEqual(ledBusPlan(bus, [], board).map(address), is25 ? [] : leds);
      assert.deepEqual(ledBusPlan(bus, directives, board).map(address), leds.slice(1));
    },
  );

  test(
    board + ' edits a complete BGA address and preserves comments and unrelated constraints',
    () => {
      const [clk, s1, s2] = inputs;
      const original = project(
        board,
        `IO_LOC "old" /* ${s1} */ ${s1} /* ${s1} */;\r\nIO_LOC "clk" ${clk};`,
      );
      const moved = applyCstPinEdit(original, {
        signal: 'old',
        pin: ball(s2).number,
        file: 'board.cst',
      });
      assert.equal(
        moved.files[1].content,
        `IO_LOC "old" /* ${s1} */ ${s2} /* ${s1} */;\r\nIO_LOC "clk" ${clk};`,
      );
      const cleaned = removeObsoletePinAssignment(moved, signals, 'old', ball(s2).number);
      assert.deepEqual(assignedPins(readCst(cleaned), board), [ball(clk).number]);
      const edit = { signal: 's2', pin: ball(s1).number, file: 'board.cst', pull: 'NONE' as const };
      assert.throws(() => applyPinEdit(original, signals, edit), new RegExp(s1));
      assert.throws(
        () => applyCstPinEdit(original, { ...edit, signal: 'old', pin: ball(clk).number }),
        new RegExp(clk),
      );
      const duplicate = project(board, `IO_LOC "s1" ${s1}; IO_LOC "s2" ${s1.toLowerCase()};`);
      assert.ok(
        plannerIssues(duplicate, signals).some(
          (issue) => issue.includes(s1) && issue.includes('конфликт'),
        ),
      );
      const paired = project(board, `IO_LOC "s2" ${s2}, ${clk};`);
      assert.throws(() => applyPinEdit(paired, signals, edit), /Парное/);
      assert.throws(() => applyCstPinEdit(paired, edit), /Парное/);
      assert.ok(
        plannerIssues(project(board, `IO_LOC "s2" ${s2}, A0;`), signals).some((issue) =>
          issue.includes('A0'),
        ),
      );
    },
  );
}

test('Primer 25K reserves DONE and USB while READY is available for the LED', () => {
  const board = 'tangprimer25k';
  const pins = packagePinsFor(board);
  for (const location of ['D7', 'K6', 'L6']) {
    const pin = pins[pinNumber(board, location) - 1];
    assert.equal(pin.reserved, true);
    assert.throws(
      () =>
        applyPinEdit(project(board), signals, {
          signal: 'led',
          pin: pin.number,
          file: 'board.cst',
          pull: 'NONE',
        }),
      new RegExp(location),
    );
    const terms = explainPin(pin, pin.role);
    assert.equal(new Set(terms.map((item) => item.term)).size, terms.length);
  }
  assert.equal(pins[pinNumber(board, 'E8') - 1].reserved, false);
});
