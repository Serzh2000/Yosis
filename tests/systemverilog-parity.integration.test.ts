import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Project, SimulationConfig, YosysPort } from '../shared/types';
import { SimulationManager } from '../server/simulations';
import { examples } from '../src/lib/examples';
import { svExamples } from '../src/lib/examples-sv';
import { parseVcd } from '../src/lib/vcd';
import { topSignal } from '../src/lib/virtual-board';
import { valueAt } from '../src/lib/waveform';

// The SystemVerilog twin of every example is written by a rule-based conversion. It must read
// the same, and it must also *behave* the same: this test drives the original and its twin with
// the same random stimulus and compares every output at every clock cycle.

// Twins whose power-on values are lost by the SystemVerilog front end (see the test below).
const KNOWN_LOST_INIT = [
  'sv-ws2812-dot',
  'sv-lcd-direct-marquee',
  'sv-ps2-uart',
  'sv-lab-uart-echo',
  'sv-adc-light',
];
const PERIOD_NS = 10;
const CYCLES = 80;
const limit = Number(process.env.YOSIS_PARITY_LIMIT ?? 0);
const only = (process.env.YOSIS_PARITY_ONLY ?? '').split(',').filter(Boolean);

async function untilDone<T extends { status: string; id: string }>(
  read: (id: string) => Promise<T>,
  first: T,
) {
  let result = first;
  const deadline = Date.now() + 180_000;
  while (result.status === 'queued' || result.status === 'running') {
    assert.ok(Date.now() < deadline, 'the simulation did not finish');
    await delay(30);
    result = await read(result.id);
  }
  return result;
}

// A small deterministic generator, so a failure repeats.
function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
}
const hash = (text: string) =>
  [...text].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
// The simulator reads an input as a decimal number.
const bits = (width: number, next: () => number) =>
  String(parseInt(Array.from({ length: width }, () => (next() & 1 ? '1' : '0')).join(''), 2));

function configFor(ports: Record<string, YosysPort>, id: string): SimulationConfig {
  const inputs = Object.entries(ports).filter(([, port]) => port.direction === 'input');
  const names = inputs.map(([name]) => name);
  const clock = names.find((name) => /^clk/i.test(name)) ?? null;
  const reset = names.find((name) => /^(reset|rst)/i.test(name)) ?? null;
  const free = inputs.filter(([name]) => name !== clock && name !== reset);
  const next = random(hash(id));
  const initial: Record<string, string> = {};
  for (const [name, port] of free) initial[name] = bits(port.bits.length, next);
  const stimuli = Array.from({ length: Math.floor(CYCLES / 6) }, (_, step) => ({
    cycle: step * 6 + 3,
    inputs: Object.fromEntries(free.map(([name, port]) => [name, bits(port.bits.length, next)])),
  }));
  return {
    clock,
    reset,
    resetActiveLow: !!reset && /_n$|n$/i.test(reset) && /^rst/i.test(reset),
    resetCycles: 2,
    cycles: CYCLES,
    periodNs: PERIOD_NS,
    inputs: initial,
    stimuli: free.length ? stimuli : [],
  };
}

test('every SystemVerilog twin behaves like its Verilog original', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'yosis-parity-'));
  const simulations = new SimulationManager(path.join(directory, 'sim'));
  // The three twins written by hand are separate designs; the rest come from the rule.
  const handWritten = new Set(svExamples.map((example) => example.id));
  const byId = new Map(examples.map((example) => [example.id, example]));
  const pairs = examples
    .filter(
      (example) =>
        example.id.startsWith('sv-') &&
        !handWritten.has(example.id) &&
        byId.has(example.id.slice(3)),
    )
    .map((twin) => ({ original: byId.get(twin.id.slice(3))!, twin }));
  const chosen = only.length ? pairs.filter(({ twin }) => only.includes(twin.id)) : pairs;
  const picked = limit ? chosen.slice(0, limit) : chosen;
  assert.ok(limit || only.length || picked.length > 250, `only ${picked.length} pairs`);
  const problems: string[] = [];
  let compared = 0;
  const lostInit = new Set<string>();

  const run = async (project: Project, config: SimulationConfig) =>
    untilDone((id) => simulations.get(id), await simulations.create(project, config));
  const outputs = (
    result: Awaited<ReturnType<typeof run>>,
    ports: Record<string, YosysPort>,
  ): string[] => {
    const trace = parseVcd(result.vcd ?? '');
    const lines: string[] = [];
    for (const [name, port] of Object.entries(ports)) {
      if (port.direction !== 'output') continue;
      const signal = topSignal(trace, name);
      const samples: string[] = [];
      for (let cycle = 0; cycle < CYCLES; cycle++) {
        const at = ((cycle + 0.75) * PERIOD_NS * 1e6) / trace.timescaleFs;
        samples.push(signal ? valueAt(signal, at) : '?');
      }
      lines.push(`${name}=${samples.join(',')}`);
    }
    return lines;
  };

  const check = async ({
    original,
    twin,
  }: {
    original: (typeof examples)[number];
    twin: (typeof examples)[number];
  }) => {
    try {
      const probe = await run(original.project, {
        clock: null,
        reset: null,
        resetActiveLow: false,
        resetCycles: 0,
        cycles: 2,
        periodNs: PERIOD_NS,
        inputs: {},
        stimuli: [],
      });
      if (/Двунаправленный порт/.test(probe.error ?? '')) return;
      if (probe.status !== 'success' || !probe.ports) {
        problems.push(`${original.id}: the original does not simulate: ${probe.error ?? ''}`);
        return;
      }
      if (Object.values(probe.ports).some((port) => port.direction === 'inout')) return;
      const config = configFor(probe.ports, original.id);
      const [a, b] = await Promise.all([run(original.project, config), run(twin.project, config)]);
      if (a.status !== 'success' || b.status !== 'success') {
        problems.push(`${twin.id}: ${a.status}/${b.status} ${b.error ?? a.error ?? ''}`);
        return;
      }
      const left = outputs(a, probe.ports);
      const right = outputs(b, probe.ports);
      compared += left.length;
      for (let at = 0; at < Math.max(left.length, right.length); at++)
        if (left[at] !== right[at]) {
          const [name = '?', a1 = ''] = (left[at] ?? '').split('=');
          const b1 = (right[at] ?? '').split('=')[1] ?? '';
          const x = a1.split(',');
          const y = b1.split(',');
          const first = x.findIndex((value, cycle) => value !== y[cycle]);
          // A power-on value (`reg r = 0`) is lost where the signal crosses a module port in the
          // SystemVerilog front end: the twin starts at `x`. It is a known difference of the flow.
          if (
            x.every(
              (value, cycle) => value === y[cycle] || (/x/.test(y[cycle]!) && !/x/.test(value)),
            )
          )
            lostInit.add(twin.id);
          else
            problems.push(
              `${twin.id}: ${name} differs from the original at cycle ${first}: ${x[first]} / ${y[first]}`,
            );
        }
    } catch (error) {
      problems.push(`${twin.id}: ${(error as Error).message}`);
    }
  };

  try {
    for (let at = 0; at < picked.length; at += 3)
      await Promise.all(picked.slice(at, at + 3).map(check));
    assert.deepEqual(problems, []);
    // These twins start at `x` where the original starts at 0; the list must not grow.
    const known = new Set(KNOWN_LOST_INIT);
    assert.deepEqual(
      [...lostInit].filter((id) => !known.has(id)),
      [],
      'a new twin lost its power-on values',
    );
    assert.ok(compared >= picked.length, 'outputs were compared');
  } finally {
    await simulations.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10 }).catch(() => {});
  }
});
