import type { LabPart } from './runtime';
import type { Options } from './devices';
import { analogSensors, sensorStimulus } from './analog-sensors';
import {
  sonarDistance,
  toolAngle,
  toolFacing,
  toolHeight,
  toolKinds,
  toolStrength,
  type BenchTool,
  type ToolKind,
} from '../../components/lab/reference/src/mcu/environment';
import { turnOffset } from '../../components/lab/reference/src/mcu/scene/layout';

export interface SensorPlacement {
  center: { x: number; y?: number; z: number };
  turn: number;
  part?: { upright?: boolean };
}

type NumericEffect = { to: number } | { add: number };
type Effect =
  | { kind: 'switch'; threshold: number; active: boolean }
  | ({ kind: 'analog' } & NumericEffect)
  | ({
      kind: 'reading';
      key: 'temp' | 'humidity';
      base: number;
      min: number;
      max: number;
    } & NumericEffect)
  | { kind: 'sonar' }
  | { kind: 'obstacle' };

const activate = (threshold: number, active = true): Effect => ({
  kind: 'switch',
  threshold,
  active,
});

const effects: Readonly<Record<string, Partial<Record<ToolKind, Effect>>>> = {
  'sensor-pir': { hand: activate(0.2) },
  'sensor-reed': { magnet: activate(0.35) },
  'sensor-tilt': { shaker: activate(0.35) },
  'sensor-touch': { hand: activate(0.9) },
  'sensor-gate': { hand: activate(0.6), wheel: activate(0.5) },
  'sensor-hall': { magnet: activate(0.35) },
  'sensor-limit': { hand: activate(0.8) },
  'sensor-obstacle': { hand: { kind: 'obstacle' } },
  'sensor-flame': { burner: activate(0.15) },
  'sensor-sound': { sound: { kind: 'analog', to: 100 } },
  'sensor-water': { water: { kind: 'analog', to: 100 } },
  'sensor-vibration': { shaker: activate(0.25) },
  'sensor-light': { flashlight: { kind: 'analog', to: 100 }, uv: { kind: 'analog', to: 100 } },
  'sensor-line': { hand: activate(0.7) },
  'sensor-collision': { hand: activate(0.8) },
  'sensor-knock': { shaker: activate(0.25) },
  'sensor-shock': { shaker: activate(0.25) },
  'sensor-mercury': { shaker: activate(0.35) },
  'sensor-metal': { hand: activate(0.9) },
  'sensor-radar': { hand: activate(0.2) },
  'sensor-door': { magnet: activate(0.35, false) },
  'sensor-rain': { water: { kind: 'analog', to: 100 } },
  'sensor-mq2': { gas: { kind: 'analog', to: 7000 }, burner: { kind: 'analog', add: 3000 } },
  'sensor-mq3': { gas: { kind: 'analog', to: 8 } },
  'sensor-mq7': { gas: { kind: 'analog', to: 1500 }, burner: { kind: 'analog', add: 400 } },
  'sensor-mq135': { gas: { kind: 'analog', to: 800 } },
  'sensor-heat': { burner: { kind: 'analog', add: 90 } },
  'sensor-hall49': { magnet: { kind: 'analog', add: 100 } },
  'sensor-soil': { water: { kind: 'analog', to: 100 } },
  'sensor-uv': { uv: { kind: 'analog', to: 10 } },
  lm75: { burner: { kind: 'reading', key: 'temp', base: 25, min: -25, max: 100, add: 90 } },
  dht11: {
    burner: { kind: 'reading', key: 'temp', base: 24, min: 0, max: 50, add: 90 },
    water: { kind: 'reading', key: 'humidity', base: 45, min: 20, max: 90, to: 90 },
  },
  'hc-sr04': { hand: { kind: 'sonar' } },
};

export const STIMULUS_HALF_PERIOD_MS = 180;
export const sensorToolKinds = toolKinds.filter((kind) =>
  Object.values(effects).some((tools) => tools[kind]),
);

export function toolsForSensor(def: string): ToolKind[] {
  return toolKinds.filter((kind) => effects[def]?.[kind]);
}

