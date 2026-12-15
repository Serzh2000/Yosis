import { pinLocation, tangIoType } from '../../../../shared/boards';
import type { Device } from '../../../lib/lab/devices';
import { partById, partSupplyPins, type PartOptions } from '../../../lib/lab/catalog';
import {
  binarySensorOn,
  boundSensorValue,
  sensorFields,
  sensorFieldValue,
} from '../../../lib/lab/sensor-controls';
import { headerByFpgaFor } from '../../../lib/lab/pads';
import { PS2_KEY_IDS } from './shared/ps2-layout';
import {
  BOARD_BUTTONS,
  BOARD_LEDS,
  type LabLayout,
  type LabPart,
  type LabRuntime,
} from '../../../lib/lab/runtime';
import type { Hd44780 } from '../../../lib/lab/bus/hd44780';
import { partCatalog } from './shared/catalog';
import type { DeviceState, GpioState, SimulationFrame } from './shared/mcu';
import type { CircuitSolution, NetValue } from './shared/sim/circuit';
import { circuitPart } from './bridge';

/** Digital nets between components default to 3.3 V. FPGA outputs follow the bank. */
const SUPPLY = 3.3;
const BANK_VOLTS = { LVCMOS15: 1.5, LVCMOS18: 1.8, LVCMOS25: 2.5, LVCMOS33: 3.3 };
const EMPTY: DeviceState = { powered: false };

/** Segments a..g (bits 0…6) of the hexadecimal digits, as a seven-segment display shows them. */
const SEGMENTS = [
  0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71,
];
const lit = (level: number | undefined) => ((level ?? 0) > 0.5 ? 1 : 0);
const bits = (levels: readonly number[]) =>
  levels.reduce((mask, level, index) => mask | (lit(level) << index), 0);

