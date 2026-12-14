import type { Project } from '../../shared/types';
import { builtinTruthTableScenario } from './builtin-scenarios';
import { simulationDefaults, type BoardPort, type InputScenario } from './virtual-board';

export type ManualSequence = InputScenario & { mode: 'manual'; timeMode: 'cycles' | 'ns' };

export interface SimulationSetup {
  clockChoice?: string;
  resetChoice?: string;
  resetActiveLow?: boolean;
  resetCycles: number;
  sequence: ManualSequence | { mode: 'sweep' };
}

export function constantSequence(ports: BoardPort[]): ManualSequence {
  return {
    mode: 'manual',
    timeMode: 'cycles',
    cycles: 32,
    inputs: simulationDefaults(ports).inputs,
    stimuli: [],
  };
}

export function initialSimulationSetup(project: Project, ports: BoardPort[]): SimulationSetup {
  return {
    resetCycles: simulationDefaults(ports).resetCycles,
    sequence: builtinTruthTableScenario(project, ports)
      ? { mode: 'sweep' }
      : constantSequence(ports),
  };
}

function isActiveLowReset(name: string): boolean {
  return /(?:_n|rstn|resetn)$/i.test(name);
}

export function simulationRoles(ports: BoardPort[], setup: SimulationSetup) {
  const defaults = simulationDefaults(ports);
  const clock = setup.clockChoice ?? (defaults.clock !== setup.resetChoice ? defaults.clock : null);
  const reset = setup.resetChoice ?? (defaults.reset !== clock ? defaults.reset : null);
  return {
    clock: clock ?? '',
    reset: reset ?? '',
    resetActiveLow: !!reset && (setup.resetActiveLow ?? isActiveLowReset(reset)),
  };
}

/** Keep assignments and draft values that still fit the rebuilt interface. */
export function reconcileSimulationSetup(
  setup: SimulationSetup,
  previousPorts: BoardPort[],
  ports: BoardPort[],
): SimulationSetup {
  const widths = new Map(ports.map(({ name, width }) => [name, width]));
  const previousWidths = new Map(previousPorts.map(({ name, width }) => [name, width]));
  const next = { ...setup };
  if (next.clockChoice && widths.get(next.clockChoice) !== 1) next.clockChoice = undefined;
  if (next.resetChoice && widths.get(next.resetChoice) !== 1) next.resetChoice = undefined;
  if (simulationRoles(ports, next).reset !== simulationRoles(previousPorts, setup).reset)
    next.resetActiveLow = undefined;
  if (setup.sequence.mode === 'sweep') {
    return ports.length ? next : { ...next, sequence: constantSequence(ports) };
  }

  function retainedInputs(values: Record<string, string>) {
    return Object.fromEntries(
      Object.entries(values).filter(([name, value]) => {
        const width = widths.get(name);
        if (width === undefined) return false;
        const literal = value.trim();
        return (
          width >= (previousWidths.get(name) ?? 0) ||
          !/^(?:\d+|0x[\da-f]+|0b[01]+)$/i.test(literal) ||
          BigInt(literal) < 1n << BigInt(width)
        );
      }),
    );
  }
  next.sequence = {
    ...setup.sequence,
    inputs: { ...simulationDefaults(ports).inputs, ...retainedInputs(setup.sequence.inputs) },
    stimuli: setup.sequence.stimuli.flatMap((event) => {
      const inputs = retainedInputs(event.inputs);
      return Object.keys(inputs).length || !Object.keys(event.inputs).length
        ? [{ ...event, inputs }]
        : [];
    }),
  };
  return next;
}
