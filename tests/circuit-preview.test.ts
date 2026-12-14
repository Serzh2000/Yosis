import assert from 'node:assert/strict';
import test from 'node:test';
import {
  previewChangeSpeed,
  previewDriveInput,
  previewInit,
  previewStep,
  previewValues,
} from '../shared/circuit-eval';
import { emptyCircuit } from '../shared/schematic';
import { append, wire } from './circuit-harness';

test('changing preview speed restarts elapsed divider and debounce ticks while preserving other state', () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  const button = append(doc, 'button', 's1');
  const divider = append(doc, 'divider', 'divided');
  const debounce = append(doc, 'debounce', 'debounced');
  const counter = append(doc, 'counter', 'count', { width: 4 });
  for (const receiver of [divider, debounce, counter]) wire(doc, clock, 'Y', receiver, 'CLK');
  wire(doc, button, 'Y', debounce, 'D');

  const fast = { fast: true };
  let state = previewDriveInput(doc, previewInit(doc), button.id, 1n, 1);
  for (let i = 0; i < 5; i++) state = previewStep(doc, state, clock.id);
  assert.equal(state[divider.id].cnt, 5n);
  assert.equal(state[debounce.id].cnt, 5n);
  state = previewChangeSpeed(doc, state, fast);
  assert.equal(state[divider.id].cnt, 0n);
  assert.equal(state[debounce.id].cnt, 0n);
  assert.equal(state[button.id].v, 1n);

  function tick(count: number) {
    for (let i = 0; i < count; i++) state = previewStep(doc, state, clock.id, fast);
    const values = previewValues(doc, state, fast);
    return [
      values.get(`${divider.id}.Y`),
      values.get(`${debounce.id}.Q`),
      values.get(`${counter.id}.Q`),
    ];
  }
  assert.deepEqual(tick(2), [1n, 0n, 7n]);
  assert.deepEqual(tick(1), [1n, 1n, 8n]);

  state = previewChangeSpeed(doc, state, { fast: false });
  const values = previewValues(doc, state);
  assert.equal(state[divider.id].cnt, 0n);
  assert.equal(values.get(`${divider.id}.Y`), 1n);
  assert.equal(values.get(`${debounce.id}.Q`), 1n);
});
