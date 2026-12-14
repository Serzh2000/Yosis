import { LAB_OP, type LabDesign } from '../../../shared/lab';
import { t } from '../../../shared/i18n';
import { settlingCycle } from '../../../shared/circuit-util';

/** One watched net: where a device looks at the design. */
export interface LabProbe {
  net: number;
  level: 0 | 1;
  /** Cycles spent high since the simulation started (up to the last change). */
  high: number;
  rises: number;
  /** Cycle of the last change. */
  changed: number;
  /** Width in cycles of the last finished high pulse. */
  pulse: number;
  /** Cycles between the last two rising edges. */
  period: number;
  lastRise: number;
  listener?: (level: 0 | 1, cycle: number) => void;
  /** No valid sample while incompatible outputs drive this wire. */
  conflict?: boolean;
  /** The level changed this cycle and the listener has not been told yet. */
  fire?: boolean;
}

interface TimedInput {
  cycle: number;
  apply: () => void;
}

/**
 * Two-state simulator of a gate-level design. One cycle is one period of the board clock.
 * Gates are evaluated in dependency order; flip-flops take their D on the rising edge of
 * whatever net clocks them, so divided and inverted clocks work as well as the main one.
 */
export class LabSim {
  readonly values: Uint8Array;
  cycle = 0;
  private gates: Int32Array;
  private dffC: Int32Array;
  private dffD: Int32Array;
  private dffQ: Int32Array;
  private clockPrev: Uint8Array;
  private next: Uint8Array;
  private clearNets: Int32Array;
  private setNets: Int32Array;
  private probes: LabProbe[] = [];
  /** Counts probes added and removed, so the burst code is rebuilt only when they change. */
  private probesChanged = 0;
  /** Cycles to run one by one: bursts that end at once cost more than they save. */
  private slow = 0;
  private timed: TimedInput[] = [];
  private dirty = true;
  /** The last tick changed nothing: every tick would be the same until an input or a timer comes. */
  private resting = false;
  /** Register outputs that took a new value in the tick being run. */
  private moved = 0;
  private unstable: 'cycle' | 'budget' | undefined;
  /** Every flip-flop is clocked by the board clock itself and nothing else reads that net. */
  private simple: boolean;
  private inputNets: Set<number>;
  /** What the outside world makes of each pad: pulled up unless somebody drives it. */
  private ext: Uint8Array;
  /** The gates written out as straight-line code: several times faster than walking the table. */
  /** Many whole clock cycles in one call, for designs with one clock and no async controls. */
  private runner: { key: number; fn: CycleRunner | null } | null = null;
  private compiled: ((v: Uint8Array, x: Uint8Array) => void) | null = null;
  private padDrivers = new Map<number, Map<string, 0 | 1>>();
  private outputDrivers = new Map<number, Map<string, 0 | 1>>();
  private triNets = new Map<number, { value: number; enable: number }>();
  private pulls = new Map<number, 0 | 1>();
  private conflicts = new Set<number>();
  private wireBridge: (() => void) | undefined;

