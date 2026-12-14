import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { PARTS } from '../src/lib/lab/catalog';

test('every lab part has a WebP thumbnail in the public catalogue', () => {
  const folder = new URL('../public/lab-parts/', import.meta.url);
  const expected = PARTS.map(({ id }) => `${id}.webp`).sort();
  assert.deepEqual(
    readdirSync(folder)
      .filter((file) => file.endsWith('.webp'))
      .sort(),
    expected,
  );
  for (const file of expected) {
    const image = readFileSync(new URL(file, folder));
    assert.equal(image.toString('ascii', 0, 4), 'RIFF', file);
    assert.equal(image.toString('ascii', 8, 12), 'WEBP', file);
    assert.equal(image.readUInt32LE(4) + 8, image.length, file);
  }
});
