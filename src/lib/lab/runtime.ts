import type { LabDesign } from '../../../shared/lab';
import type { Project } from '../../../shared/types';
import { BUTTON_PINS, CLOCK_PIN, LED_PINS, UART_RX_PIN, UART_TX_PIN } from '../board-parts';
import { readCst } from '../pin-planner';
import { partById, partPins, type PartDef, type PinDir } from './catalog';
import { analogSensors, sensorStimulus } from './analog-sensors';
import { partPower } from './supply';
import { defaultBench } from './bench';
import { LAB_LAYOUT_VERSION, migrateLayout } from './migrate';
import { resolveConnections, type Connections } from '../../components/lab/reference/bridge';
import type { BoardDock } from '../../components/lab/reference/shared/mcu';
import type { Mount, Turn } from '../../components/lab/reference/shared/mount';
import { createDevice, type Device, type DeviceHost, type Options } from './devices';
import { LabSim, type LabProbe } from './engine';
import { registerBusDevices } from './bus';
import { PadWiring } from './bus/pads';
import { terminalPad } from './pads';
import { boardPreset, examplePreset } from './presets';
import { localStore, STORAGE_KEYS } from '../storage';
import { t } from '../../../shared/i18n';

registerBusDevices();

export type { Turn };
/**
 * A part on the bench. Its place is in the units of the reference's scene (see `partCenter`
 * there); `turn` counts quarter turns.
 */
export interface LabPart {
  uid: string;
  def: string;
  x: number;
  y: number;
  turn: Turn;
  /** Replaces the part's name on the bench. */
  label?: string;
  /** Plugged into a breadboard: its pins are in neighbouring holes of one row, from `hole`. */
  mount?: Mount;
  /** An unversioned 74HC595 mount could match either historical footprint. */
  checkMount?: true;
  /** Saved properties (see the part's schema) and the state a running part keeps. */
  opts: Options;
}
/**
 * A jumper between two terminals: a pin of a part (`led1:A`), a hole of a breadboard
 * (`bb1:e12`) or a contact of the FPGA board (`board:75`, `board:3V3`).
 */
export interface LabWire {
  id: string;
  from: string;
  to: string;
  color?: string;
}
export interface LabLayout {
  version?: number;
  parts: LabPart[];
  wires: LabWire[];
  /** The FPGA board stands on this breadboard with its pins in the holes; loose when absent. */
  dock?: BoardDock;
}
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
}
export type WireState = 'ok' | 'unassigned' | 'direction' | 'analog';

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
  for (const directive of readCst(project)) {
    if (directive.kind !== 'IO_LOC') continue;
    const target = bits.get(directive.signal);
    const pin = Number(directive.value.split(',')[0].trim());
    if (target && Number.isInteger(pin)) result.set(pin, { ...target, signal: directive.signal });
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
    this.sim = new LabSim(design, this.hasClock ? clock!.net : null);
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
    const { unpowered, supplies, states, volts } = partPower(layout.parts, layout.wires);
    this.unpowered = unpowered;
    this.supplyVolts = volts;
    for (const [id, state] of states) this.states.set(id, state);
    this.attachAnalog(parts);
    for (const wire of [...builtinWires, ...layout.wires]) {
      const device = this.devices.get(wire.part);
      if (!device) continue;
      if (this.states.get(wire.id) === 'analog') continue;
      if (supplies.get(wire.part)?.some((pin) => pin[0] === wire.pin)) continue;
      // A dead part neither listens nor drives; its signal wires are in place for later.
      if (this.unpowered.has(wire.part)) {
        this.states.set(wire.id, this.targets.has(wire.fpga) ? 'ok' : 'unassigned');
        continue;
      }
      const pin = device.pins.findIndex((item) => item[0] === wire.pin);
      if (pin < 0) continue;
      const target = this.targets.get(wire.fpga);
      const dir = device.pins[pin][2];
      const fromFpga = dir === 'in';
      if (!target) {
        this.states.set(wire.id, 'unassigned');
        continue;
      }
      if (
        dir !== 'io' &&
        target.direction !== 'inout' &&
        (target.direction === 'output') !== fromFpga
      ) {
        this.states.set(wire.id, 'direction');
        continue;
      }
      this.states.set(wire.id, 'ok');
      // A two-way pin both listens to the pad and may pull it low.
      if (fromFpga || dir === 'io')
        device.probes[pin] = this.sim.probe(target.net, (level, cycle) =>
          device.pinChanged(pin, level, cycle),
        );
      if (dir === 'io') this.pads.attach(`${wire.part}:${pin}`, target.net);
      else if (!fromFpga) {
        const key = `${wire.part}:${pin}`;
        this.outputs.set(key, [...(this.outputs.get(key) ?? []), target.net]);
      }
    }
    for (const device of this.devices.values()) device.start();
    this.sim.refresh();
    this.frame(0);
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
    const own = this.states.get(id);
    if (own) return own;
    // A wire is as good as the pins of the parts that its net joins to the board.
    const made = [...this.connections.netWires]
      .filter(([, wires]) => wires.includes(id))
      .flatMap(([pin]) => {
        const state = this.states.get(pin);
        return state ? [state] : [];
      });
    if (!made.length) return 'ok';
    return made.includes('analog')
      ? 'analog'
      : made.includes('direction')
        ? 'direction'
        : made.includes('unassigned')
          ? 'unassigned'
          : 'ok';
  }
  cycle() {
    return this.sim.cycle;
  }
  high(probe: LabProbe) {
    return this.sim.highUntilNow(probe);
  }
  /** Pull a two-way pin of a part low (0), push it high (1) or let go (null). */
  pad(device: Device, pin: number, level: 0 | 1 | null, at?: number) {
    this.pads.drive(`${this.uids.get(device)}:${pin}`, level, at);
  }
  out(device: Device, pin: number, level: 0 | 1, at?: number) {
    const key = `${this.uids.get(device)}:${pin}`;
    for (const net of this.outputs.get(key) ?? []) this.sim.driveOutput(net, key, level, at);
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

const storageKey = (project: Project) => STORAGE_KEYS.labLayout(project.id ?? project.name);
export function loadLayout(project: Project, key = storageKey(project)): LabLayout {
  // Повреждённое или заблокированное хранилище начинает пустой стол.
  const layout = localStore.readJson(key, migrateLayout, null);
  if (layout) return layout;
  // A project made from an example with a ready bench starts with that bench.
  const preset = project.origin
    ? (examplePreset(project.origin.exampleId) ?? boardPreset(project))
    : undefined;
  return preset ?? defaultBench();
}
export function saveLayout(project: Project, layout: LabLayout, key = storageKey(project)) {
  // Без хранилища стол работает в этой сессии.
  localStore.writeJson(key, { ...layout, version: LAB_LAYOUT_VERSION });
}
