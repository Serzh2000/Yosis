import type { LabDesign } from '../../../shared/lab';
import type { LabLayout } from '../../../shared/project-backup';
import type { Project } from '../../../shared/types';
import { BUTTON_PINS, CLOCK_PIN, LED_PINS, UART_RX_PIN, UART_TX_PIN } from '../board-parts';
import { readCst, readPinProperties } from '../pin-planner';
import { withActiveConstraints } from '../physical-config';
import { partById, partPins, type PartDef, type PinDir } from './catalog';
import { analogSensors, sensorStimulus } from './analog-sensors';
import { partPower } from './supply';
import { defaultBench } from './bench';
import { LAB_LAYOUT_VERSION, migrateLayout } from './migrate';
import { resolveConnections, type Connections } from '../../components/lab/reference/bridge';
import type { Turn } from '../../components/lab/reference/shared/mount';
import { createDevice, type Device, type DeviceHost, type Options } from './devices';
import { LabSim, type LabProbe } from './engine';
import { registerBusDevices } from './bus';
import { PadWiring } from './bus/pads';
import { terminalPad } from './pads';
import { boardPreset, examplePreset } from './presets';
import { localStore } from '../storage';
import { t } from '../../../shared/i18n';

registerBusDevices();

export type { Turn };
export type { LabLayout, LabPart, LabWire } from '../../../shared/project-backup';
/** What the simulation sees of the wires: a pin of a part and the contact of the board it is joined to. */
export interface ResolvedWire {
  id: string;
  part: string;
  pin: string;
  fpga: number;
}
export interface PinTarget {
  net: number;
  direction: 'input' | 'output' | 'inout';
  signal: string;
  pull?: 'UP' | 'DOWN' | 'NONE';
}
export type WireState = 'ok' | 'unassigned' | 'direction' | 'analog' | 'conflict' | 'power';

interface DigitalPin {
  terminal: string;
  device: Device;
  index: number;
  direction: 'in' | 'out' | 'io';
}

interface DigitalLine {
  net: number;
  targets: PinTarget[];
  drivers: Map<string, 0 | 1>;
  fallback: 0 | 1;
  level: 0 | 1 | null;
}

/** Parts soldered on the board itself. They behave like bench parts with fixed wiring. */
export const BOARD_LEDS = '@leds';
export const BOARD_BUTTONS = '@buttons';
export const BOARD_UART = '@uart';
const builtinDefs: Record<string, PartDef> = {
  [BOARD_LEDS]: {
    id: BOARD_LEDS,
    title: t('Светодиоды платы'),
    group: 'Светодиоды',
    kind: 'light',
    shape: 'board',
    activeLow: true,
    pins: LED_PINS.map((_, index) => [`LED${index}`, `LED${index}`, 'in'] as const),
    note: '',
  },
  [BOARD_BUTTONS]: {
    id: BOARD_BUTTONS,
    title: t('Кнопки платы'),
    group: 'Кнопки и переключатели',
    kind: 'switch',
    shape: 'board',
    pins: [
      ['S1', 'S1', 'out'],
      ['S2', 'S2', 'out'],
    ],
    params: { keys: ['S1', 'S2'], momentary: true },
    note: '',
  },
  [BOARD_UART]: {
    id: BOARD_UART,
    title: t('USB-терминал платы'),
    group: 'Приборы',
    kind: 'uart',
    shape: 'uart',
    pins: [
      ['RX', 'RX', 'in'],
      ['TX', 'TX', 'out'],
    ],
    note: '',
  },
};
const builtinWires: ResolvedWire[] = [
  ...LED_PINS.map((fpga, index) => ({
    id: `@led${index}`,
    part: BOARD_LEDS,
    pin: `LED${index}`,
    fpga,
  })),
  { id: '@s1', part: BOARD_BUTTONS, pin: 'S1', fpga: BUTTON_PINS.S1 },
  { id: '@s2', part: BOARD_BUTTONS, pin: 'S2', fpga: BUTTON_PINS.S2 },
  { id: '@rx', part: BOARD_UART, pin: 'RX', fpga: UART_TX_PIN },
  { id: '@tx', part: BOARD_UART, pin: 'TX', fpga: UART_RX_PIN },
];

