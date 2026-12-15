import type { Project, SimulationConfig, YosysNetlist } from '../../shared/types';
import { boards, pinNumber, type TangBoardId } from '../../shared/boards';
import { readCst } from './pin-planner';
import { withActiveConstraints } from './physical-config';
import { portBitName, simulationDefaults, type BoardPort, type LogicLevel } from './virtual-board';

/** One bit of a top-level port. */
export interface BitRef {
  port: string;
  bit: number;
  /** The name as it is written in the .cst file (`led_n[0]`). */
  signal: string;
}
export interface LedBinding {
  index: number;
  pin: number;
  ref: BitRef | null;
  /** The LED lights when the pin is 0. */
  activeLow: boolean;
}
export type ButtonId = `S${number}`;
export interface BoardWiring {
  leds: LedBinding[];
  buttons: Record<ButtonId, BitRef | null>;
  buttonsActiveLow: boolean;
  /** Input port wired to the onboard oscillator. */
  clock: string | null;
  /** The .cst file assigns at least one board part. */
  fromConstraints: boolean;
}

/** Every spelling of a bit that a .cst file may use, for the ports of the top module. */
export function signalIndex(ports: BoardPort[]): Map<string, BitRef> {
  const result = new Map<string, BitRef>();
  for (const port of ports) {
    for (let bit = 0; bit < port.width; bit++) {
      const signal = portBitName(port, bit);
      const ref = { port: port.name, bit, signal };
      result.set(signal, ref);
      if (port.width === 1) result.set(`${port.name}[${port.offset ?? 0}]`, ref);
    }
  }
  return result;
}

/** Ports connected to board pins by the project's .cst files. */
export function deriveWiring(project: Project, ports: BoardPort[]): BoardWiring {
  const id = project.board === 'saylinx' ? 'tangnano20k' : project.board;
  const board = boards[id];
  const index = signalIndex(ports);
  const direction = new Map(ports.map((port) => [port.name, port.direction]));
  const pins = new Map<number, BitRef>();
  for (const directive of readCst(withActiveConstraints(project))) {
    if (directive.kind !== 'IO_LOC') continue;
    const ref = index.get(directive.signal);
    const pin = pinNumber(id, directive.value);
    if (ref && Number.isInteger(pin) && !pins.has(pin)) pins.set(pin, ref);
  }
  const wired = (location: string, wanted: 'input' | 'output') => {
    const ref = pins.get(pinNumber(id, location));
    return ref && direction.get(ref.port) === wanted ? ref : null;
  };
  const leds = board.leds.map((pin, i) => ({
    index: i,
    pin: pinNumber(id, pin),
    ref: wired(pin, 'output'),
    activeLow: board.ledsActiveLow,
  }));
  const buttons: BoardWiring['buttons'] = {};
  board.buttons.forEach((location, index) => {
    buttons[`S${index + 1}`] = wired(location, 'input');
  });
  const clockRef = wired(board.clock, 'input');
  const clockPort = clockRef && ports.find((port) => port.name === clockRef.port)?.width === 1;
  return {
    leds,
    buttons,
    buttonsActiveLow: board.buttonsActiveLow,
    clock: clockPort ? clockRef.port : null,
    fromConstraints:
      leds.some((led) => led.ref) || Object.values(buttons).some(Boolean) || !!clockPort,
  };
}

/** Manual override: show consecutive bits of one output on the board's LED channels. */
export function manualLeds(
  ports: BoardPort[],
  output: string,
  firstBit: number,
  activeLow: boolean,
  board: TangBoardId = 'tangnano20k',
): LedBinding[] {
  const port = ports.find((item) => item.name === output && item.direction === 'output');
  return boards[board].leds.map((pin, i) => {
    const bit = firstBit + i;
    return {
      index: i,
      pin: pinNumber(board, pin),
      activeLow,
      ref:
        port && bit >= 0 && bit < port.width
          ? { port: port.name, bit, signal: portBitName(port, bit) }
          : null,
    };
  });
}

export type LedState = 'on' | 'off' | 'unknown';
/** `unknown` covers X and Z: the LED is neither clearly on nor off. */
export function ledState(level: LogicLevel | null, activeLow: boolean): LedState {
  if (level === null || level === 'x' || level === 'z') return 'unknown';
  return (level === '0') === activeLow ? 'on' : 'off';
}

