import assert from 'node:assert/strict';
import test from 'node:test';
import { boards, pinLocation, pinNumber, primerBoardIds, tangIoType } from '../shared/boards';
import { headerFor, padLabel, padTerminal, terminalPad } from '../shared/tang-headers';
import {
  configurationFlags,
  dropUnconstrainedPads,
  reservedPinsUsed,
} from '../server/unconstrained';
import { findPrimitiveModules } from '../shared/gowin-primitives';
import { yosysResource } from './rtl-gowin-harness';
import { packagePinsFor } from '../src/lib/tang-pins';
import { tangStarter } from '../src/lib/tang-starter';
import { copyToTang } from '../src/lib/tang-copy';
import { resolvePhysicalConfig } from '../src/lib/physical-config';

for (const board of primerBoardIds) {
  const profile = boards[board];
  test(board + ' rejects each non-I/O ball and handles physical names on every lab header', () => {
    const pins = packagePinsFor(board);
    for (const pin of pins) {
      const addr = pin.location;
      assert.equal(pinLocation(board, pinNumber(board, addr.toLowerCase())), addr);
      const errors = reservedPinsUsed('IO_LOC "out" ' + addr.toLowerCase() + ';', board);
      if (!pin.io || pin.reserved) assert.equal(errors[0]?.pin, addr);
      else assert.deepEqual(errors, []);
      if (pin.io && board !== 'tangprimer25k')
        assert.equal(
          tangIoType(board, addr),
          [4, 5, 6].includes(pin.bank!) ? 'LVCMOS15' : 'LVCMOS33',
          addr,
        );
    }
    const bad = ['1', 'AA0', 'I1', '99', 'T17', 'H0', 'L1x'];
    for (const addr of bad)
      assert.equal(reservedPinsUsed('IO_LOC "out" ' + addr + ';', board).length, 1, addr);
    for (const pad of headerFor(board)) {
      const terminal = padTerminal(pad.fpga, board);
      assert.deepEqual(terminalPad(terminal, board), pad);
      assert.equal(terminal.split('@')[0], 'board:' + padLabel(pad, board));
      if (!pad.rail) assert.equal(pins[pad.fpga - 1].reserved, false, terminal);
    }
  });
  test(board + ' blink sets the nominal frequency and reclaims the appropriate shared pins', () => {
    const project = tangStarter(board, 'verilog', true);
    assert.equal(resolvePhysicalConfig(project).frequencyMHz, board === 'tangprimer25k' ? 50 : 27);
    assert.equal(
      resolvePhysicalConfig(project, { frequencyMHz: 44, cstFile: 'board.cst' }).frequencyMHz,
      44,
    );
    const flags = configurationFlags(project.files[1].content, board);
    assert.deepEqual(
      flags,
      board === 'tangprimer25k'
        ? ['--sspi_as_gpio', '--cpu_as_gpio', '--ready_as_gpio']
        : board === 'tangprimer20k'
          ? ['--done_as_gpio', '--ready_as_gpio']
          : [],
    );
    const button = 'IO_LOC "s1" ' + profile.buttons[0] + ';';
    if (board !== 'tangprimer25k')
      assert.deepEqual(configurationFlags(button, board), ['--sspi_as_gpio']);
  });
}
test('BGA constraints use bank voltage, accept lowercase and check both pins of a pair', () => {
  const board = 'tangprimer20k';
  const flat = JSON.stringify({ modules: { top: { ports: { S: { bits: [2] } }, cells: {} } } });
  const { cst } = dropUnconstrainedPads(flat, 'io_loc "S" d7;', 'top', board);
  assert.match(cst, /IO_LOC "S" D7;/);
  assert.match(cst, /IO_PORT "S" IO_TYPE=LVCMOS15;/);
  assert.equal(reservedPinsUsed('IO_LOC "S" T3, a6;', board)[0].role, 'JTAG TDI');
  assert.equal(reservedPinsUsed('IO_LOC "led" L6;', 'tangprimer25k')[0].role, 'USB D+');
});
test('raw HDL copies preserve the clock role and leave incompatible LED polarity for review', () => {
  const original = tangStarter('tangprimer20k', 'verilog', true);
  const { project, review, assigned } = copyToTang(original, 'tangprimer25k', 'copy');
  assert.deepEqual(assigned, ['clk → E2']);
  assert.equal(review.length, 6);
  assert.equal(project.files[0].content, original.files[0].content);
  assert.match(project.files[1].content, /IO_LOC "clk" E2/);
  assert.doesNotMatch(project.files[1].content, /led_n/);
});
test('Primer checks primitive names against the target Yosys library', async () => {
  const libs = new Map<string, Set<string>>();
  for (const family of ['gw2a', 'gw5a', 'gw1n']) {
    const names = new Set<string>();
    for (const file of ['gowin/cells_sim.v', 'gowin/cells_xtra_' + family + '.v'])
      for (const m of (await yosysResource(file)).matchAll(/^module\s+(\w+)/gm))
        if (!m[1].startsWith('__')) names.add(m[1]);
    libs.set(family, names);
  }
  const source = Array.from(
    new Set([...libs.values()].flatMap((set) => [...set])),
    (name) => 'module ' + name + '; endmodule',
  ).join('\n');
  for (const board of primerBoardIds)
    assert.deepEqual(
      new Set(
        findPrimitiveModules([{ name: 'top.v', content: source }], board).map((m) => m.module),
      ),
      libs.get(board === 'tangprimer25k' ? 'gw5a' : 'gw2a'),
    );
});