/** Which bit of the design sits on each FPGA pin, according to the project's .cst. */
export function pinTargets(design: LabDesign, project: Project): Map<number, PinTarget> {
  const bits = new Map<string, Omit<PinTarget, 'signal'>>();
  for (const port of design.ports)
    port.bits.forEach((net, bit) => {
      const index = port.offset + (port.upto ? port.bits.length - 1 - bit : bit);
      const target = { net, direction: port.direction };
      bits.set(`${port.name}[${index}]`, target);
      if (port.bits.length === 1) bits.set(port.name, target);
    });
  const result = new Map<number, PinTarget>();
  const directives = readCst(withActiveConstraints(project));
  for (const directive of directives) {
    if (directive.kind !== 'IO_LOC') continue;
    const target = bits.get(directive.signal);
    const pin = Number(directive.value.split(',')[0].trim());
    if (!target || !Number.isInteger(pin)) continue;
    const alias = directive.signal.endsWith('[0]')
      ? directive.signal.slice(0, -3)
      : `${directive.signal}[0]`;
    const ownPull = readPinProperties(directives, directive.signal).PULL_MODE;
    const pull = (
      ownPull ??
      (bits.get(alias) === target ? readPinProperties(directives, alias).PULL_MODE : undefined)
    )?.toUpperCase();
    result.set(pin, {
      ...target,
      signal: directive.signal,
      ...(pull === 'UP' || pull === 'DOWN' || pull === 'NONE' ? { pull } : {}),
    });
  }
  return result;
}

/** A design running on the bench: the simulator, the parts and the wires between them. */
export class LabRuntime implements DeviceHost {
  readonly sim: LabSim;
  readonly targets: Map<number, PinTarget>;
  readonly devices = new Map<string, Device>();
  readonly hasClock: boolean;
  private uids = new Map<Device, string>();
  private outputs = new Map<string, number[]>();
  private pads: PadWiring;
  private lines: DigitalLine[] = [];
  private terminalLines = new Map<string, DigitalLine>();
  private lineDrivers = new Map<string, DigitalLine>();
  private shortedRails = false;
  private states = new Map<string, WireState>();
  private analogReaders = new Map<string, () => number | undefined>();
  private supplyVolts: ReadonlyMap<string, number>;
  /** Parts whose supply pins are not both wired; they do nothing. */
  readonly unpowered: Set<string>;

  /** Which pins are joined to what, from the wires and the breadboards of the bench. */
  readonly connections: Connections;

  constructor(design: LabDesign, project: Project, bench: LabLayout) {
    // Wires, breadboards and plugs all come down to: this pin is on that contact of the board.
    this.connections = resolveConnections(bench);
    const layout = { parts: bench.parts, wires: this.connections.wires };
    this.targets = pinTargets(design, project);
    const clock = this.targets.get(CLOCK_PIN);
    this.hasClock = clock?.direction === 'input';
    this.sim = new LabSim(design, this.hasClock ? clock!.net : null, this.connections.nets.size);
    for (const target of this.targets.values())
      if (target.pull && target.direction !== 'output')
        this.sim.setPull(target.net, target.pull === 'UP' ? 1 : 0);
    this.pads = new PadWiring(this.sim);
    const parts: { uid: string; def: PartDef; opts: Options }[] = [
      ...Object.entries(builtinDefs).map(([uid, def]) => ({ uid, def, opts: {} })),
      ...layout.parts.flatMap((part) => {
        const def = partById.get(part.def);
        return def ? [{ uid: part.uid, def, opts: part.opts }] : [];
      }),
    ];
    for (const part of parts) {
      const device = createDevice(part.def, part.opts, this);
      this.devices.set(part.uid, device);
      this.uids.set(device, part.uid);
    }
    const powerWires = layout.wires.filter(({ id }) => {
      const net = this.connections.terminalNets.get(id);
      return !net || net.filter((terminal) => terminalPad(terminal)?.rail).length <= 1;
    });
    const { unpowered, supplies, states, volts } = partPower(layout.parts, powerWires);
    this.unpowered = unpowered;
    this.supplyVolts = volts;
    for (const [id, state] of states) this.states.set(id, state === 'direction' ? 'power' : state);
    this.attachAnalog(parts);
    const pins = new Map<string, DigitalPin>();
    for (const [uid, device] of this.devices)
      device.pins.forEach(([pin, , direction], index) => {
        if (direction !== 'in' && direction !== 'out' && direction !== 'io') return;
        if (supplies.get(uid)?.some(([supply]) => supply === pin)) return;
        const terminal = `${uid}:${pin}`;
        pins.set(terminal, { terminal, device, index, direction });
      });
    const builtins = new Map(
      builtinWires.map((wire) => [`board:${wire.fpga}`, `${wire.part}:${wire.pin}`]),
    );
    for (const terminals of this.connections.nets.values()) {
      this.attachDigital(terminals, pins, builtins, design.nets);
      for (const terminal of terminals) builtins.delete(terminal);
    }
    for (const pad of builtins.keys()) this.attachDigital([pad], pins, builtins, design.nets);
    if (this.lines.length) this.sim.connectWiring(() => this.resolveLines());
    for (const device of this.devices.values()) device.start();
    this.sim.refresh();
    this.frame(0);
  }

