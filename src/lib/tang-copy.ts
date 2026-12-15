import { boards, pinNumber, type TangBoardId } from '../../shared/boards';
import { validateProject } from '../../shared/project-validation';
import { parseCircuit } from '../../shared/schematic';
import type { Project } from '../../shared/types';
import { syncBoardConstraints } from './circuit-board';
import { t } from './i18n';
import { applyPinEdit, plannerSourceSignals, readCst } from './pin-planner';

/** A new local project. Neither a lab bench nor compiled artifacts follow the source. */
export function copyToTang(source: Project, board: TangBoardId, name: string) {
  if (source.board === 'saylinx' || source.board === board)
    throw new Error(t('Выберите другую плату Tang.'));
  const original = boards[source.board],
    target = boards[board];
  const files = source.files.filter((file) => !/\.(cst|qsf|sdc)$/i.test(file.name));
  let project = validateProject({ name, board, top: source.top, files });
  const schematic = files.find((file) => file.name.endsWith('.ysch'));
  if (schematic) {
    const sync = syncBoardConstraints(project, null, parseCircuit(schematic.content));
    return { project: sync.project, assigned: sync.assigned, review: sync.problems };
  }
  // Port directions must be known. Never guess from names, silently pick one of
  // several pinouts, or copy device-specific IO_PORT options or bank voltages.
  const assigned: string[] = [],
    review: string[] = [];
  const signals = plannerSourceSignals(project);
  const locations = readCst(source).filter((item) => item.kind === 'IO_LOC');
  if (!signals || source.files.filter((file) => file.name.endsWith('.cst')).length !== 1)
    return { project, assigned, review: locations.map((item) => item.signal) };
  const pinBySignal = new Map<string, string | null>();
  const used = new Set<string>();
  const conflicts = new Set<string>();
  for (const { signal, value: raw } of locations) {
    const value = raw.toUpperCase();
    pinBySignal.set(signal, pinBySignal.has(signal) ? null : value);
    if (used.has(value)) conflicts.add(value);
    used.add(value);
  }
  for (const { name: signal, direction } of signals) {
    const pin = pinBySignal.get(signal);
    if (!pin || conflicts.has(pin)) {
      review.push(signal);
      continue;
    }
    const led = original.leds.indexOf(pin),
      button = original.buttons.indexOf(pin);
    let dest: string | undefined;
    if (direction === 'input' && pin === original.clock) dest = target.clock;
    if (direction === 'output' && led >= 0 && original.ledsActiveLow === target.ledsActiveLow)
      dest = target.leds[led];
    // Raw HDL may already invert its input. A schematic instead accounts for
    // this in compileCircuit() using its target board.
    if (
      direction === 'input' &&
      button >= 0 &&
      original.buttonsActiveLow === target.buttonsActiveLow
    )
      dest = target.buttons[button];
    if (!dest) {
      review.push(signal);
      continue;
    }
    project = applyPinEdit(project, signals, {
      signal,
      file: 'board.cst',
      pin: pinNumber(board, dest),
      pull: button >= 0 && target.buttonsActiveLow ? 'UP' : 'NONE',
    });
    assigned.push(`${signal} → ${dest}`);
  }
  return { project, assigned, review };
}
