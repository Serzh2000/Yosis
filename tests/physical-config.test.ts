import test from 'node:test';
import assert from 'node:assert/strict';
import type { LabDesign } from '../shared/lab';
import type { Project } from '../shared/types';
import { pinTargets } from '../src/lib/lab/runtime';
import { applyPinEdit } from '../src/lib/pin-planner';
import {
  mergeConstraints,
  resolvePhysicalConfig,
  samePhysicalConfig,
  withActiveConstraints,
} from '../src/lib/physical-config';

const project: Project = {
  board: 'tangnano20k',
  name: 'Alternatives',
  top: 'top',
  files: [
    { name: 'one.cst', content: 'IO_LOC "y" 15;' },
    { name: 'top.v', content: 'module top(output y); assign y = 1; endmodule' },
    { name: 'two.cst', content: 'IO_LOC "y" 16;' },
  ],
};
const design: LabDesign = {
  top: 'top',
  nets: 2,
  gates: [],
  dffs: [],
  ports: [{ name: 'y', bits: [1], direction: 'output', offset: 0, upto: false }],
};

test('placement identity changes with the selected constraints or frequency alone', () => {
  const initial = resolvePhysicalConfig(project);
  assert.deepEqual(initial, { cstFile: 'one.cst', frequencyMHz: 27 });
  assert.equal(samePhysicalConfig(initial, { ...initial }), true);
  assert.equal(samePhysicalConfig(initial, { ...initial, frequencyMHz: 54 }), false);
  assert.equal(samePhysicalConfig(initial, { ...initial, cstFile: 'two.cst' }), false);
  assert.deepEqual(resolvePhysicalConfig(project, { cstFile: 'removed.cst', frequencyMHz: 54 }), {
    ...initial,
    frequencyMHz: 54,
  });
});

test('the bench uses a single pin map and writing it preserves alternate files and order', () => {
  const selected = withActiveConstraints(project, 'two.cst');
  assert.deepEqual([...pinTargets(design, project).keys()], [15]);
  assert.deepEqual([...pinTargets(design, selected).keys()], [16]);
  const edited = applyPinEdit(selected, [{ name: 'y', direction: 'output' }], {
    signal: 'y',
    pin: 17,
    file: 'two.cst',
    pull: 'NONE',
  });
  const next = mergeConstraints(project, edited);
  assert.deepEqual(
    next.files.map((f) => f.name),
    project.files.map((f) => f.name),
  );
  assert.deepEqual(next.files.slice(0, 2), project.files.slice(0, 2));
  assert.deepEqual([...pinTargets(design, withActiveConstraints(next, 'two.cst')).keys()], [17]);
  assert.deepEqual([...pinTargets(design, next).keys()], [15]);
});