  constructor(
    private design: LabDesign,
    private clockNet: number | null,
    wireNets = 0,
  ) {
    this.values = new Uint8Array(design.nets + wireNets);
    this.values[1] = 1;
    this.ext = new Uint8Array(design.nets).fill(1);
    for (let i = 0; i < design.gates.length; i += 5)
      if (design.gates[i] === LAB_OP.TRI)
        this.triNets.set(design.gates[i + 4], {
          value: design.gates[i + 1],
          enable: design.gates[i + 2],
        });
    this.gates = orderGates(design);
    this.compiled = compileGates(this.gates);
    const count = design.dffs.length / 4;
    this.dffC = new Int32Array(count);
    this.dffD = new Int32Array(count);
    this.dffQ = new Int32Array(count);
    this.clockPrev = new Uint8Array(count);
    this.next = new Uint8Array(count);
    this.clearNets = new Int32Array(count);
    this.setNets = new Int32Array(count);
    const resets = design.resets ?? [];
    for (let i = 0; i < resets.length; i += 3) {
      const nets = resets[i + 2] ? this.setNets : this.clearNets;
      nets[resets[i]] = resets[i + 1];
    }
    for (let i = 0; i < count; i++) {
      this.dffC[i] = design.dffs[i * 4];
      this.dffD[i] = design.dffs[i * 4 + 1];
      this.dffQ[i] = design.dffs[i * 4 + 2];
      this.values[this.dffQ[i]] = design.dffs[i * 4 + 3] ? 1 : 0;
    }
    this.inputNets = new Set(
      design.ports.filter((port) => port.direction !== 'output').flatMap((port) => port.bits),
    );
    let clockIsData = false;
    for (let i = 0; i < this.gates.length; i += 5)
      if (
        this.gates[i + 1] === clockNet ||
        this.gates[i + 2] === clockNet ||
        this.gates[i + 3] === clockNet
      )
        clockIsData = true;
    this.simple =
      clockNet !== null &&
      !clockIsData &&
      !resets.length &&
      this.dffC.every((net) => net === clockNet) &&
      !this.dffD.some((net) => net === clockNet);
    this.settle();
    this.rememberClocks();
    if (resets.length) this.settleWithEdges();
  }

  get settleError() {
    if (this.unstable === 'cycle') return t('Асинхронные сигналы зациклились.');
    if (this.unstable === 'budget') return t('Превышен предел расчёта асинхронных сигналов.');
    return '';
  }
  get gateCount() {
    return this.gates.length / 5;
  }
  get registerCount() {
    return this.dffC.length;
  }

  /** Drive an input of the design. Nets that are not inputs are ignored. */
  setInput(net: number, level: 0 | 1) {
    const wire = net >= this.design.nets && net < this.values.length;
    if ((!wire && !this.inputNets.has(net)) || net === this.clockNet) return;
    // A pad that the design can release shares the line with the plain input as one more driver.
    if (this.padDrivers.has(net) || this.triNets.has(net)) {
      this.drivePad(net, '', level);
      return;
    }
    if (this.values[net] === level) return;
    this.values[net] = level;
    this.touch();
  }
  setPull(net: number, level: 0 | 1) {
    this.pulls.set(net, level);
    this.drivePad(net, '', null);
  }
  /** The FPGA's own drive, independent of the externally resolved pad level. */
  padOutput(net: number): 0 | 1 | null {
    const tri = this.triNets.get(net);
    if (tri && !this.values[tri.enable]) return null;
    return this.values[tri?.value ?? net] ? 1 : 0;
  }
  isOpenDrain(net: number) {
    return this.triNets.get(net)?.value === 0;
  }
  connectWiring(resolve: () => void) {
    this.wireBridge = resolve;
    this.touch();
  }
  invalidateWiring() {
    this.touch();
  }
  setWireConflict(net: number, conflict: boolean) {
    if (conflict) this.conflicts.add(net);
    else this.conflicts.delete(net);
  }
  /**
   * Pull a pad of the design low or push it high from outside; null lets go. The line is the
   * wired-AND of everything attached that pulls low, and a pull-up when nothing drives it.
   * While the design itself drives a pad (its enable is 1) its own level wins.
   */
  drivePad(net: number, driver: string, level: 0 | 1 | null) {
    if (!this.inputNets.has(net) || net === this.clockNet) return;
    let drivers = this.padDrivers.get(net);
    if (!drivers) this.padDrivers.set(net, (drivers = new Map()));
    if (level === null) drivers.delete(driver);
    else drivers.set(driver, level);
    let resolved: 0 | 1 = drivers.size ? 1 : (this.pulls.get(net) ?? 1);
    for (const value of drivers.values()) if (!value) resolved = 0;
    if (this.ext[net] === resolved && (this.triNets.has(net) || this.values[net] === resolved))
      return;
    this.ext[net] = resolved;
    if (this.triNets.has(net)) this.touch();
    else if (this.values[net] !== resolved) {
      this.values[net] = resolved;
      this.touch();
    }
  }
  /** An input took another value: the gates are computed again, and the design may move. */
  private touch() {
    this.dirty = true;
    this.resting = false;
  }
  drivePadAt(cycle: number, net: number, driver: string, level: 0 | 1 | null) {
    this.queue(cycle, () => this.drivePad(net, driver, level));
  }
  /** Drive an input at a later cycle: serial data, encoder steps, generators. */
  setInputAt(cycle: number, net: number, level: 0 | 1) {
    this.queue(cycle, () => this.setInput(net, level));
  }
  changeAt(cycle: number | undefined, apply: () => void) {
    if (cycle !== undefined && cycle > this.cycle) this.queue(cycle, apply);
    else apply();
  }
  /** Device outputs share an input with high winning, then feed the pad like a plain input. */
  driveOutput(net: number, driver: string, level: 0 | 1, cycle?: number) {
    const apply = () => {
      let drivers = this.outputDrivers.get(net);
      if (!drivers) this.outputDrivers.set(net, (drivers = new Map()));
      drivers.set(driver, level);
      let resolved: 0 | 1 = 0;
      for (const value of drivers.values()) if (value) resolved = 1;
      this.setInput(net, resolved);
    };
    this.changeAt(cycle, apply);
  }
  /** Run a device timer after earlier input changes have reached its probes. */
  after(cycle: number, apply: () => void) {
    const item = this.queue(cycle, () => {
      this.refresh();
      apply();
    });
    return () => {
      const index = this.timed.indexOf(item);
      if (index >= 0) this.timed.splice(index, 1);
    };
  }
  private queue(cycle: number, apply: () => void): TimedInput {
    const item = { cycle: Math.max(cycle, this.cycle), apply };
    let index = this.timed.length;
    while (index > 0 && this.timed[index - 1].cycle > item.cycle) index--;
    this.timed.splice(index, 0, item);
    return item;
  }
  pendingInputs() {
    return this.timed.length;
  }

