import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSketch, splitColumns } from '../src/components/EntrySketch';
import { library } from '../shared/schematic';

test('waveform lines, tables and remarks of the library cards are told apart', () => {
  const parts = parseSketch([
    String.raw`CLK  _/‾\_/‾\_/‾\_`,
    String.raw`Q    ____/‾‾‾‾‾\_`,
    'Q повторяет D после фронта CLK',
    'A B │ Y',
    '0 1 │ 1',
  ]);
  assert.deepEqual(
    parts.map((part) => part.kind),
    ['waves', 'note', 'table'],
  );
  assert.equal(parts[0].kind === 'waves' && parts[0].rows.length, 2);
  assert.deepEqual(parts[2].kind === 'table' && splitColumns(parts[2].rows), [
    ['A', 'B', 'Y'],
    ['0', '1', '1'],
  ]);
});

test('every example of the library is drawn as something, none is left as raw art', () => {
  for (const entry of library)
    for (const part of entry.sketch ? parseSketch(entry.sketch) : [])
      if (part.kind === 'note') assert.doesNotMatch(part.text, /[_‾]{3,}/, entry.id);
});

test('the priority encoder table covers every four-bit pattern exactly once', () => {
  const sketch = library.find((entry) => entry.id === 'priority')!.sketch!;
  const part = parseSketch(sketch)[0];
  assert.equal(part.kind, 'table');
  const rows = splitColumns(part.rows).slice(1);
  for (let value = 0; value < 16; value++) {
    const bits = value.toString(2).padStart(4, '0');
    const matches = rows.filter(([mask]) =>
      [...mask].every((bit, index) => bit === 'x' || bit === bits[index]),
    );
    assert.equal(matches.length, 1, bits);
    assert.deepEqual(matches[0].slice(1), [
      String(value ? Math.floor(Math.log2(value)) : 0),
      value ? '1' : '0',
    ]);
  }
});

test('the D, T and two-stage synchronizer examples sample only on rising clock edges', () => {
  for (const id of ['dff', 'tff', 'sync2']) {
    const part = parseSketch(library.find((entry) => entry.id === id)!.sketch!)[0];
    assert.equal(part.kind, 'waves');
    const [clock, input, output] = part.rows.map((row) => row.wave);
    let q = false;
    let firstStage = false;
    for (let i = 0; i < clock.length; i++) {
      const before: boolean = q;
      if (clock[i] === '/') {
        const high = input[i] === '‾';
        q = id === 'tff' ? q !== high : id === 'sync2' ? firstStage : high;
        firstStage = high;
      }
      const expected: string = before === q ? (q ? '‾' : '_') : q ? '/' : '\\';
      assert.equal(output[i], expected, id + ' at step ' + i);
    }
  }
});
