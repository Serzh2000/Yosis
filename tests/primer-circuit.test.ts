import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, pinLocation, primerBoardIds, type PrimerBoardId } from '../shared/boards';
import { circuitExamplesFor } from '../shared/circuit-examples';
import {
  boardAssignments,
  circuitIssues,
  compileCircuit,
  emptyCircuit,
  libraryForBoard,
  newLibraryNode,
  parseCircuit,
  starterCircuit,
} from '../shared/schematic';
import type { Project } from '../shared/types';
import { syncBoardConstraints } from '../src/lib/circuit-board';
import { quickSuggestions } from '../src/lib/pin-hints';
import { readCst } from '../src/lib/pin-planner';

const project = (board: PrimerBoardId): Project => ({
  name: board,
  board,
  top: 'top',
  files: [{ name: 'top.v', content: 'module top; endmodule' }],
});

for (const board of primerBoardIds) {
  const profile = boards[board];
  test(
    board + ' compiles the visual button and LED with the right input and output polarity',
    () => {
      const doc = starterCircuit();
      const code = compileCircuit(doc, 'top', board);
      assert.equal(code.includes('wire __ys_pressed_s1 = ~s1;'), profile.buttonsActiveLow);
      const source = profile.buttonsActiveLow ? '__ys_pressed_s1' : 's1';
      assert.ok(
        code.includes('assign led0 = ' + (profile.ledsActiveLow ? '~' : '') + source + ';'),
        code,
      );
      const synced = syncBoardConstraints(project(board), null, doc);
      assert.deepEqual(synced.problems, []);
      assert.deepEqual(synced.assigned, [
        's1 → ' + profile.buttons[0],
        'led0 → ' + profile.leds[0],
      ]);
      const removed = syncBoardConstraints(synced.project, doc, emptyCircuit());
      assert.deepEqual(readCst(removed.project), []);
      const occupied = project(board);
      occupied.files.push({ name: 'pins.cst', content: `IO_LOC "custom" ${profile.leds[0]};` });
      const conflicted = syncBoardConstraints(occupied, emptyCircuit(), doc);
      assert.ok(
        conflicted.problems.some((msg) => msg.includes(profile.leds[0]) && msg.includes('custom')),
      );
    },
  );

  test(
    board + ' uses only existing parts and the correct frequency in every schematic example',
    () => {
      const entries = libraryForBoard(board);
      assert.ok(
        entries.some((e) => e.kind === 'clock27' && e.title.includes(String(profile.clockMHz))),
      );
      assert.equal(
        entries.some((e) => e.kind === 'ledbank'),
        profile.leds.length === 6,
      );
      const examples = circuitExamplesFor(board);
      assert.ok(examples.length >= 3);
      for (const example of examples) {
        const doc = example.build(board);
        assert.deepEqual(circuitIssues(doc, board), [], example.id);
        assert.doesNotThrow(() => compileCircuit(doc, 'top', board));
        const sync = syncBoardConstraints(project(board), null, doc);
        assert.deepEqual(sync.problems, [], example.id);
        const assignments = boardAssignments(doc, board);
        const pins = readCst(sync.project)
          .filter((d) => d.kind === 'IO_LOC')
          .map((d) => d.value);
        assert.deepEqual(
          pins,
          assignments.map((item) => pinLocation(board, item.pin)),
          example.id,
        );
        for (const node of doc.nodes) {
          if (node.kind === 'divider' || node.kind === 'debounce')
            assert.equal(node.params.clockHz, profile.clockMHz * 1_000_000);
          if (node.kind === 'clock27') assert.ok(pins.includes(profile.clock));
        }
        assert.deepEqual(
          readCst(syncBoardConstraints(sync.project, doc, emptyCircuit()).project),
          [],
        );
      }
    },
  );

  test(board + ' offers each physical button and keeps the selection on a save and reload', () => {
    const doc = emptyCircuit();
    const buttons = libraryForBoard(board).filter((e) => e.kind === 'button');
    assert.equal(buttons.length, profile.buttons.length);
    for (const [index, button] of buttons.entries()) {
      const node = newLibraryNode(doc, button.id, board);
      assert.equal(node.params.which, 's' + (index + 1));
      doc.nodes.push(node);
    }
    const loaded = parseCircuit(JSON.stringify(doc));
    assert.deepEqual(
      boardAssignments(loaded, board).map((a) => pinLocation(board, a.pin)),
      profile.buttons,
    );
    assert.deepEqual(
      quickSuggestions(
        buttons.map((e) => ({ name: e.id, direction: 'input' })),
        [],
        board,
      ).map((s) => pinLocation(board, s.pin)),
      profile.buttons,
    );
    doc.nodes.push(newLibraryNode(doc, 's1', board));
    assert.ok(
      circuitIssues(doc, board).some((issue) => issue.message.includes(profile.buttons[0])),
    );
  });
}

test('a five-button Dock schematic imported on a two-button board flags the unsupported button', () => {
  const doc = starterCircuit();
  const button = doc.nodes[0];
  button.params.which = 's5';
  assert.equal(circuitIssues(doc, 'tangprimer20k').length, 0);
  assert.ok(circuitIssues(doc, 'tangprimer25k').some((issue) => issue.message.includes('кнопку')));
  const sync = syncBoardConstraints(project('tangprimer25k'), null, doc);
  assert.equal(sync.problems.length, 1);
  assert.deepEqual(sync.assigned, ['led0 → E8']);
});