  private attachDigital(
    terminals: readonly string[],
    pins: ReadonlyMap<string, DigitalPin>,
    builtins: ReadonlyMap<string, string>,
    firstWireNet: number,
  ) {
    const rails = terminals.filter((terminal) => terminalPad(terminal)?.rail);
    if (rails.length > 1) {
      this.shortedRails = true;
      for (const terminal of terminals) this.states.set(terminal, 'conflict');
      return;
    }
    if (
      terminals.some(
        (terminal) => this.analogReaders.has(terminal) || this.states.get(terminal) === 'analog',
      )
    )
      return;
    const targets = terminals.flatMap((terminal) =>
      /^board:\d+$/.test(terminal) ? (this.targets.get(Number(terminal.slice(6))) ?? []) : [],
    );
    const allPins = terminals.flatMap(
      (terminal) => pins.get(builtins.get(terminal) ?? terminal) ?? [],
    );
    const connected = allPins.filter(({ device }) => !this.unpowered.has(this.uids.get(device)!));
    if (rails.length) {
      for (const terminal of terminals)
        if ((targets.length || pins.has(terminal)) && !this.states.has(terminal))
          this.states.set(terminal, 'direction');
      return;
    }
    if (!targets.length && !allPins.length) return;
    const inputPins = connected.filter((pin) => pin.direction !== 'out');
    const outputPins = connected.filter((pin) => pin.direction !== 'in');
    if (targets.length === 1 && targets[0].direction === 'output' && !inputPins.length)
      for (const pin of outputPins)
        if (pin.direction === 'out') this.states.set(pin.terminal, 'direction');
    if (
      !targets.length &&
      outputPins.length < 2 &&
      (connected.length < 2 || !outputPins.length || !inputPins.length)
    ) {
      for (const terminal of terminals) this.states.set(terminal, 'unassigned');
      return;
    }
    const simple =
      targets.length === 1 &&
      (outputPins.length === 0 ||
        (outputPins.length === 1 &&
          (targets[0].direction === 'input' ||
            (targets[0].direction === 'inout' &&
              outputPins[0].direction === 'io' &&
              this.sim.isOpenDrain(targets[0].net)))));
    if (simple) {
      const target = targets[0];
      if (target.direction === 'input' && !outputPins.length)
        for (const pin of inputPins) this.states.set(pin.terminal, 'direction');
      else for (const pin of inputPins) this.listen(pin, target.net);
      for (const pin of outputPins) {
        const key = this.pinKey(pin);
        if (pin.direction === 'io') this.pads.attach(key, target.net);
        else this.outputs.set(key, [target.net]);
      }
      return;
    }
    const line: DigitalLine = {
      net: firstWireNet + this.lines.length,
      targets,
      drivers: new Map(),
      fallback:
        targets.some(({ pull, direction }) => pull === 'UP' || (!pull && direction === 'inout')) ||
        (outputPins.some(({ direction }) => direction === 'io') &&
          !targets.some(({ pull }) => pull))
          ? 1
          : 0,
      level: 0,
    };
    this.lines.push(line);
    for (const terminal of terminals) this.terminalLines.set(terminal, line);
    for (const pin of inputPins) this.listen(pin, line.net);
    for (const pin of outputPins) this.lineDrivers.set(this.pinKey(pin), line);
  }

