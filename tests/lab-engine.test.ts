import assert from 'node:assert/strict';
import test from 'node:test';
import { LAB_OP, type LabDesign, type LabPort } from '../shared/lab';
import { LabSim } from '../src/lib/lab/engine';

const port = (name: string, direction: LabPort['direction'], bit: number): LabPort => ({
  name,
  direction,
  bits: [bit],
  offset: 0,
  upto: false,
});
/** Counts how often the gates of a simulator are computed. */
function computed(sim: LabSim) {
  let times = 0;
  const inner = sim as unknown as { settle: () => void };
  const settle = inner.settle;
  inner.settle = function (this: LabSim) {
    times++;
    settle.call(this);
  };
  return () => times;
}

test('a design at rest is not ticked: only time passes until the next input', () => {
  // y = a & b. The clock of the board is assigned, as on a real bench, but the logic does not use it.
  const design: LabDesign = {
    top: 'top',
    nets: 6,
    ports: [
      port('clk', 'input', 5),
      port('a', 'input', 2),
      port('b', 'input', 3),
      port('y', 'output', 4),
    ],
    gates: [LAB_OP.AND, 2, 3, 0, 4],
    dffs: [],
  };
  const sim = new LabSim(design, 5);
  const times = computed(sim);
  const edges: [number, number][] = [];
  const y = sim.probe(4, (level, cycle) => edges.push([level, cycle]));

  sim.setInput(2, 1);
  sim.setInput(3, 1);
  // A million cycles are asked for; the gates are computed a handful of times, not a million.
  assert.equal(sim.run(1_000_000), 1_000_000);
  assert.equal(sim.cycle, 1_000_000);
  assert.ok(times() < 10, `the gates were computed ${times()} times`);
  assert.deepEqual(edges, [[1, 0]]);

  // A timer wakes the design on its own cycle, to the half.
  sim.setInputAt(1_500_000, 3, 0);
  assert.equal(sim.run(1_000_000), 1_000_000);
  assert.deepEqual(edges, [
    [1, 0],
    [0, 1_500_000],
  ]);
  assert.equal(sim.highUntilNow(y), 1_500_000, 'the whole time between the two edges');

  // An input changed by hand is no different.
  sim.setInput(3, 1);
  sim.run(10);
  assert.deepEqual(edges, [
    [1, 0],
    [0, 1_500_000],
    [1, 2_000_000],
  ]);
});

test('a design that moves is ticked: a register fed by its own inversion', () => {
  // q <= ~q on the board clock.
  const design: LabDesign = {
    top: 'top',
    nets: 5,
    ports: [port('clk', 'input', 4)],
    gates: [LAB_OP.NOT, 2, 0, 0, 3],
    dffs: [4, 3, 2, 0],
  };
  const sim = new LabSim(design, 4);
  const times = computed(sim);
  const edges: number[] = [];
  const q = sim.probe(2, (_level, cycle) => edges.push(cycle));
  assert.equal(sim.run(1000), 1000);
  assert.ok(times() <= 1000, 'never more than once a cycle');
  assert.equal(sim.cycle, 1000);
  assert.equal(q.period, 2);
  assert.deepEqual(edges.slice(0, 4), [0.5, 1.5, 2.5, 3.5]);
});