  probe(net: number, listener?: LabProbe['listener']): LabProbe {
    const level = (this.values[net] ? 1 : 0) as 0 | 1;
    const probe: LabProbe = {
      net,
      level,
      high: 0,
      rises: 0,
      changed: this.cycle,
      pulse: 0,
      period: 0,
      lastRise: -1,
      listener,
    };
    this.probes.push(probe);
    this.probesChanged++;
    return probe;
  }
  removeProbe(probe: LabProbe) {
    const index = this.probes.indexOf(probe);
    if (index < 0) return;
    this.probes.splice(index, 1);
    this.probesChanged++;
  }
  /** Cycles a probe has been high up to now, including the level it currently holds. */
  highUntilNow(probe: LabProbe) {
    return probe.high + (probe.level ? this.cycle - probe.changed : 0);
  }

  /**
   * Run whole clock cycles until the count or the time budget is used up. A design at rest is
   * not ticked: after a tick that changed nothing, every tick would be the same until a timed
   * input comes, so there only time passes.
   */
  run(cycles: number, budgetMs = Infinity): number {
    cycles = Math.floor(cycles);
    const start = performance.now();
    let done = 0;
    this.resting = false;
    while (done < cycles) {
      if (this.resting) {
        const jump = this.beforeNextEvent(cycles - done);
        this.cycle += jump;
        done += jump;
        if (done === cycles) break;
      }
      const burst = this.burst(Math.min(65536, cycles - done));
      if (burst) {
        done += burst.cycles;
        if (performance.now() - start >= budgetMs) break;
        continue;
      }
      const chunk = Math.min(256, cycles - done);
      for (let i = 0; i < chunk; i++) {
        if (!this.tick()) return done;
        done++;
        if (this.resting) break;
      }
      if (performance.now() - start >= budgetMs) break;
    }
    return done;
  }

