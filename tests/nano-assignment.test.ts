import assert from 'node:assert/strict';
import test from 'node:test';
import type { LabDesign } from '../shared/lab';
import type { Project } from '../shared/types';
import { wireAssignment } from '../src/lib/lab/assign';
import { mergeConstraints, withActiveConstraints } from '../src/lib/physical-config';
import { readCst } from '../src/lib/pin-planner';

const project: Project = {
  name: 'GPIO',
  top: 'top',
  board: 'tangnano9k',
  files: [
    { name: 'top.v', content: 'module top(input a, output led, output [3:5] bus); endmodule' },
  ],
};
const design: LabDesign = {
  top: 'top',
  nets: 7,
  gates: [],
  dffs: [],
  ports: [
    { name: 'a', direction: 'input', bits: [2], offset: 0, upto: false },
    { name: 'led', direction: 'output', bits: [3], offset: 0, upto: false },
    { name: 'bus', direction: 'output', bits: [4, 5, 6], offset: 3, upto: true },
  ],
};

test('a lab wire cannot silently relocate a scalar already assigned as led[0]', () => {
  const alternative = { name: 'other.cst', content: 'IO_LOC "bus[3]" 38;' };
  const active = { name: 'active.cst', content: 'IO_LOC "led[0]" 10;\nIO_LOC "bus[4]" 11;' };
  const full = { ...project, files: [...project.files, alternative, active] };
  const choice = wireAssignment(withActiveConstraints(full, active.name), design, 38, 'in');
  assert.deepEqual(choice.signals, ['bus[5]', 'bus[3]']);
  assert.throws(() => choice.assign('led'));
  const edited = mergeConstraints(full, choice.assign('bus[5]'));
  assert.deepEqual(edited.files[1], alternative);
  assert.match(edited.files[2].content, /IO_LOC "led\[0\]" 10;/);
  assert.match(edited.files[2].content, /IO_LOC "bus\[5\]" 38;/);
});

test('a first assignment creates board.cst with the selected board’s voltage standard', () => {
  const choice = wireAssignment(project, design, 80, 'out');
  assert.deepEqual(choice.signals, ['a']);
  const edited = mergeConstraints(project, choice.assign('a'));
  assert.deepEqual(
    edited.files.map((file) => file.name),
    ['top.v', 'board.cst'],
  );
  const [location, options] = readCst(edited);
  assert.equal(location.signal, 'a');
  assert.equal(location.value, '80');
  assert.match(options.value, /IO_TYPE=LVCMOS18/);
  assert.deepEqual(wireAssignment(edited, design, 81, 'out').signals, []);
});
