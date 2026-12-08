import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCircuit } from '../shared/schematic';
import { schematicSolution } from '../src/learn/content/authored/build';
import { specs } from '../src/learn/content/authored/schematic-k';

// The chapter «Схема и код» quotes what Logra writes for a drawing and asks the learner to draw
// what a line of code says: the quotes must be what the compiler really writes, and the circuit
// of every lesson must say the line that the lesson reads.
const spec = (id: string) => specs.find((item) => item.id === id)!;
const generated = (id: string) => compileCircuit(schematicSolution(spec(id)), 'top');
const lines = (code: string) => code.split('\n').map((line) => line.trim());

test('the lines Logra is quoted writing are the lines it writes', () => {
  const quoted = spec('code-what-logra-writes').theory[0]!.code!;
  const written = lines(generated('code-read-first'));
  for (const line of lines(quoted)) assert.ok(written.includes(line), `not written: ${line}`);
  const reading = spec('code-what-logra-writes').theory[1]!.code!;
  const own = lines(generated('code-what-logra-writes'));
  for (const line of lines(reading)) assert.ok(own.includes(line), `not written: ${line}`);
});

test('the circuit of each reading lesson is the expression in its theory', () => {
  const expressions: Record<string, string[]> = {
    'code-read-first': ['assign n = ~a;', 'assign g = n & b;'],
    'code-read-select': ['assign g1 = a & b;', 'assign g2 = n & c;', 'assign o = g1 | g2;'],
  };
  for (const [id, expected] of Object.entries(expressions)) {
    const written = lines(generated(id));
    for (const line of expected) assert.ok(written.includes(line), `${id}: ${line}`);
  }
});