  private beforeNextEvent(limit: number) {
    const next = this.timed[0];
    return next ? Math.min(limit, Math.max(0, Math.floor(next.cycle - this.cycle))) : limit;
  }

  /**
   * Runs up to `limit` cycles at once; it stops after a cycle in which a watched net changed, so
   * a listener still sees the change in its own cycle, or after one in which nothing moved.
   */
  private burst(limit: number): { cycles: number } | null {
    if (!this.simple || this.dirty || this.unstable || this.wireBridge || limit < 2) return null;
    if (this.slow > 0) {
      this.slow -= limit;
      return null;
    }
    const count = this.beforeNextEvent(limit);
    if (count < 2) return null;
    if (this.runner?.key !== this.probesChanged) {
      const nets = this.probes.map((probe) => probe.net);
      this.runner = {
        key: this.probesChanged,
        fn: nets.includes(this.clockNet as number)
          ? null
          : compileRunner(this.gates, this.dffD, this.dffQ, this.values.length, nets),
      };
    }
    const fn = this.runner.fn;
    if (!fn) return null;
    const result = fn(this.values, this.ext, count);
    const cycles = result >> 2;
    const end = this.cycle + cycles;
    // Outputs that change every few cycles are cheaper to follow tick by tick.
    if (cycles < 16 && !(result & 1)) this.slow = 256;
    // A register changes at the rising edge, half a cycle into the one just run.
    if (result & 2) {
      this.cycle = end - 0.5;
      this.watch();
      this.refresh();
      this.applyEventsBefore(end);
    }
    this.cycle = end;
    this.resting = !!(result & 1) && !(result & 2);
    return { cycles };
  }

  /** Settle after input changes without advancing time (used while paused). */
  refresh() {
    let fired = false;
    for (let round = 0; this.dirty && round < 64; round++) {
      if (this.simple) this.settle();
      else if (!this.settleWithEdges()) break;
      if (this.unstable) break;
      fired = this.watch() || fired;
    }
    if (this.dirty) this.unstable = 'budget';
    return fired;
  }

  private applyEventsBefore(end: number) {
    let arrived = false;
    while (this.timed.length && this.timed[0].cycle < end) {
      arrived = true;
      this.cycle = Math.max(this.cycle, this.timed[0].cycle);
      while (this.timed.length && this.timed[0].cycle <= this.cycle) this.timed.shift()!.apply();
      this.refresh();
      if (this.unstable) break;
    }
    return arrived;
  }

  private tick() {
    // Outside changes coinciding with the rising edge are applied after that edge.
    const start = this.cycle;
    const edge = start + 0.5;
    const end = start + 1;
    this.resting = false;
    this.moved = 0;
    const before = this.applyEventsBefore(edge);
    let seen = this.refresh();
    if (this.unstable) {
      this.cycle = start;
      return false;
    }
    this.cycle = edge;
    if (this.clockNet !== null) this.values[this.clockNet] = 1;
    if (this.simple) {
      const { values, dffD, dffQ, next } = this;
      const count = dffQ.length;
      for (let i = 0; i < count; i++) next[i] = values[dffD[i]];
      for (let i = 0; i < count; i++) {
        if (next[i] !== values[dffQ[i]]) this.moved++;
        values[dffQ[i]] = next[i];
      }
      this.settle();
    } else if (this.clockNet !== null && !this.settleWithEdges()) {
      this.values[this.clockNet] = 0;
      this.cycle = start;
      return false;
    }
    if (this.clockNet !== null) {
      seen = this.watch() || seen;
      seen = this.refresh() || seen;
    }
    const after = this.applyEventsBefore(end);
    if (this.clockNet !== null) {
      this.values[this.clockNet] = 0;
      if (!this.simple) this.settleWithEdges();
    }
    if (this.unstable) {
      this.cycle = start;
      return false;
    }
    this.cycle = end;
    seen = this.watch() || seen;
    seen = this.refresh() || seen;
    // Nothing arrived, moved or was seen to change: the design stands still.
    this.resting = !before && !after && !this.moved && !seen && !this.dirty;
    return true;
  }