export function levelOfBinary(binary: string | undefined, bit: number): LogicLevel {
  if (!binary || bit < 0 || bit >= binary.length) return 'x';
  const char = binary.toLowerCase().at(-(bit + 1));
  return char === '0' || char === '1' || char === 'z' ? char : 'x';
}

/** Port values are decimal strings (as in SimulationConfig.inputs). */
export function readInputBit(value: string | undefined, bit: number): 0 | 1 {
  try {
    return (BigInt(value ?? '0') >> BigInt(bit)) & 1n ? 1 : 0;
  } catch {
    return 0;
  }
}
export function writeInputBit(value: string | undefined, bit: number, level: 0 | 1): string {
  let number: bigint;
  try {
    number = BigInt(value ?? '0');
  } catch {
    number = 0n;
  }
  const mask = 1n << BigInt(bit);
  return (level ? number | mask : number & ~mask).toString();
}

/**
 * A button must stay pressed for at least one whole clock period, otherwise a quick click
 * pressed and released inside the same period would leave no trace in the simulation.
 */
export function releaseCycle(pressedAt: number | undefined, now: number): number {
  return pressedAt === undefined ? now : Math.max(now, pressedAt + 1);
}

/** Registers, latches and memories make the output depend on history, not only on the inputs. */
export function hasStateElements(
  rtl: YosysNetlist | undefined,
  top: string,
  seen = new Set<string>(),
): boolean {
  const module = rtl?.modules[top];
  if (!module || seen.has(top)) return false;
  seen.add(top);
  return Object.values(module.cells).some((cell) => {
    if (cell.type.startsWith('$')) return /dff|latch|^\$mem|^\$sr$/.test(cell.type);
    return hasStateElements(rtl, cell.type, seen);
  });
}

export function inputKey(values: Record<string, string>): string {
  return JSON.stringify(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
}

export interface BoardSimulationSetup {
  /** `null` for purely combinational designs: the board then reacts to inputs immediately. */
  clock: string | null;
  config: SimulationConfig;
  /** An onboard button supplies the reset instead of the testbench generator. */
  resetOnButton: string | null;
  seedStimuli: NonNullable<SimulationConfig['stimuli']>;
}

/** Simulation settings for the virtual board, taking the real board wiring into account. */
export function boardSimulationSetup(
  ports: BoardPort[],
  wiring: BoardWiring,
): BoardSimulationSetup {
  const defaults = simulationDefaults(ports);
  const clock = wiring.clock ?? defaults.clock;
  const resetPort = defaults.reset && defaults.reset !== clock ? defaults.reset : null;
  const resetButton = Object.values(wiring.buttons).find((ref) => ref && ref.port === resetPort);
  const inputs = Object.fromEntries(
    ports
      .filter((port) => port.direction === 'input' && port.name !== clock)
      .map((port) => [port.name, /^(enable|en|ce)$/i.test(port.name) ? '1' : '0']),
  );
  for (const button of Object.values(wiring.buttons))
    if (button && button.port !== clock)
      inputs[button.port] = writeInputBit(
        inputs[button.port],
        button.bit,
        wiring.buttonsActiveLow ? 1 : 0,
      );
  if (!clock) {
    return {
      clock: null,
      resetOnButton: null,
      seedStimuli: [],
      config: {
        clock: null,
        reset: null,
        resetActiveLow: false,
        resetCycles: 0,
        cycles: 2,
        periodNs: 10,
        inputs,
      },
    };
  }
  const resetOnButton = resetPort && resetButton ? resetPort : null;
  const generated = resetPort && !resetOnButton ? resetPort : null;
  if (generated) delete inputs[generated];
  const seedStimuli: BoardSimulationSetup['seedStimuli'] = [];
  if (resetOnButton && defaults.resetActiveLow === wiring.buttonsActiveLow) {
    // Hold the reset button for the first cycles so registers start from a known state.
    const released = inputs[resetOnButton];
    inputs[resetOnButton] = wiring.buttonsActiveLow ? '0' : '1';
    seedStimuli.push({ cycle: defaults.resetCycles, inputs: { [resetOnButton]: released } });
  }
  return {
    clock,
    resetOnButton,
    seedStimuli,
    config: {
      clock,
      reset: generated,
      resetActiveLow: defaults.resetActiveLow,
      resetCycles: generated ? defaults.resetCycles : 0,
      cycles: defaults.cycles,
      periodNs: defaults.periodNs,
      inputs,
    },
  };
}
