import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runYosys } from '@yowasp/yosys';
import type { YosysNetlist } from '../shared/types';

const read = (name: string) =>
  readFileSync(new URL('../textbook/' + name, import.meta.url), 'utf8');

for (const locale of ['', '-en']) {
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
});
