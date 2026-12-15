import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, isPrimer, tangBoardIds } from '../shared/boards';
import { findPrimitiveModules } from '../shared/gowin-primitives';
import { BuildManager } from '../server/builds';
import { checkBitstreamTarget, PhysicalManager } from '../server/physical';
import {
  dropUnconstrainedPads,
  reservedPinsUsed,
  usesConfigurationPins,
} from '../server/unconstrained';
import { programmingFixture } from './fixtures/gowin-bitstream';
import { yosysResource } from './rtl-gowin-harness';

test('every Tang profile can use its onboard LEDs, buttons and clock with the required SSPI mode', () => {
  for (const board of tangBoardIds) {
    const { clock, leds, buttons } = boards[board];
    const cst = [clock, ...leds, ...buttons].map((pin, i) => `IO_LOC "p${i}" ${pin};`).join('\n');
    assert.deepEqual(reservedPinsUsed(cst, board), [], board);
    assert.equal(
      usesConfigurationPins(cst, board),
      isPrimer(board) || board === 'tangmega138k',
      board,
    );
  }
  assert.equal(usesConfigurationPins('IO_LOC "a" 52;', 'tangnano20k'), true);
  assert.equal(usesConfigurationPins('IO_LOC "a" 52;', 'tangnano9k'), false);
  assert.equal(usesConfigurationPins('IO_LOC "a" 53;', 'tangnano9k'), true);
  assert.equal(usesConfigurationPins('IO_LOC "a" 6;', 'tangnano1k'), true);
  assert.equal(usesConfigurationPins('IO_LOC "a" 6;', 'tangnano4k'), false);
  assert.equal(reservedPinsUsed('IO_LOC "a" 10,9;', 'tangnano9k')[0].role, 'RECONFIG_N');
  assert.deepEqual(reservedPinsUsed('IO_LOC "a" 10,9;', 'tangnano1k'), []);
});

test('Mega supports two-letter rows, rejects reserved contacts on either half of a pair and preserves names', () => {
  const board = 'tangmega138kpro';
  const flat = JSON.stringify({
    modules: { top: { ports: { signal: { bits: [2] } }, cells: {} } },
  });
  const { cst } = dropUnconstrainedPads(flat, 'io_loc "signal" aa23;', 'top', board);
  assert.match(cst, /IO_LOC "signal" AA23;/);
  assert.match(cst, /IO_TYPE=LVCMOS33/);
  assert.deepEqual(reservedPinsUsed('IO_LOC "signal" AA23, AE16;', board), [
    { port: 'signal', pin: 'AE16', role: 'RECONFIG_N' },
  ]);
  for (const loc of ['I1', 'AF26', 'AB27', 'BA1', 'XYZ2', '721'])
    assert.equal(reservedPinsUsed('IO_LOC "in" ' + loc + ';', board).length, 1, loc);
});

test('placement rejects constraints copied from a larger package or a reserved pair before starting any tool', async () => {
  const builds = new BuildManager('unused');
  const manager = new PhysicalManager('unused', builds);
  try {
    const place = (pin: string) =>
      manager.create(
        {
          name: 'test',
          board: 'tangnano4k',
          top: 'top',
          files: [{ name: 'board.cst', content: `IO_LOC "led" ${pin};` }],
        },
        '',
        { cstFile: 'board.cst', frequencyMHz: 27 },
      );
    await assert.rejects(place('87'), /87 вне корпуса QFN48P/);
    await assert.rejects(place('10,9'), /9 \(flash HOLD\)/);
  } finally {
    await Promise.all([manager.close(), builds.close()]);
  }
});

test('IO defaults use the selected board bank while explicit IO types are preserved', () => {
  const flat = JSON.stringify({ modules: { top: { ports: { a: { bits: [1] } }, cells: {} } } });
  const cst = 'IO_LOC "a" 15;';
  assert.match(dropUnconstrainedPads(flat, cst, 'top', 'tangnano9k').cst, /IO_TYPE=LVCMOS18/);
  assert.match(dropUnconstrainedPads(flat, cst, 'top', 'tangnano20k').cst, /IO_TYPE=LVCMOS33/);
  assert.match(
    dropUnconstrainedPads(flat, 'IO_LOC "a" 28;', 'top', 'tangnano4k').cst,
    /IO_TYPE=LVCMOS25/,
  );
  assert.doesNotMatch(
    dropUnconstrainedPads(flat, cst + ' IO_PORT "a" IO_TYPE=LVCMOS18;', 'top', 'tangnano20k').cst,
    /LVCMOS33/,
  );
});

test('the GW1N collision check uses the modules shipped in the selected Yosys library', async () => {
  const names = new Set<string>();
  for (const file of ['gowin/cells_sim.v', 'gowin/cells_xtra_gw1n.v'])
    for (const match of (await yosysResource(file)).matchAll(/^module\s+(\w+)/gm))
      if (!match[1].startsWith('__')) names.add(match[1]);
  const candidates = [...names, 'OTP', 'SAMB', 'IOBUF_R', 'IDDR_MEM'];
  const files = [
    { name: 'top.v', content: candidates.map((name) => `module ${name}; endmodule`).join('\n') },
  ];
  assert.deepEqual(
    findPrimitiveModules(files, 'tangnano9k').map((hit) => hit.module),
    [...names],
  );
  assert.deepEqual(
    findPrimitiveModules([{ name: 'top.v', content: 'module FLASH64KZ; endmodule' }]),
    [],
  );
});

test('a 20K image is rejected for all GW1N models and a malformed ID is never accepted', () => {
  const bytes = Buffer.from(programmingFixture());
  assert.match(checkBitstreamTarget(bytes, 'tangnano20k'), /^[0-9a-f]{64}$/);
  for (const board of tangBoardIds.filter(
    (id) => boards[id].deviceId !== boards.tangnano20k.deviceId,
  ))
    assert.throws(() => checkBitstreamTarget(bytes, board), /Идентификатор/);
  assert.throws(() => checkBitstreamTarget(Buffer.from('invalid'), 'tangnano20k'), /Идентификатор/);
});