test('the ticks of a design at rest change nothing a probe can see', () => {
  let state = 1;
  const roll = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const chance = (share: number) => roll() / 4294967296 < share;
  const pick = <T>(items: T[]): T => items[roll() % items.length];
  const OPS = [
    LAB_OP.NOT,
    LAB_OP.AND,
    LAB_OP.NAND,
    LAB_OP.OR,
    LAB_OP.NOR,
    LAB_OP.XOR,
    LAB_OP.XNOR,
    LAB_OP.ANDNOT,
    LAB_OP.ORNOT,
    LAB_OP.MUX,
  ];
  /** A feed-forward design: every gate and register reads nets that exist before it. */
  function randomDesign() {
    // Nets 0 and 1 are the constants.
    let nets = 2;
    const ports: LabPort[] = [];
    const inputs: number[] = [];
    const clock = nets;
    ports.push(port('clk', 'input', nets++));
    for (let i = 1 + (roll() % 4); i > 0; i--) {
      ports.push(port(`in${i}`, 'input', nets));
      inputs.push(nets++);
    }
    const pad = chance(0.5) ? nets++ : -1;
    if (pad >= 0) ports.push(port('pad', 'inout', pad));
    // What the pad passes on, and when, are nets made before it.
    const release = pad >= 0 ? [roll() % pad, roll() % pad] : [0, 0];
    const gates: number[] = [];
    const dffs: number[] = [];
    const resets: number[] = [];
    const outputs: number[] = [];
    // Any net made so far, the constants and the inputs among them.
    const before = () => roll() % nets;
    for (let i = 0; i < roll() % 7; i++) {
      // A third of the registers run on a clock divided by an earlier one.
      const divided = outputs.length > 0 && chance(1 / 3);
      const d = before();
      const q = nets++;
      dffs.push(divided ? pick(outputs) : clock, d, q, chance(0.5) ? 1 : 0);
      if (chance(0.25)) resets.push(i, before(), chance(0.5) ? 1 : 0);
      outputs.push(q);
    }
    if (pad >= 0) gates.push(LAB_OP.TRI, release[0], release[1], 0, pad);
    for (let i = roll() % 14; i > 0; i--) {
      const op = pick(OPS);
      gates.push(
        op,
        before(),
        op === LAB_OP.NOT ? 0 : before(),
        op === LAB_OP.MUX ? before() : 0,
        nets++,
      );
    }
    const design: LabDesign = { top: 'top', nets, ports, gates, dffs, resets };
    return { design, inputs, pad };
  }

  // Over all the designs: how many computations the ticks left out saved.
  let leftOut = 0;
  for (let seed = 1; seed <= 300; seed++) {
    state = seed;
    const { design, inputs, pad } = randomDesign();
    const timed: [number, number, number][] = [];
    const pulls: [number, number, 0 | 1 | null][] = [];
    for (let i = 0; i < 12; i++)
      timed.push([(roll() % 3600) / 4, pick(inputs), chance(0.5) ? 1 : 0]);
    for (let i = 0; i < 6 && pad >= 0; i++)
      pulls.push([(roll() % 3600) / 4, pad, pick([0, 1, null] as const)]);
    const lengths = [1, 37, 256, 257, 400, 130];
    const direct = lengths.map(() => [pick(inputs), chance(0.5) ? 1 : 0]);

    // What is watched decides what may be left out. A probe on the clock itself sees an edge
    // every cycle, so the design never stands still; a register nobody watches may move unseen.
    const every = Array.from({ length: design.nets }, (_, net) => net);
    for (const watched of [
      every,
      every.filter((net) => net !== 2),
      every.filter((net) => net !== 2 && chance(0.5)),
    ]) {
      /** The watched nets have probes, and the design is fed the same way however it is run. */
      const snapshot = (ticksAtOnce: boolean) => {
        const sim = new LabSim(design, 2);
        const settled = computed(sim);
        const events: number[] = [];
        const probes = watched.map((net) =>
          sim.probe(net, (level, cycle) => events.push(net, level, cycle)),
        );
        for (const [cycle, net, level] of timed) sim.setInputAt(cycle, net, level as 0 | 1);
        for (const [cycle, net, level] of pulls) sim.drivePadAt(cycle, net, 'outside', level);
        lengths.forEach((length, round) => {
          if (ticksAtOnce) sim.run(length);
          else for (let i = 0; i < length; i++) sim.run(1);
          const [net, level] = direct[round];
          sim.setInput(net, level as 0 | 1);
        });
        return {
          settled: settled(),
          result: JSON.stringify({
            cycle: sim.cycle,
            error: sim.settleError,
            values: [...sim.values],
            events,
            probes: probes.map((probe) => [
              probe.level,
              probe.high,
              probe.rises,
              probe.changed,
              probe.pulse,
              probe.period,
              probe.lastRise,
              sim.highUntilNow(probe),
            ]),
          }),
        };
      };
      const atOnce = snapshot(true);
      const oneByOne = snapshot(false);
      assert.equal(
        atOnce.result,
        oneByOne.result,
        `design ${seed}, ${watched.length} of ${design.nets} nets watched`,
      );
      if (!watched.includes(2)) leftOut += oneByOne.settled - atOnce.settled;
    }
  }
  // The comparison is worth something only if the designs did stand still for long stretches.
  assert.ok(leftOut > 100_000, `only ${leftOut} computations left out`);
});
