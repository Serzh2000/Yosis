import test from 'node:test';
import assert from 'node:assert/strict';
import type { VcdSignal, VcdTrace } from '../src/lib/vcd';
import { loadEnglish } from '../src/lib/i18n';
import { language, setLanguage } from '../shared/i18n';
import {
  clampWindow,
  exceedsTransitionLimit,
  formatWaveTime,
  formatWaveValue,
  initialWindow,
  panWindow,
  timeTicks,
  valueAt,
  visibleSegments,
  zoomWindow,
} from '../src/lib/waveform';

const signal: VcdSignal = {
  id: '!',
  name: 'count',
  width: 4,
  scope: ['tb', 'dut'],
  changes: [
    { time: 5, value: '0000' },
    { time: 10, value: '0010' },
    { time: 10, value: '0011' },
    { time: 20, value: '0111' },
  ],
};

test('the initial clock window stops reading after the second rising edge', () => {
  const trace: VcdTrace = {
    timescaleFs: 1_000_000,
    startTime: 0,
    endTime: 1000,
    warnings: [],
    signals: [
      {
        ...signal,
        name: 'clk',
        width: 1,
        changes: [
          { time: 0, value: '0' },
          { time: 2, value: '1' },
          { time: 7, value: '0' },
          { time: 12, value: '1' },
          {
            time: 17,
            get value(): string {
              return assert.fail('unused tail of the clock was read');
            },
          },
        ],
      },
    ],
  };
  assert.deepEqual(initialWindow(trace), { start: 0, end: 320 });
});

test('fractional cursor and ruler labels use the active language', async (context) => {
  await loadEnglish();
  const previous = language();
  context.after(() => setLanguage(previous));
  const span = 5_000;
  const ticks = timeTicks({ start: 0, end: span }, 1100);
  assert.equal(ticks[3], 1500);
  for (const [lang, value] of [
    ['ru', '1,5 нс'],
    ['en', '1.5 ns'],
  ] as const) {
    setLanguage(lang);
    assert.equal(formatWaveTime(1500, 1000, span), value);
    assert.equal(formatWaveTime(ticks[3], 1000, span, ticks[1] - ticks[0]), value);
  }
});

test('cursor values use the last assignment at a timestamp and do not borrow a future value', () => {
  assert.equal(valueAt(signal, 0), 'xxxx');
  assert.equal(valueAt(signal, 5), '0000');
  assert.equal(valueAt(signal, 9.99), '0000');
  assert.equal(valueAt(signal, 10), '0011');
  assert.equal(valueAt(signal, 100), '0111');
});

test('clipped waveform begins with the value inherited from outside the visible window', () => {
  assert.deepEqual(visibleSegments(signal, { start: 12, end: 25 }).segments, [
    { start: 12, end: 20, value: '0011' },
    { start: 20, end: 25, value: '0111' },
  ]);
  assert.deepEqual(visibleSegments(signal, { start: 0, end: 10 }).segments, [
    { start: 0, end: 5, value: 'xxxx' },
    { start: 5, end: 10, value: '0000' },
  ]);
});

test('dense transitions report a rendering limit rather than displaying a sampled waveform', () => {
  const limited = visibleSegments(signal, { start: 0, end: 25 }, 2);
  assert.equal(limited.truncated, true);
  assert.deepEqual(limited.segments, []);
});

test('a transition at the right edge does not exhaust the visible transition limit', () => {
  const dense = {
    ...signal,
    width: 1,
    changes: Array.from({ length: 2002 }, (_, time) => ({ time, value: String(time % 2) })),
  };
  const window = { start: 0, end: 2001 };
  const drawn = visibleSegments(dense, window);
  assert.equal(drawn.truncated, false);
  assert.equal(drawn.segments.length, 2001);
  assert.deepEqual(drawn.segments.at(-1), { start: 2000, end: 2001, value: '0' });
  assert.equal(exceedsTransitionLimit(dense, window), false);
  assert.equal(valueAt(dense, window.end), '1');
  assert.equal(visibleSegments(dense, { ...window, end: 2001.1 }).truncated, true);
  assert.equal(exceedsTransitionLimit(dense, { ...window, end: 2001.1 }), true);
});

