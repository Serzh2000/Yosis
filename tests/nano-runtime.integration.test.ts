import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { LabManager } from '../server/lab';
import { starterCircuit } from '../shared/schematic';
import type { Project } from '../shared/types';
import { assignSchematicPins } from '../src/lib/circuit-board';
import { ButtonHolds } from '../src/lib/lab/button-holds';
import { BOARD_BUTTONS, BOARD_LEDS, initialLabLayout, LabRuntime } from '../src/lib/lab/runtime';
import { tangStarter } from '../src/lib/tang-starter';

const manager = new LabManager();
after(() => manager.close());

async function run(project: Project) {
  const result = await manager.compile('tester', project, new AbortController().signal);
  assert.equal(result.error, undefined, JSON.stringify(result.diagnostics));
  assert.ok(result.design);
  const bench = initialLabLayout(project);
  assert.equal(bench.board ?? 'tangnano20k', project.board);
  assert.ok(bench.dock);
  return new LabRuntime(result.design, project, bench);
}

for (const [board, channels] of [
  ['tangnano', 3],
  ['tangnano9k', 6],
  ['tangnano4k', 1],
  ['tangnano1k', 3],
  ['tangnano20k', 6],
] as const) {
  test(`${board} runs the generated Verilog blink on the default breadboard`, async () => {
    const project = tangStarter(board, 'verilog', true);
    // Preserve the HDL and .cst from the wizard, shortening the half-period to four clocks.
    const top = project.files.find((file) => file.name === 'top.v')!;
    const counter = board === 'tangnano' ? "24'd11_999_999" : "24'd13_499_999";
    assert.ok(top.content.includes(counter));
    top.content = top.content.replace(counter, "24'd3");
    const runtime = await run(project);
    assert.equal(runtime.hasClock, true);
    const leds = runtime.devices.get(BOARD_LEDS)!;
    assert.deepEqual(leds.view.b, Array(channels).fill(0));
    for (const [cycles, level] of [
      [3, 0],
      [1, 1],
      [4, 0],
    ]) {
      assert.equal(runtime.advance(cycles, Infinity), cycles);
      runtime.advance(0, 0); // Sample the final levels instead of the average across the frame.
      assert.deepEqual(leds.view.b, Array(channels).fill(level));
    }
    assert.equal(runtime.wiringConflict, false);
  });

  test(`${board} compiled button → LED schematic follows physical presses and releases`, async () => {
    const content = JSON.stringify(starterCircuit());
    const project = assignSchematicPins(
      {
        board,
        name: 'button',
        top: 'top',
        files: [
          { name: 'top.ysch', content },
          { name: 'board.cst', content: '' },
        ],
      },
      content,
    );
    const runtime = await run(project);
    const buttons = new ButtonHolds(runtime);
    assert.equal(runtime.hasClock, false);
    for (const pressed of [false, true, false]) {
      buttons.press(BOARD_BUTTONS, 0, pressed);
      runtime.advance(0, 0);
      assert.deepEqual(runtime.devices.get(BOARD_LEDS)?.view.b, [
        Number(pressed),
        ...Array(channels - 1).fill(0),
      ]);
      assert.equal(runtime.wiringConflict, false);
    }
  });
}
