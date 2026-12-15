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
  assert.ok(result.design, result.error ?? JSON.stringify(result.diagnostics));
  const bench = initialLabLayout(project);
  assert.equal(bench.board, project.board);
  assert.ok(!bench.dock);
  return new LabRuntime(result.design, project, bench);
}

for (const [board, channels, limit] of [
  ['tangprimer20k', 6, '13_499_999'],
  ['tangprimer20klite', 2, '13_499_999'],
  ['tangprimer25k', 1, '24_999_999'],
  ['tangmega138k', 8, '24_999_999'],
  ['tangmega138kpro', 6, '24_999_999'],
  ['tangconsole138k', 5, '24_999_999'],
] as const) {
  test(`${board} runs the compiled blink starter with the diagram's LED polarity`, async () => {
    const project = tangStarter(board, 'verilog', true);
    const top = project.files.find((file) => file.name === 'top.v')!;
    // Four clock periods per transition keep this independent of simulator throughput.
    top.content = top.content.replace(`'d${limit}`, "'d3");
    const runtime = await run(project);
    assert.ok(runtime.hasClock);
    for (const [cycles, lit] of [
      [3, 0],
      [1, 1],
      [4, 0],
    ]) {
      assert.equal(runtime.advance(cycles, Infinity), cycles);
      runtime.advance(0, 0);
      assert.deepEqual(runtime.devices.get(BOARD_LEDS)?.view.b, Array(channels).fill(lit));
    }
  });

  test(`${board} routes S1 to the first LED in a compiled starter schematic`, async () => {
    const content = JSON.stringify(starterCircuit());
    const runtime = await run(
      assignSchematicPins(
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
      ),
    );
    const buttons = new ButtonHolds(runtime);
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