/** What the picture of a part shows right now, from the numbers the device keeps in its view. */
function stateOf(device: Device, part: LabPart, powered: boolean): DeviceState | undefined {
  const view = device.view as Record<string, unknown>;
  const def = device.def;
  const base: DeviceState = { powered };
  switch (def.kind) {
    case 'light': {
      const b = (view.b as number[] | undefined) ?? [];
      if (device.shape === 'ring') {
        const [r, g, bl] = rgb(partCatalog[circuitPart(part).kind].color);
        return {
          ...base,
          colors: b.map((value) => {
            const k = Math.min(1, Math.max(0, value));
            return (Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(bl * k);
          }),
        };
      }
      return base;
    }
    case 'scan': {
      const b = (view.b as number[][] | undefined) ?? [];
      const rows = b.map((levels) => bits(levels));
      if (device.shape === 'seg') return { ...base, displayOn: true, intensity: 7, matrix: rows };
      // A dot matrix: a row is its bits, the leftmost column the highest.
      const width = b[0]?.length ?? 8;
      return {
        ...base,
        displayOn: true,
        intensity: 15,
        matrix: b.map((levels) =>
          levels.reduce((mask, level, column) => mask | (lit(level) << (width - 1 - column)), 0),
        ),
      };
    }
    case 'number': {
      const value = (view.value as number | undefined) ?? 0;
      if (device.shape === 'bcd7') return base;
      if (device.shape === 'hex')
        return { ...base, displayOn: true, intensity: 7, matrix: [SEGMENTS[value & 15]] };
      const text = String(value).padStart(3, ' ');
      return {
        ...base,
        displayOn: true,
        intensity: 7,
        matrix: [...text].map((ch) => (ch === ' ' ? 0 : SEGMENTS[Number(ch)])),
      };
    }
    case 'counter': {
      const digits = (view.digits as number | undefined) ?? 4;
      const text = String(view.count ?? 0).padStart(digits, '0');
      return {
        ...base,
        displayOn: true,
        intensity: 7,
        matrix: [...text.slice(-digits)].map((ch) => SEGMENTS[Number(ch)]),
      };
    }
    case 'buzzer': {
      const frequency = (view.frequency as number | undefined) ?? 0;
      return { ...base, frequencyHz: frequency, active: frequency > 0 ? 1 : 0 };
    }
    case 'gauge': {
      const duty = (view.duty as number | undefined) ?? 0;
      if (device.shape === 'servo') {
        const angle = view.angle as number | null;
        return { ...base, angle: angle ?? 90 };
      }
      return { ...base, motors: [duty], channels: [duty > 0.5 ? 1 : 0], active: duty };
    }
    case 'analyzer': {
      const window = (view.window as number | undefined) ?? 1;
      const from = (view.from as number | undefined) ?? 0;
      const channels =
        (view.channels as
          | { wired: boolean; start: number; edges: { cycle: number; level: number }[] | null }[]
          | undefined) ?? [];
      return {
        ...base,
        waves: channels.map((channel) => ({
          wired: channel.wired,
          start: channel.start ? 1 : 0,
          edges:
            channel.edges?.map((edge): [number, 0 | 1] => [
              Math.min(1, Math.max(0, (edge.cycle - from) / window)),
              edge.level ? 1 : 0,
            ]) ?? null,
        })),
      };
    }
    case 'stepper':
      return {
        ...base,
        angle: (view.angle as number | undefined) ?? 0,
        motors: [0],
        matrix: [bits((view.coils as number[] | undefined) ?? [])],
      };
    case 'sr595': {
      const latch = (view.latch as number | undefined) ?? 0;
      return {
        ...base,
        displayOn: true,
        lights: Array.from({ length: 8 }, (_, i) => (latch >> i) & 1),
      };
    }
    case 'uart':
      return {
        ...base,
        text: String(view.text ?? '')
          .split(/\r\n?|\n/)
          .flatMap((line) => line.match(/.{1,18}/gu) ?? [''])
          .slice(-6),
      };
    case 'bus':
      return busState(device, view, base);
  }
  return base;
}

function rgb(color: string): [number, number, number] {
  const value = Number.parseInt(color.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function busState(device: Device, view: Record<string, unknown>, base: DeviceState): DeviceState {
  switch (device.params.model) {
    case 'ssd1306':
      return {
        ...base,
        displayOn: Boolean(view.awake && view.pump),
        pixels: Array.from(view.pixels as Uint8Array),
      };
    case 'lcd-i2c':
    case 'lcd-parallel': {
      const lcd = view.lcd as Hd44780;
      const rows = view.rows as number;
      const columns = view.columns as number;
      const glyphs: number[] = [];
      for (let code = 0; code < 8; code++) glyphs.push(...lcd.glyph(code));
      const text = Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (_, column) => {
          const code = lcd.charAt(row, column);
          return String.fromCharCode(code < 0x10 ? 0xe000 + (code & 7) : code);
        }).join(''),
      );
      return {
        ...base,
        displayOn: Boolean(view.displayOn),
        backlight: Boolean(view.backlight),
        text,
        glyphs,
      };
    }
    case 'tm1637': {
      const digits = Array.from(view.digits as ArrayLike<number>);
      const intensity = (view.brightness as number | undefined) ?? 7;
      return { ...base, displayOn: Boolean(view.on), intensity, matrix: digits };
    }
    case 'max7219': {
      const intensity = view.test ? 15 : ((view.intensity as number | undefined) ?? 0);
      const on = Boolean(view.test || !view.shutdown);
      if (device.shape === 'bus-digits')
        return {
          ...base,
          displayOn: on,
          intensity,
          matrix: Array.from(view.segments as ArrayLike<number>).reverse(),
        };
      return {
        ...base,
        displayOn: on,
        intensity,
        matrix: Array.from(view.rows as ArrayLike<number>),
      };
    }
    case 'ws2812': {
      const colors = view.colors as ArrayLike<number>;
      const count = view.count as number;
      return {
        ...base,
        colors: Array.from(
          { length: count },
          (_, i) => (colors[i * 3] << 16) | (colors[i * 3 + 1] << 8) | colors[i * 3 + 2],
        ),
      };
    }
  }
  return base;
}

/** How bright each LED of a part burns: the order the picture of the part takes them in. */
function ledsOf(device: Device): number[] {
  const view = device.view as Record<string, unknown>;
  if (device.def.kind === 'light' && device.shape !== 'ring')
    return [...((view.b as number[] | undefined) ?? [])];
  if (device.def.kind === 'bicolor') return [...((view.b as number[] | undefined) ?? [])];
  if (device.def.kind === 'number' && device.shape === 'bcd7') {
    const value = (view.value as number | undefined) ?? 0;
    const decoded = value < 10 && view.wired ? SEGMENTS[value] : 0;
    return Array.from({ length: 8 }, (_, bit) => (decoded >> bit) & 1);
  }
  return [];
}

export interface Live {
  frame: SimulationFrame;
  solution: CircuitSolution;
  boardLeds: number[];
  /** Board keys in the same order as the profile's button pins. */
  boardKeys: boolean[];
  /** The part's value and values as the scene draws its controls; absent when the part has none. */
  inputs: Map<string, { value?: number; values?: number[] }>;
}

/** The range a control of the reference's part moves over. */
function range(part: LabPart) {
  const control = partCatalog[circuitPart(part).kind].control;
  return { min: control.min ?? 0, max: control.max ?? 1 };
}

/** Manual controls on the 3D part edit the same saved stimulus as the side card. */
export function sceneSensorChange(
  part: LabPart,
  value: number,
  index?: number,
): PartOptions | undefined {
  const def = partById.get(part.def)!;
  const { min, max } = range(part);
  const field = sensorFields(part.def).find((entry) => entry.extra === index);
  if (field) {
    const scaled =
      field.key === 'stimulus'
        ? field.min + ((value - min) / (max - min)) * (field.max - field.min)
        : value;
    return { [field.key]: boundSensorValue(field, scaled) };
  }
  if (def.shape === 'sensor') return { on: [value >= (min + max) / 2] };
  return undefined;
}

function sensorInput(
  part: LabPart,
  opts: PartOptions,
): { value?: number; values?: number[] } | undefined {
  const fields = sensorFields(part.def);
  const field = fields.find((entry) => entry.extra === undefined);
  if (field) {
    const value = sensorFieldValue(part.def, opts, field);
    const { min, max } = range(part);
    return {
      value:
        field.key === 'stimulus'
          ? min + ((value - field.min) / (field.max - field.min)) * (max - min)
          : value,
    };
  }
  if (fields.length)
    return { values: fields.map((entry) => sensorFieldValue(part.def, opts, entry)) };
  if (partById.get(part.def)?.shape === 'sensor') {
    const { min, max } = range(part);
    return { value: binarySensorOn(opts) ? max : min };
  }
  return undefined;
}

/** The value the scene draws a part's control with, from the device's own state. */
export function inputOf(part: LabPart, device: Device | undefined): number | undefined {
  if (!device) return undefined;
  const view = device.view as Record<string, unknown>;
  switch (device.def.kind) {
    case 'switch': {
      const on = (view.on as boolean[] | undefined) ?? [];
      return on.length > 1 ? bits(on.map(Number)) : on[0] ? 1 : 0;
    }
    case 'dial': {
      const { max } = range(part);
      const top = device.params.max as number;
      return Math.round(((view.value as number | undefined) ?? 0) * (max / top));
    }
    case 'encoder': {
      // The scene's knob turns over -100 … 100 clicks; the device itself counts without a limit.
      const { min, max } = range(part);
      return Math.min(max, Math.max(min, (view.position as number | undefined) ?? 0));
    }
    case 'keypad': {
      // The key held down, 1 … rows × columns by rows, or 0 for none.
      const keys = device.params.keys as string[];
      const held = ((view.pressed as string[] | undefined) ?? [])[0];
      if (!held) return 0;
      const [row, column] = held.split(',').map(Number);
      return row! * keys[0]!.length + column! + 1;
    }
  }
  if (device.params.model === 'ps2') {
    const held = heldKey.get(device);
    return held ? PS2_KEY_IDS.indexOf(held) + 1 : 0;
  }
  return undefined;
}

/** The key of a PS/2 keyboard that is held down now, by device: the keyboard keeps no such state. */
const heldKey = new WeakMap<Device, string>();

/** A change of a control in the scene, as the action the device understands. */
export function actionFor(
  part: LabPart,
  device: Device,
  value: number,
): [name: string, value: unknown][] {
  const view = device.view as Record<string, unknown>;
  switch (device.def.kind) {
    case 'switch': {
      const on = (view.on as boolean[] | undefined) ?? [];
      if (on.length > 1) {
        const actions: [string, unknown][] = [];
        on.forEach((was, pin) => {
          const now = ((value >> pin) & 1) === 1;
          if (now !== was) actions.push(['set', { pin, on: now }]);
        });
        return actions;
      }
      return [['set', { pin: 0, on: value > 0 }]];
    }
    case 'dial': {
      const top = device.params.max as number;
      const scaled = Math.round((value * top) / range(part).max);
      return [['step', scaled - ((view.value as number | undefined) ?? 0)]];
    }
    case 'encoder': {
      // Each click of the knob is one detent: a full quadrature period on A and B.
      const now = (view.position as number | undefined) ?? 0,
        clicks = Math.max(-50, Math.min(50, Math.round(value) - now));
      return Array.from({ length: Math.abs(clicks) }, () => ['turn', Math.sign(clicks)]);
    }
    case 'keypad': {
      const keys = device.params.keys as string[],
        columns = keys[0]!.length,
        actions: [string, unknown][] = [];
      for (const held of (view.pressed as string[] | undefined) ?? [])
        actions.push(['key', { key: held, on: false }]);
      if (value > 0)
        actions.push([
          'key',
          { key: `${Math.floor((value - 1) / columns)},${(value - 1) % columns}`, on: true },
        ]);
      return actions;
    }
  }
  if (device.params.model === 'ps2') {
    // The key held down is remembered, so that letting it go sends the release of that key.
    const actions: [string, unknown][] = [],
      before = heldKey.get(device);
    if (before) actions.push(['key', { id: before, on: false }]);
    const next = value > 0 ? PS2_KEY_IDS[Math.round(value) - 1] : undefined;
    if (next) actions.push(['key', { id: next, on: true }]);
    if (next) heldKey.set(device, next);
    else heldKey.delete(device);
    return actions;
  }
  return [];
}

const gpio = (id: string, level: 0 | 1, mode: GpioState['mode']): GpioState => ({
  id,
  mode,
  level,
  duty: level,
});

/** The numbers the scene draws a moment of the running design from. */
export function liveOf(
  runtime: LabRuntime | null,
  layout: LabLayout,
  sensorOpts?: ReadonlyMap<string, PartOptions>,
): Live {
  const values = new Map<string, NetValue>();
  const leds: Record<string, number[]> = {};
  const devices: Record<string, DeviceState> = {};
  const inputs: Live['inputs'] = new Map();
  const pins: GpioState[] = [];
  const conflictedWires = new Set<string>();
  for (const part of layout.parts) {
    const input = sensorInput(part, sensorOpts?.get(part.uid) ?? part.opts);
    if (input) inputs.set(part.uid, input);
  }
  if (runtime) {
    const headerByFpga = headerByFpgaFor(runtime.board);
    for (const [fpga, target] of runtime.targets) {
      if (!headerByFpga.has(fpga)) continue;
      const location = pinLocation(runtime.board, fpga);
      if (runtime.terminalLevel(`board:${location}`) === null) continue;
      const level = runtime.sim.values[target.net] ? 1 : 0;
      pins.push(gpio(location, level, target.direction === 'input' ? 'INPUT' : 'OUTPUT'));
    }
    for (const part of layout.parts) {
      const device = runtime.devices.get(part.uid);
      if (!device) continue;
      const powered = !runtime.unpowered.has(part.uid);
      const supply = runtime.supplyVoltage(part.uid);
      for (const [pin, , polarity] of partSupplyPins(partById.get(part.def)!, part.opts))
        values.set(`${part.uid}:${pin}`, voltage(polarity === 'vcc' ? supply : 0));
      for (const [pin] of device.def.analogPins ?? []) {
        const terminal = `${part.uid}:${pin}`;
        const volts = runtime.analogVoltage(terminal);
        if (volts !== undefined) values.set(terminal, voltage(volts));
      }
      for (const [pin] of device.pins) {
        const terminal = `${part.uid}:${pin}`;
        const level = runtime.terminalLevel(terminal);
        if (level !== undefined) values.set(terminal, digitalValue(level));
      }
      devices[part.uid] = stateOf(device, part, powered) ?? EMPTY;
      leds[part.uid] = powered ? ledsOf(device) : [];
      if (!inputs.has(part.uid)) {
        const value = inputOf(part, device);
        if (value !== undefined) inputs.set(part.uid, { value });
      }
    }
    for (const { id: pin, fpga } of runtime.connections.wires) {
      if (!runtime.connections.netWires.get(pin)?.length) continue;
      const target = runtime.targets.get(fpga);
      const level = target && runtime.sim.values[target.net] ? 1 : 0;
      const value = values.get(pin);
      const supply =
        target?.direction === 'output' ? BANK_VOLTS[tangIoType(runtime.board, fpga)] : SUPPLY;
      if (!value) values.set(pin, voltage(level * supply, level));
      else if (
        supply !== SUPPLY &&
        value.level === 1 &&
        !value.conflict &&
        value.voltage === SUPPLY
      )
        values.set(pin, { ...value, voltage: supply });
    }
    if (runtime.wiringConflict)
      for (const wire of layout.wires)
        if (runtime.wireState(wire.id) === 'conflict') conflictedWires.add(wire.id);
  }
  const boardLeds = runtime
    ? [...((runtime.devices.get(BOARD_LEDS)?.view.b as number[] | undefined) ?? [])]
    : [];
  return {
    frame: {
      time: runtime ? (runtime.sim.cycle / runtime.clockHz) * 1000 : 0,
      pins,
      serial: '',
      edges: [],
      devices,
    },
    solution: { values, conflictedWires, nets: new Map(), inputs: {}, leds, diagnostics: [] },
    boardLeds,
    boardKeys: runtime
      ? [...((runtime.devices.get(BOARD_BUTTONS)?.view.on as boolean[] | undefined) ?? [])]
      : [],
    inputs,
  };
}

function digitalValue(level: 0 | 1 | null): NetValue {
  return level === null
    ? { level: null, voltage: null, duty: 0, conflict: true, driven: true }
    : voltage(level * SUPPLY, level);
}

function voltage(volts: number, level: 0 | 1 = volts > 1 ? 1 : 0): NetValue {
  return { level, voltage: volts, duty: level, conflict: false, driven: true };
}
