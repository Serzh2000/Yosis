import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, tangBoardIds } from '../shared/boards';
import {
  boardAssignments,
  circuitProblems,
  compileCircuit,
  materializeCircuitProject,
  starterCircuit,
  newCircuitNode,
} from '../shared/schematic';
import { copyToTang } from '../src/lib/tang-copy';
import { tangStarter } from '../src/lib/tang-starter';
import { boardSupportsTab } from '../src/lib/studio-tabs';
import { readCst } from '../src/lib/pin-planner';
import { getProjectSnapshot } from '../src/lib/projects';
import type { Project } from '../shared/types';

const pins = (project: Project) =>
  readCst(project)
    .filter((cmd) => cmd.kind === 'IO_LOC')
    .map((cmd) => cmd.value);

test('20K to 9K transfers onboard LED and clock roles without retaining source identity or voltages', () => {
  const source = {
    ...tangStarter('tangnano20k', 'verilog', true),
    id: 'abc',
    origin: { exampleId: 'test', sourceHash: '0000000000000000', copyHash: '0000000000000000' },
  };
  const before = structuredClone(source);
  const { project, review } = copyToTang(source, 'tangnano9k', 'copy');
  assert.deepEqual(source, before);
  assert.equal(project.id, undefined);
  assert.equal(project.origin, undefined);
  assert.equal(project.board, 'tangnano9k');
  assert.deepEqual(review, []);
  assert.deepEqual(pins(project), ['52', '10', '11', '13', '14', '15', '16']);
  assert.equal(project.files[0].content, source.files[0].content);
  assert.match(project.files[1].content, /IO_PORT "led_n\[0\]" IO_TYPE=LVCMOS18/);
  assert.match(project.files[1].content, /IO_PORT "clk" IO_TYPE=LVCMOS33/);
  assert.notEqual(
    getProjectSnapshot(project),
    getProjectSnapshot({ ...project, board: 'tangnano20k' }),
  );
});

test('copy shows channels missing on smaller boards and never guesses between multiple CST files', () => {
  const source = tangStarter('tangnano9k', 'systemverilog', true);
  const result = copyToTang(source, 'tangnano4k', 'copy');
  assert.deepEqual(pins(result.project), ['45', '10']);
  assert.equal(result.review.length, 5);
  source.files.push({ name: 'alternative.cst', content: 'IO_LOC "clk" 4;' });
  assert.deepEqual(pins(copyToTang(source, 'tangnano1k', 'copy').project), []);
});

test('HDL inputs with changed polarity and external connector assignments need review', () => {
  const source: Project = {
    name: 'raw',
    board: 'tangnano20k',
    top: 'top',
    files: [
      { name: 'top.v', content: 'module top(input s1, output y); assign y = s1; endmodule' },
      { name: 'board.cst', content: 'IO_LOC "s1" 88; IO_LOC "y" 70;' },
    ],
  };
  const copy = copyToTang(source, 'tangnano9k', 'copy');
  assert.deepEqual(pins(copy.project), []);
  assert.deepEqual(copy.review, ['s1', 'y']);
  assert.throws(() => copyToTang({ ...source, board: 'saylinx' }, 'tangnano9k', 'copy'));
});

for (const id of tangBoardIds) {
  test(`${id} compiles a board button as pressed=1 and wires the matching physical pins`, () => {
    const circuit = starterCircuit();
    const hdl = compileCircuit(circuit, 'top', id);
    if (id === 'tangprimer25k') assert.match(hdl, /assign led0 = s1;/);
    else if (id === 'tangprimer20klite' || id === 'tangmega138k' || id === 'tangconsole138k')
      assert.match(hdl, /assign led0 = __ys_pressed_s1;/);
    else if (id === 'tangnano20k') assert.match(hdl, /assign led0 = ~s1;/);
    else {
      assert.match(hdl, /wire __ys_pressed_s1 = ~s1;/);
      assert.match(hdl, /assign led0 = ~__ys_pressed_s1;/);
    }
    const source: Project = {
      name: 'old',
      top: 'top',
      board: id === 'tangnano20k' ? 'tangnano9k' : 'tangnano20k',
      files: [{ name: 'top.ysch', content: JSON.stringify(circuit) }],
    };
    const { project } = copyToTang(source, id, 'copy');
    assert.equal(
      materializeCircuitProject(project).files.find((file) => file.name === 'top.v')?.content,
      hdl,
    );
    assert.deepEqual(pins(project), [boards[id].buttons[0], boards[id].leds[0]]);
    assert.equal(boardSupportsTab(id, 'chip'), true);
    assert.equal(boardSupportsTab(id, 'technology'), true);
    assert.equal(boardSupportsTab(id, 'virtual'), true);
  });
}

test('six-LED and out-of-bounds terminals cannot silently become pins of a smaller package', () => {
  const doc = starterCircuit();
  doc.nodes[1].params.index = 3;
  doc.nodes.push(newCircuitNode(doc, 'ledbank'));
  for (const id of ['tangnano4k', 'tangnano1k'] as const) {
    assert.equal(boardAssignments(doc, id).length, 1);
    assert.equal(
      circuitProblems(doc, id).filter((issue) => issue.message.includes(boards[id].name)).length,
      2,
    );
    assert.throws(() => compileCircuit(doc, 'top', id), /Tang Nano/);
  }
});
