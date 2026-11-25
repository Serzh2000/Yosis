import assert from 'node:assert/strict';
import test from 'node:test';
import {
  directionFits,
  saylinxConfigurationPins,
  saylinxDedicatedPins,
  saylinxResourceByPin,
  saylinxResources,
} from '../shared/saylinx-board';
import { readSaylinxConstraints, saylinxDemo, saylinxPins } from '../src/lib/saylinx';
import { assignSaylinxPin, checkSaylinxPins, releaseSaylinxPin } from '../src/lib/saylinx-pins';

const qsf = (project: typeof saylinxDemo) =>
  project.files.find((file) => file.name === 'board.qsf')!;

test('the catalog has unique pins and ids, none of them a configuration pin', () => {
  assert.equal(new Set(saylinxResources.map((item) => item.pin)).size, saylinxResources.length);
  assert.equal(new Set(saylinxResources.map((item) => item.id)).size, saylinxResources.length);
  for (const { pin } of saylinxResources) {
    assert.match(pin, /^[A-T]\d{1,2}$/);
    assert.equal(saylinxDedicatedPins[pin], undefined, pin);
  }
  assert.equal(saylinxResources.filter((item) => item.group === 'gpio0').length, 34);
  assert.equal(saylinxResources.filter((item) => item.group === 'gpio1').length, 34);
});

test('every pin of the demo is in the catalog under the same name', () => {
  for (const { pin, label } of saylinxPins) {
    const resource = saylinxResourceByPin(pin);
    assert.ok(resource, pin);
    assert.ok(resource.label === label || resource.label.endsWith(` ${label}`), resource.label);
  }
});

test('port and resource directions fit only in the sensible pairs', () => {
  assert.ok(directionFits('input', 'input') && directionFits('input', 'inout'));
  assert.ok(!directionFits('input', 'output') && !directionFits('output', 'input'));
  assert.ok(directionFits('inout', 'inout') && !directionFits('inout', 'output'));
});

test('the demo project has no pin problems', () => {
  assert.deepEqual(checkSaylinxPins(saylinxDemo), []);
});

test('assigning moves a port, replaces a taken pin and keeps comments', () => {
  const start = qsf(saylinxDemo);
  const first = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'T2');
  const text = first.files.find((file) => file.name === 'board.qsf')!.content;
  assert.match(text, /^# Saylinx PIAX301-V2/m);
  assert.match(text, /set_location_assignment PIN_T2 -to led\[0\]\n$/);
  assert.ok(!/PIN_E10 -to led\[0\]/.test(text));
  assert.equal(first.displaced, undefined);

  const second = assignSaylinxPin(first.files, 'led[1]', 'T2');
  assert.equal(second.displaced, 'led[0]');
  const { pins, issues } = readSaylinxConstraints(second.files);
  assert.deepEqual(issues, []);
  assert.equal(pins.filter((item) => item.pin === 'T2').length, 1);
  assert.ok(!pins.some((item) => item.signal === 'led[0]'));
  assert.equal(start.content.includes('PIN_E10 -to led[0]'), true, 'the input is not mutated');
});

test('releasing removes only that port, and a missing .qsf is created', () => {
  const released = releaseSaylinxPin(saylinxDemo.files, 'buzzer_n');
  const { pins } = readSaylinxConstraints(released);
  assert.ok(!pins.some((item) => item.signal === 'buzzer_n'));
  assert.equal(pins.length, saylinxPins.length - 1);
  const created = assignSaylinxPin(
    saylinxDemo.files.filter((file) => !file.name.endsWith('.qsf')),
    'clk',
    'E1',
  );
  assert.equal(
    created.files.find((file) => file.name === 'board.qsf')?.content,
    'set_location_assignment PIN_E1 -to clk\n',
  );
});

test('problems: wrong direction, configuration pins, unknown ports and unplaced ports', () => {
  const wrong = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'N13').files;
  let issues = checkSaylinxPins({ ...saylinxDemo, files: wrong });
  assert.ok(issues.some((item) => item.level === 'error' && item.signal === 'led[0]'));

  const dedicated = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'H4').files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: dedicated });
  assert.ok(issues.some((item) => item.level === 'error' && /TDI/.test(item.message)));

  const special = assignSaylinxPin(
    saylinxDemo.files,
    'led[0]',
    Object.keys(saylinxConfigurationPins)[0],
  ).files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: special });
  assert.ok(issues.some((item) => item.level === 'warning' && item.signal === 'led[0]'));

  const ghost = assignSaylinxPin(saylinxDemo.files, 'nothing', 'T2').files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: ghost });
  assert.ok(issues.some((item) => item.level === 'error' && item.signal === 'nothing'));

  const free = releaseSaylinxPin(saylinxDemo.files, 'clk');
  issues = checkSaylinxPins({ ...saylinxDemo, files: free });
  assert.ok(issues.some((item) => item.level === 'warning' && item.signal === 'clk'));
  void qsf;
});