  private pinKey(pin: DigitalPin) {
    return `${this.uids.get(pin.device)}:${pin.index}`;
  }

  private listen({ device, index }: DigitalPin, net: number) {
    device.probes[index] = this.sim.probe(net, (level, cycle) =>
      device.pinChanged(index, level, cycle),
    );
  }

  private resolveLines() {
    // Read every driver before updating any FPGA inputs. The order of the wire groups
    // cannot change which levels are seen together in this settling pass.
    for (const line of this.lines) {
      const levels = new Set(line.drivers.values());
      for (const { net, direction } of line.targets) {
        if (direction === 'input') continue;
        const level =
          direction === 'inout' ? this.sim.padOutput(net) : this.sim.values[net] ? 1 : 0;
        if (level !== null) levels.add(level);
      }
      line.level = levels.size > 1 ? null : (levels.values().next().value ?? line.fallback);
    }
    for (const line of this.lines) {
      const { level } = line;
      this.sim.setWireConflict(line.net, level === null);
      if (level === null) continue;
      this.sim.setInput(line.net, level);
      for (const target of line.targets)
        if (target.direction !== 'output') this.sim.drivePad(target.net, '@wire', level);
    }
  }

  private attachAnalog(parts: { uid: string; def: PartDef; opts: Options }[]) {
    if (!parts.some(({ def }) => def.analogPins)) return;
    const pins = new Map<string, PinDir>();
    const analog = new Set<string>();
    for (const { uid, def, opts } of parts) {
      for (const [id, , direction] of partPins(def, opts)) pins.set(`${uid}:${id}`, direction);
      for (const [id, , direction] of def.analogPins ?? []) {
        const terminal = `${uid}:${id}`;
        analog.add(terminal);
        if (direction !== 'analog-out') continue;
        const model = analogSensors[def.id];
        const device = this.devices.get(uid)!;
        this.analogReaders.set(terminal, () => {
          const supply = this.supplyVolts.get(uid);
          const value = sensorStimulus(def.id, device.opts);
          if (supply === undefined || !model || value === undefined) return undefined;
          return Math.max(0, Math.min(1, model.fraction(value))) * supply;
        });
      }
    }
    for (const terminals of this.connections.nets.values()) {
      const channels = terminals.filter((pin) => analog.has(pin));
      if (!channels.length) continue;
      const rails = terminals.flatMap((pin) => terminalPad(pin)?.rail ?? []);
      const poweredRail = rails[0] === '5V' ? 5 : rails[0] === '3V3' ? 3.3 : 0;
      const componentPins = terminals.filter((pin) => pins.has(pin));
      const outputs = channels.filter((pin) => pins.get(pin) === 'analog-out');
      const mixed = terminals.some((pin) => {
        const direction = pins.get(pin);
        if (!direction) return /^board:\d+$/.test(pin);
        if (analog.has(pin)) return false;
        return !rails.length || (direction !== 'vcc' && direction !== 'gnd');
      });
      const invalid =
        mixed || outputs.length > 1 || rails.length > 1 || (!!rails.length && !!outputs.length);
      if (invalid) for (const pin of componentPins) this.states.set(pin, 'analog');
      const reader = invalid
        ? () => undefined
        : rails.length
          ? () => poweredRail
          : (this.analogReaders.get(outputs[0]) ?? (() => undefined));
      for (const pin of channels) {
        const wired = this.connections.netWires.get(pin)?.length;
        if (wired || componentPins.length > 1 || rails.length) this.analogReaders.set(pin, reader);
      }
    }
  }