  private rememberClocks() {
    const { values, dffC, clockPrev } = this;
    for (let i = 0; i < dffC.length; i++) clockPrev[i] = values[dffC[i]];
  }

  /** Settle the async controls and sample D on rising clock edges. */
  private settleWithEdges() {
    const { values, dffC, dffD, dffQ, clockPrev, clearNets, setNets } = this;
    const limit = Math.max(64, dffQ.length * 4 + 1);
    // Each delta can propagate an async control or a derived clock to the next register.
    let repeats: ReturnType<typeof settlingCycle> | undefined;
    for (let round = 0; round < limit; round++) {
      this.settle();
      if (this.unstable === 'budget' && this.dirty) return false;
      const { next } = this;
      let changed = 0;
      // 2 keeps the previous output. All receivers sample the settled nets before any of this
      // round's register outputs change. A register clocked by another register sees the new clock.
      for (let i = 0; i < dffC.length; i++) {
        const rose = !clockPrev[i] && values[dffC[i]];
        next[i] = values[clearNets[i]] ? 0 : values[setNets[i]] ? 1 : rose ? values[dffD[i]] : 2;
        if (next[i] !== 2 && next[i] !== values[dffQ[i]]) changed++;
      }
      this.moved += changed;
      if (!changed) {
        this.rememberClocks();
        this.unstable = undefined;
        return true;
      }
      if (round > 1) {
        repeats ??= settlingCycle();
        const key =
          dffQ.map((net) => values[net]).join('') +
          clockPrev.join('') +
          dffD.map((net) => values[net]).join('');
        if (repeats(key)) {
          this.unstable = 'cycle';
          return false;
        }
      }
      this.rememberClocks();
      for (let i = 0; i < dffC.length; i++) if (next[i] !== 2) values[dffQ[i]] = next[i];
    }
    this.unstable = 'budget';
    return false;
  }

  private settle() {
    this.computeGates();
    if (!this.wireBridge) return;
    for (let round = 0; round < 64; round++) {
      this.wireBridge();
      if (!this.dirty) {
        if (this.simple) this.unstable = undefined;
        return;
      }
      this.computeGates();
    }
    this.dirty = true;
    this.unstable = 'budget';
  }

  private computeGates() {
    const v = this.values;
    if (this.compiled) {
      this.compiled(v, this.ext);
      this.dirty = false;
      return;
    }
    const g = this.gates;
    for (let i = 0; i < g.length; i += 5) {
      const a = v[g[i + 1]];
      let y: number;
      switch (g[i]) {
        case LAB_OP.NOT:
          y = a ^ 1;
          break;
        case LAB_OP.AND:
          y = a & v[g[i + 2]];
          break;
        case LAB_OP.NAND:
          y = (a & v[g[i + 2]]) ^ 1;
          break;
        case LAB_OP.OR:
          y = a | v[g[i + 2]];
          break;
        case LAB_OP.NOR:
          y = (a | v[g[i + 2]]) ^ 1;
          break;
        case LAB_OP.XOR:
          y = a ^ v[g[i + 2]];
          break;
        case LAB_OP.XNOR:
          y = a ^ v[g[i + 2]] ^ 1;
          break;
        case LAB_OP.ANDNOT:
          y = a & (v[g[i + 2]] ^ 1);
          break;
        case LAB_OP.ORNOT:
          y = a | (v[g[i + 2]] ^ 1);
          break;
        case LAB_OP.MUX:
          y = v[g[i + 3]] ? v[g[i + 2]] : a;
          break;
        case LAB_OP.TRI:
          y = v[g[i + 2]] ? a : this.ext[g[i + 4]];
          break;
        default:
          y = a;
      }
      v[g[i + 4]] = y;
    }
    this.dirty = false;
  }