test('the density check reads only timestamps and agrees with the rendered window limits', () => {
  const changes = Array.from({ length: 1001 }, (_, time) => ({
    time,
    get value(): string {
      throw new Error('Density checks should not read values or build segments');
    },
  }));
  const trace = { ...signal, changes };
  assert.equal(exceedsTransitionLimit(trace, { start: 0, end: 1000 }, 1000), false);
  assert.equal(exceedsTransitionLimit(trace, { start: -1, end: 1000 }, 1000), false);
  assert.equal(exceedsTransitionLimit(trace, { start: -1, end: 1000.1 }, 1000), true);
  assert.equal(exceedsTransitionLimit(trace, { start: 10, end: 10 }, 0), false);
});

test('wide buses retain integer precision and unknown values across radix changes', () => {
  assert.equal(formatWaveValue('1'.repeat(64), 64, 'dec'), '18446744073709551615');
  assert.equal(formatWaveValue('00000001', 8, 'hex'), '0x01');
  assert.equal(formatWaveValue('xxxx0001', 8, 'hex'), '0xX1');
  assert.equal(formatWaveValue('zzzz0001', 8, 'dec'), 'Z');
  assert.equal(formatWaveValue('x0z1', 4, 'bin'), '0bX0Z1');
  assert.equal(formatWaveValue('x', 1, 'hex'), 'X');
});

test('zoom preserves the position of the cursor until a domain boundary constrains it', () => {
  assert.deepEqual(zoomWindow({ start: 0, end: 100 }, { start: 0, end: 100 }, 0.5, 25), {
    start: 12.5,
    end: 62.5,
  });
  assert.deepEqual(clampWindow({ start: 95, end: 115 }, { start: 0, end: 100 }), {
    start: 80,
    end: 100,
  });
  assert.deepEqual(zoomWindow({ start: 12.5, end: 62.5 }, { start: 0, end: 100 }, 10, 25), {
    start: 0,
    end: 100,
  });
});

test('first view shows up to 32 clock periods and formats the declared VCD tick scale', () => {
  const trace: VcdTrace = {
    timescaleFs: 1e3,
    startTime: 0,
    endTime: 10000,
    warnings: [],
    signals: [
      {
        id: '#',
        name: 'clk',
        width: 1,
        scope: [],
        changes: [
          { time: 0, value: '0' },
          { time: 5, value: '1' },
          { time: 15, value: '1' },
        ],
      },
    ],
  };
  assert.deepEqual(initialWindow(trace), { start: 0, end: 320 });
  assert.equal(formatWaveTime(1000, 1e3, 10000), '1 нс');
});

test('panning keeps the original zoom at both edges and when returning from an edge', () => {
  const domain = { start: 5, end: 1005 };
  const original = { start: 100, end: 300 };
  assert.deepEqual(panWindow(original, domain, -100), { start: 5, end: 205 });
  assert.deepEqual(panWindow(original, domain, 1200), { start: 805, end: 1005 });
  assert.deepEqual(panWindow(original, domain, 123.5), { start: 123.5, end: 323.5 });
});

test('fractional pan rounding does not change the ruler step at a 1/2/5 boundary', () => {
  const spacing = (start: number, span: number) => {
    const ticks = timeTicks({ start, end: start + span }, 1100);
    assert.ok(ticks.length > 2);
    return ticks[1] - ticks[0];
  };
  for (const span of [100, 200, 500]) {
    assert.equal(spacing(0, span), span / 10);
    assert.equal(spacing(3.14, span + 1e-10), span / 10);
  }
  assert.equal(spacing(3.14, 201), 50, 'A real zoom change still selects the next readable step');
});

test('a short window far into a VCD has distinct in-bounds ticks and cursor times', () => {
  const start = 1_000_000_000_000;
  const end = start + 5;
  const ticks = timeTicks({ start, end }, 1100);
  assert.ok(ticks.length >= 5);
  assert.deepEqual(ticks, [...new Set(ticks)]);
  assert.ok(ticks.every((tick) => tick >= start && tick <= end));
  assert.equal(formatWaveTime(start, 1e6, 5), '1000000000000 нс');
  assert.equal(formatWaveTime(start + 1, 1e6, 5), '1000000000001 нс');
  assert.notEqual(formatWaveTime(start + 0.1, 1e6, 5), formatWaveTime(start + 0.2, 1e6, 5));
});
