import type { LabDesign } from '../../../shared/lab';
import type { Project } from '../../../shared/types';
import { applyPinEdit, constraintPort, readCst } from '../pin-planner';
import { portBitName } from '../virtual-board';
import type { PinDir } from './catalog';

/** The popover and the inspector must offer and apply the same unassigned port bits. */
export function wireAssignment(
  project: Project,
  design: LabDesign,
  pin: number,
  direction: PinDir,
) {
  const candidates = design.ports
    .filter((port) =>
      direction === 'in' ? port.direction !== 'input' : port.direction !== 'output',
    )
    .flatMap((port) => {
      const bus = { ...port, width: port.bits.length, upto: Number(port.upto) };
      return port.bits.map((_, bit) => ({
        name: portBitName(bus, bit),
        direction: port.direction,
      }));
    });
  const free = new Map(candidates.map((signal) => [signal.name, signal]));
  for (const directive of readCst(project)) {
    if (directive.kind !== 'IO_LOC') continue;
    // A scalar may already be assigned as either "out" or "out[0]" in the CST.
    const placed = constraintPort(directive.signal, free);
    if (placed) free.delete(placed.name);
  }
  const file = project.files.find((item) => item.name.endsWith('.cst'))?.name ?? 'board.cst';
  return {
    signals: [...free.keys()],
    assign: (signal: string) =>
      applyPinEdit(project, [...free.values()], { signal, pin, file, pull: 'NONE' }),
  };
}
