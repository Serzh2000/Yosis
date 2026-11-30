import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runYosys } from '@yowasp/yosys';
import type { YosysNetlist } from '../shared/types';

const read = (name: string) =>
  readFileSync(new URL('../textbook/' + name, import.meta.url), 'utf8');

for (const locale of ['', '-en']) {
  test(
    'the Verilog exercise points to a live counter with a synchronous reset' + locale,
    async () => {
      const chapter = read('tex' + locale + '/chapters/05_verilog.tex');
      const task = chapter.slice(
        chapter.lastIndexOf('\\begin{diybox}', chapter.indexOf('module cnt4')),
        chapter.indexOf('module cnt4'),
      );
      assert.match(task, /\\code\{cnt4\}/);
      assert.match(task, /Верхний модуль|Top module/);
      assert.match(task, /\\code\{reset\}/);
      assert.match(task, /\\code\{enable\}/);
      const source = /module cnt4\b[^]*?endmodule/.exec(chapter)![0];
      const result = await runYosys(
        ['-p', 'read_verilog cnt4.v; hierarchy -top cnt4; proc; opt; write_json cnt4.json'],
        { 'cnt4.v': source },
        { stdout: () => {}, stderr: () => {}, decodeASCII: true },
      );
      const json = result!['cnt4.json'];
      assert.ok(typeof json === 'string' || json instanceof Uint8Array);
      const netlist: YosysNetlist = JSON.parse(
        typeof json === 'string' ? json : new TextDecoder().decode(json),
      );
      const { ports, cells } = netlist.modules.cnt4;
      assert.equal(ports.cnt.direction, 'output');
      assert.equal(ports.cnt.bits.length, 4);
      const register = Object.values(cells).find(({ type }) => type.startsWith('$sdff'));
      assert.deepEqual(register?.connections.SRST, ports.reset.bits);
      assert.deepEqual(register?.connections.Q, ports.cnt.bits);
      assert.ok(Object.values(cells).some(({ type }) => type === '$add'));
    },
  );

  test('the I²C table counts only ordinary 7-bit addresses' + locale, () => {
    const chapter = read('tex' + locale + '/chapters/06a_uart.tex');
    const table = chapter.split('\\begin{tabularx}')[1].split('\\end{tabularx}')[0];
    assert.match(table, /112[^&]*\\code\{0x08\}--\\code\{0x77\}/);
    assert.match(chapter, /\\code\{0x00\}--\\code\{0x07\}[^]*?\\code\{0x78\}--\\code\{0x7F\}/);
  });

  test('the SDRAM answer uses the two-edge ACTIVE-to-READ spacing in the exercise' + locale, () => {
    const chapter = read('tex' + locale + '/chapters/08_sdram.tex');
    const answers = read('tex' + locale + '/chapters/a2_answers.tex');
    assert.match(chapter, /ACTIVE, NOP, READ, NOP, NOP, PRECHARGE/);
    assert.match(
      answers,
      locale
        ? /ACTIVE on edge~0, NOP on edge~1, READ on edge~2/
        : /ACTIVE на фронте~0, NOP на фронте~1, READ на фронте~2/,
    );
  });

  test('the SDRAM exercise and its answer allow 4096 refresh commands in 64 ms' + locale, () => {
    const chapter = read('tex' + locale + '/chapters/08_sdram.tex');
    const answers = read('tex' + locale + '/chapters/a2_answers.tex');
    const fields = chapter.split('addr = 0x000100}')[1].split('\n')[0];
    assert.deepEqual(
      [...fields.matchAll(/(ba|row|col) = (\w+)/g)].map((m) => [m[1], Number(m[2])]),
      [
        ['ba', 0],
        ['row', 1],
        ['col', 0],
      ],
    );
    const refresh = /\\rfloor = (\d+)/.exec(chapter);
    assert.ok(refresh);
    const cycles = Number(refresh[1]);
    assert.equal(cycles, Math.floor((0.064 * 100_000_000) / 4096));
    assert.match(chapter, /4096\\cdot 15(?:\{,\}|\.)62/);
    assert.match(answers, /\/4096=15(?:\{,\}|\.)625/);
    assert.match(answers, new RegExp(String(cycles)));
  });

  test(
    'the textbook debounce output remains live at classroom and board thresholds' + locale,
    async () => {
      const source = read('code' + locale + '/10_clocks/sync2ff.v');
      assert.match(source, /MTBF/);
      assert.doesNotMatch(source, /сюда она уже не доходит|does not reach this point/);
      for (const n of [4, 135_000]) {
        const outputs = await runYosys(
          [
            '-p',
            'read_verilog sync2ff.v; chparam -set N ' +
              n +
              ' debounce; synth -top debounce; write_json net.json',
          ],
          { 'sync2ff.v': source },
          { stdout: () => {}, stderr: () => {}, decodeASCII: true },
        );
        const json = outputs!['net.json'];
        assert.ok(typeof json === 'string' || json instanceof Uint8Array);
        const netlist: YosysNetlist = JSON.parse(
          typeof json === 'string' ? json : new TextDecoder().decode(json),
        );
        const module = netlist.modules.debounce;
        assert.equal(typeof module.ports.out.bits[0], 'number');
        assert.equal(module.netnames.cnt.bits.length, Math.ceil(Math.log2(n)));
      }
    },
  );

  test('the I²C exercise sends R/W before the ninth ACK clock' + locale, () => {
    const chapter = read('tex' + locale + '/chapters/06a_uart.tex');
    const exercise = chapter
      .split('\\stars{3}')
      .find((text) =>
        text.includes(locale ? 'send the 7 address bits' : 'передайте 7 бит адреса'),
      )!;
    assert.match(exercise, /R\/W.*(?:девятом такте|ninth clock pulse).*SDA.*SDA.*ACK/u);
  });

  test('the textbook PWM divider gives a two-second breathing cycle' + locale, () => {
    const source = read('code' + locale + '/06_pwm_breath/pwm_breath.v');
    const step = /STEP = ([\d_]+) \/ (\d+);/.exec(source)!;
    const clock = Number(step[1].replaceAll('_', ''));
    assert.equal(clock, 27_000_000);
    const clocksPerStep = Math.floor(clock / Number(step[2]));
    // The counter holds each endpoint for one step while the direction changes.
    assert.ok(Math.abs((512 * clocksPerStep) / clock - 2) < 0.001);
    const width = /\[(\d+):0\] step_cnt/.exec(source)!;
    assert.ok(clocksPerStep <= 2 ** (Number(width[1]) + 1));
  });
}

test('the SDRAM answer generator agrees with the published sources', () => {
  const generator = read('tools/tasks_ext.py');
  assert.match(generator, /\/4096=15\{,\}625/);
  assert.match(generator, /15,62~мкс \(1562 такта при 100~МГц\)/);
  assert.doesNotMatch(generator, /\/2048=31|3125 тактов/);
  assert.match(generator, /ACTIVE на фронте~0, NOP на фронте~1, READ на фронте~2/);
});