  private watch(cycle = this.cycle) {
    const { probes, values } = this;
    let fired = 0;
    // Bring every probe up to date before any listener runs, so that a part which looks at
    // several of its pins from one callback sees one consistent instant whatever the order.
    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      probe.conflict = this.conflicts.has(probe.net);
      if (probe.conflict) continue;
      const level = values[probe.net] as 0 | 1;
      if (level === probe.level) continue;
      if (level) {
        probe.rises++;
        if (probe.lastRise >= 0) probe.period = cycle - probe.lastRise;
        probe.lastRise = cycle;
      } else {
        probe.high += cycle - probe.changed;
        probe.pulse = cycle - probe.changed;
      }
      probe.level = level;
      probe.changed = cycle;
      probe.fire = true;
      fired++;
    }
    if (!fired) return false;
    for (let i = 0; i < probes.length; i++) {
      const probe = probes[i];
      if (!probe.fire) continue;
      probe.fire = false;
      probe.listener?.(probe.level, cycle);
    }
    return true;
  }
}

/**
 * The ordered gates as one function of straight-line code. A table walk reads the opcode and
 * the net numbers of every gate on every tick; here they are constants. Falls back to the table
 * when the browser forbids building code or the design is too large for one function.
 */
function compileGates(g: Int32Array): ((v: Uint8Array, x: Uint8Array) => void) | null {
  if (g.length > 5 * 20000) return null;
  const lines: string[] = [];
  for (let i = 0; i < g.length; i += 5) {
    const a = `v[${g[i + 1]}]`;
    const b = `v[${g[i + 2]}]`;
    let y: string;
    switch (g[i]) {
      case LAB_OP.NOT:
        y = `${a}^1`;
        break;
      case LAB_OP.AND:
        y = `${a}&${b}`;
        break;
      case LAB_OP.NAND:
        y = `(${a}&${b})^1`;
        break;
      case LAB_OP.OR:
        y = `${a}|${b}`;
        break;
      case LAB_OP.NOR:
        y = `(${a}|${b})^1`;
        break;
      case LAB_OP.XOR:
        y = `${a}^${b}`;
        break;
      case LAB_OP.XNOR:
        y = `${a}^${b}^1`;
        break;
      case LAB_OP.ANDNOT:
        y = `${a}&(${b}^1)`;
        break;
      case LAB_OP.ORNOT:
        y = `${a}|(${b}^1)`;
        break;
      case LAB_OP.MUX:
        y = `v[${g[i + 3]}]?${b}:${a}`;
        break;
      case LAB_OP.TRI:
        y = `${b}?${a}:x[${g[i + 4]}]`;
        break;
      default:
        y = a;
    }
    lines.push(`v[${g[i + 4]}]=${y};`);
  }
  try {
    return new Function('v', 'x', lines.join('')) as (v: Uint8Array, x: Uint8Array) => void;
  } catch {
    return null;
  }
}

type CycleRunner = (v: Uint8Array, x: Uint8Array, n: number) => number;

/**
 * A whole clock cycle as straight-line code on local variables, in a loop. The result packs the
 * cycles run (shifted by two) with bit 1 «a watched net changed» and bit 0 «no register moved».
 */
