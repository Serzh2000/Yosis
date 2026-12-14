import assert from 'node:assert/strict';
import test from 'node:test';
import { simulationScenarioSnapshot } from '../shared/simulation-scenario';
import type { SimulationConfig } from '../shared/types';
import { reconcileSimulationSetup, simulationRoles } from '../src/lib/simulation-setup';
import type { BoardPort } from '../src/lib/virtual-board';

function inputs(widths: Record<string, number>): BoardPort[] {
  return Object.entries(widths).map(([name, width]) => ({ name, width, direction: 'input' }));
}

test('scenario comparisons use the precise configured times without accepting invalid draft edits', () => {
  const config: SimulationConfig = {
    clock: null,
    reset: null,
    resetActiveLow: false,
    resetCycles: 0,
    cycles: 2,
    periodNs: 1,
    inputs: { a: '0' },
    timedStimuli: [{ timeNs: 1.118, inputs: { a: '1' } }],
    expectations: [{ timeNs: 1.118, signal: 'y', value: '1' }],
  };
  const snapshot = simulationScenarioSnapshot(config);
  const addedPeriod = 0.118 + config.periodNs;
  assert.notEqual(addedPeriod, 1.118);
  assert.equal(
    simulationScenarioSnapshot({
      ...config,
      timedStimuli: [{ timeNs: addedPeriod, inputs: { a: '1' } }],
      expectations: [{ timeNs: addedPeriod, signal: 'y', value: '1' }],
    }),
    snapshot,
  );
  for (const timeNs of [1.119, 1.1181]) {
    assert.notEqual(
      simulationScenarioSnapshot({ ...config, timedStimuli: [{ timeNs, inputs: { a: '1' } }] }),
      snapshot,
    );
    assert.notEqual(
      simulationScenarioSnapshot({
        ...config,
        expectations: [{ timeNs, signal: 'y', value: '1' }],
      }),
      snapshot,
    );
  }
});

test('reconciling rebuilt RTL preserves valid manual inputs and replaces invalid clock and reset roles', () => {
  const previousPorts = inputs({ selected_clk: 1, rst_n: 1, payload: 4, removed: 1, stable: 2 });
  const ports = inputs({ selected_clk: 2, clk: 1, reset: 1, payload: 2, stable: 2, enabled: 1 });
  const setup = reconcileSimulationSetup(
    {
      clockChoice: 'selected_clk',
      resetChoice: 'rst_n',
      resetActiveLow: true,
      resetCycles: 3,
      sequence: {
        mode: 'manual',
        timeMode: 'cycles',
        cycles: 8,
        inputs: { payload: '0xF', stable: '0b11', removed: '1' },
        stimuli: [
          { cycle: 4, inputs: { payload: '0x2', removed: '0' } },
          { cycle: 5, inputs: { payload: '4' } },
        ],
      },
    },
    previousPorts,
    ports,
  );
  assert.deepEqual(simulationRoles(ports, setup), {
    clock: 'clk',
    reset: 'reset',
    resetActiveLow: false,
  });
  assert.equal(setup.resetCycles, 3);
  assert.deepEqual(setup.sequence, {
    mode: 'manual',
    timeMode: 'cycles',
    cycles: 8,
    inputs: { selected_clk: '0', payload: '0', stable: '0b11', enabled: '0' },
    stimuli: [{ cycle: 4, inputs: { payload: '0x2' } }],
  });
});

test('rebuilding preserves automatic mode and an explicit choice to leave clock or reset disabled', () => {
  const ports = inputs({ clk: 1, reset: 1, a: 2 });
  const setup = reconcileSimulationSetup(
    { clockChoice: '', resetChoice: '', resetCycles: 2, sequence: { mode: 'sweep' } },
    inputs({ clk: 1, a: 1 }),
    ports,
  );
  assert.deepEqual(setup.sequence, { mode: 'sweep' });
  assert.deepEqual(simulationRoles(ports, setup), { clock: '', reset: '', resetActiveLow: false });
});

test('a rebuilt interface with no inputs has a runnable constant sequence', () => {
  const setup = reconcileSimulationSetup(
    { resetCycles: 2, sequence: { mode: 'sweep' } },
    inputs({ a: 1 }),
    [],
  );
  assert.deepEqual(setup.sequence, {
    mode: 'manual',
    timeMode: 'cycles',
    cycles: 32,
    inputs: {},
    stimuli: [],
  });
});