/** Aim a hand at an optical or ultrasonic sensor so its test starts inside the beam. */
export function placeSensorTool(
  kind: ToolKind,
  def: string,
  { center, turn, part }: SensorPlacement,
): BenchTool {
  const tool: BenchTool = { id: kind, kind, x: center.x, z: center.z };
  if (kind !== 'hand' || (def !== 'hc-sr04' && def !== 'sensor-obstacle')) return tool;

  const height = toolHeight(tool) + (center.y ?? 0);
  const looksUp = def === 'hc-sr04' ? !part?.upright : part?.upright;
  if (looksUp) return { ...tool, height, palmDown: true };
  const offset = turnOffset(0, -22, turn);
  return {
    ...tool,
    height,
    x: center.x + offset.x,
    z: center.z + offset.z,
    angle: Math.PI - (turn * Math.PI) / 2,
  };
}

function inObstacleBeam(placement: SensorPlacement, hand: BenchTool) {
  const { center, turn, part } = placement;
  const forward = turnOffset(0, -1, turn);
  const axis = part?.upright ? { x: 0, y: 1, z: 0 } : { ...forward, y: 0 };
  const x = hand.x - center.x;
  const y = toolHeight(hand) - (part?.upright ? 6 : 5);
  const z = hand.z - center.z;
  const along = x * axis.x + y * axis.y + z * axis.z;
  const side = Math.hypot(x - along * axis.x, y - along * axis.y, z - along * axis.z);
  if (along < 6 || along > 70 || side > 12 + along * 0.35) return false;
  const palm = toolFacing(hand);
  return Math.abs(palm.x * x + palm.y * y + palm.z * z) >= 0.3 * Math.hypot(x, y, z);
}

function numericOption(opts: Options, key: string, fallback: number) {
  const value = opts[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function switchIsActive(opts: Options) {
  return Array.isArray(opts.on) && opts.on[0] === true;
}

function numericEffect(base: number, effect: NumericEffect, strength: number, side = 1) {
  return 'to' in effect
    ? base + (effect.to - base) * strength
    : base + effect.add * strength * side;
}

function magnetPole(tool: BenchTool, { x, z }: SensorPlacement['center']) {
  const angle = toolAngle(tool) - 0.5;
  return (x - tool.x) * Math.cos(angle) - (z - tool.z) * Math.sin(angle) >= 0 ? 1 : -1;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Overrides are temporary; the saved options remain the source of every manual value. */
export function effectiveSensorOpts(
  part: Pick<LabPart, 'def' | 'opts'>,
  placement: SensorPlacement,
  tools: readonly BenchTool[],
  timeMs = 0,
): Options {
  const byTool = effects[part.def];
  if (!byTool || !tools.length) return part.opts;
  let opts = part.opts;
  const { center, turn } = placement;

  for (const tool of tools) {
    const effect = byTool[tool.kind];
    if (!effect) continue;
    if (tool.kind === 'wheel' && tool.rpm === 0) continue;
    if (
      (tool.kind === 'shaker' || tool.kind === 'wheel') &&
      Math.floor(timeMs / STIMULUS_HALF_PERIOD_MS) % 2 !== 0
    )
      continue;

    if (effect.kind === 'sonar' || effect.kind === 'obstacle') {
      const hand = { ...tool, height: toolHeight(tool) - (center.y ?? 0) };
      if (effect.kind === 'sonar') {
        const cm = sonarDistance(center, turn, placement.part?.upright === true, hand);
        if (cm !== undefined && cm < numericOption(opts, 'distance', 50))
          opts = { ...opts, distance: cm };
      } else if (inObstacleBeam(placement, hand) && !switchIsActive(opts)) {
        opts = { ...opts, on: [true] };
      }
      continue;
    }

    const strength = toolStrength(tool.kind, Math.hypot(tool.x - center.x, tool.z - center.z));
    if (strength <= 0.01) continue;

    if (effect.kind === 'switch') {
      if (strength >= effect.threshold && switchIsActive(opts) !== effect.active)
        opts = { ...opts, on: [effect.active] };
    } else if (effect.kind === 'reading') {
      const base = numericOption(opts, effect.key, effect.base);
      const next = clamp(numericEffect(base, effect, strength), effect.min, effect.max);
      if (next !== base) opts = { ...opts, [effect.key]: next };
    } else {
      const model = analogSensors[part.def];
      const base = sensorStimulus(part.def, opts);
      if (!model || base === undefined) continue;
      const side = tool.kind === 'magnet' ? magnetPole(tool, center) : 1;
      const next = clamp(numericEffect(base, effect, strength, side), model.min, model.max);
      if (next !== base) opts = { ...opts, stimulus: next };
    }
  }
  return opts;
}