function compileRunner(
  g: Int32Array,
  dffD: Int32Array,
  dffQ: Int32Array,
  nets: number,
  watched: number[],
): CycleRunner | null {
  if (nets > 4000 || g.length > 5 * 4000) return null;
  const used = new Set<number>([...dffD, ...dffQ, ...watched]);
  for (let i = 0; i < g.length; i += 5) {
    used.add(g[i + 1]);
    used.add(g[i + 2]);
    used.add(g[i + 3]);
    used.add(g[i + 4]);
  }
  const list = [...used].filter((net) => net >= 0 && net < nets);
  const name = (net: number) => `n${net}`;
  const out: string[] = [];
  out.push(list.map((net) => `let ${name(net)}=v[${net}];`).join(''));
  out.push(watched.map((net, i) => `let w${i}=${name(net)};`).join(''));
  out.push('let k=0,moved=0,seen=0;while(k<n){');
  out.push(Array.from(dffD, (net, i) => `const t${i}=${name(net)};`).join(''));
  out.push('moved=0;');
  out.push(Array.from(dffQ, (net, i) => `moved|=t${i}^${name(net)};${name(net)}=t${i};`).join(''));
  for (let i = 0; i < g.length; i += 5) {
    const a = name(g[i + 1]);
    const b = name(g[i + 2]);
    let y: string;
    switch (g[i]) {
      case LAB_OP.NOT:
        y = `${a}^1`;
        break;
      case LAB_OP.AND:
        y = `${a}&${b}`;
        break;
      case LAB_OP.NAND:
        y = `(${a}&${b})^1`;
        break;
      case LAB_OP.OR:
        y = `${a}|${b}`;
        break;
      case LAB_OP.NOR:
        y = `(${a}|${b})^1`;
        break;
      case LAB_OP.XOR:
        y = `${a}^${b}`;
        break;
      case LAB_OP.XNOR:
        y = `${a}^${b}^1`;
        break;
      case LAB_OP.ANDNOT:
        y = `${a}&(${b}^1)`;
        break;
      case LAB_OP.ORNOT:
        y = `${a}|(${b}^1)`;
        break;
      case LAB_OP.MUX:
        y = `${name(g[i + 3])}?${b}:${a}`;
        break;
      case LAB_OP.TRI:
        y = `${b}?${a}:x[${g[i + 4]}]`;
        break;
      default:
        y = a;
    }
    out.push(`${name(g[i + 4])}=${y};`);
  }
  out.push('k++;');
  out.push(watched.map((net, i) => `if(w${i}!==${name(net)})seen=2;`).join(''));
  out.push('if(seen||!moved)break;}');
  out.push(list.map((net) => `v[${net}]=${name(net)};`).join(''));
  out.push('return (k<<2)|seen|(moved?0:1);');
  try {
    return new Function('v', 'x', 'n', out.join('')) as CycleRunner;
  } catch {
    return null;
  }
}

/** Gates in an order where every input is computed before it is read. */
function orderGates(design: LabDesign): Int32Array {
  const count = design.gates.length / 5;
  const source = design.gates;
  const producer = new Int32Array(design.nets).fill(-1);
  for (let i = 0; i < count; i++) producer[source[i * 5 + 4]] = i;
  const inputsOf = (gate: number) => {
    const op = source[gate * 5];
    const list = [source[gate * 5 + 1]];
    if (op !== LAB_OP.NOT && op !== LAB_OP.BUF) list.push(source[gate * 5 + 2]);
    if (op === LAB_OP.MUX) list.push(source[gate * 5 + 3]);
    return list;
  };
  const waiting = new Int32Array(count);
  const readers: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++)
    for (const net of inputsOf(i)) {
      const from = producer[net];
      if (from >= 0) {
        waiting[i]++;
        readers[from].push(i);
      }
    }
  const order = new Int32Array(count * 5);
  const queue: number[] = [];
  for (let i = 0; i < count; i++) if (!waiting[i]) queue.push(i);
  let placed = 0;
  for (let head = 0; head < queue.length; head++) {
    const gate = queue[head];
    for (let k = 0; k < 5; k++) order[placed * 5 + k] = source[gate * 5 + k];
    placed++;
    for (const reader of readers[gate]) if (--waiting[reader] === 0) queue.push(reader);
  }
  if (placed !== count)
    throw new Error(
      t(
        'В схеме есть комбинационная петля: выход логики приходит на её же вход без регистра. Лаборатория не может её посчитать.',
      ),
    );
  return order;
}