  analogVoltage(terminal: string): number | undefined {
    return this.analogReaders.get(terminal)?.();
  }

  supplyVoltage(uid: string): number {
    return this.supplyVolts.get(uid) ?? 0;
  }

  /** Input voltage as a fraction of the converter's reference, which is tied to VCC. */
  analogInput(device: Device, pin: string): number | undefined {
    const uid = this.uids.get(device)!;
    const terminal = `${uid}:${pin}`;
    if (!this.analogReaders.has(terminal)) return undefined;
    const supply = this.supplyVolts.get(uid);
    return supply ? (this.analogVoltage(terminal) ?? 0) / supply : 0;
  }

  /** How a pin of a part (`uid:pin`) is joined, or how the net of a wire of the bench works. */
  wireState(id: string): WireState {
    const terminals = this.connections.wireNets.get(id) ?? [id];
    if (terminals.some((terminal) => this.terminalLines.get(terminal)?.level === null))
      return 'conflict';
    const states = terminals.map((terminal) => this.states.get(terminal));
    return (
      (['conflict', 'analog', 'power', 'direction', 'unassigned'] as const).find((state) =>
        states.includes(state),
      ) ?? 'ok'
    );
  }

  get wiringConflict() {
    return this.shortedRails || this.lines.some((line) => line.level === null);
  }

  /** Level on a digital bench connection. A conflicted net has no readable level. */
  terminalLevel(terminal: string): 0 | 1 | null | undefined {
    const line = this.terminalLines.get(terminal);
    if (!line) return this.states.get(terminal) === 'conflict' ? null : undefined;
    return line.level;
  }
  cycle() {
    return this.sim.cycle;
  }
  high(probe: LabProbe) {
    return this.sim.highUntilNow(probe);
  }
  /** Pull a two-way pin of a part low (0), push it high (1) or let go (null). */
  pad(device: Device, pin: number, level: 0 | 1 | null, at?: number) {
    const key = `${this.uids.get(device)}:${pin}`;
    const line = this.lineDrivers.get(key);
    if (line) this.driveLine(line, key, level, at);
    else this.pads.drive(key, level, at);
  }
  out(device: Device, pin: number, level: 0 | 1, at?: number) {
    const key = `${this.uids.get(device)}:${pin}`;
    const line = this.lineDrivers.get(key);
    if (line) this.driveLine(line, key, level, at);
    for (const net of this.outputs.get(key) ?? []) this.sim.driveOutput(net, key, level, at);
  }
  private driveLine(line: DigitalLine, key: string, level: 0 | 1 | null, at?: number) {
    this.sim.changeAt(at, () => {
      if (level === null) line.drivers.delete(key);
      else line.drivers.set(key, level);
      this.sim.invalidateWiring();
    });
  }
  after(cycle: number, apply: () => void) {
    return this.sim.after(cycle, apply);
  }

  /** Advance the design and let every part update its picture. Returns cycles simulated. */
  advance(maxCycles: number, budgetMs: number): number {
    const done = maxCycles > 0 ? this.sim.run(maxCycles, budgetMs) : 0;
    this.frame(done);
    return done;
  }
  private frame(elapsed: number) {
    this.sim.refresh();
    for (const device of this.devices.values()) device.frame(this.sim.cycle, elapsed);
  }
}

export function initialLabLayout(project: Project): LabLayout {
  // A project made from an example with a ready bench starts with that bench.
  const preset = project.origin
    ? (examplePreset(project.origin.exampleId) ?? boardPreset(project))
    : undefined;
  return preset ?? defaultBench();
}
export function loadTutorialLayout(project: Project, key: string): LabLayout {
  return localStore.readJson(key, migrateLayout, null) ?? initialLabLayout(project);
}

export function saveTutorialLayout(key: string, layout: LabLayout): void {
  localStore.setItemStrict(key, JSON.stringify({ ...layout, version: LAB_LAYOUT_VERSION }));
}
