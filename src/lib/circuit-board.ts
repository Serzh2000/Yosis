import type { Project } from '../../shared/types';
import { validateProject } from '../../shared/project-validation';
import {
  blocks,
  boardAssignments,
  parseCircuit,
  type BoardAssignment,
  type CircuitDocument,
} from '../../shared/schematic';
import { applyPinEdit, assignedPins, readCst, removePinDirectives } from './pin-planner';
import { mergeConstraints, withActiveConstraints } from './physical-config';
import { t } from './i18n';

/** A project with the pins of the board blocks of its schematic already assigned in the .cst. */
export function assignSchematicPins(project: Project, schematic: string): Project {
  return syncBoardConstraints(project, null, parseCircuit(schematic)).project;
}

export interface BoardSync {
  project: Project;
  constraints?: { name: string; before: string | undefined; after: string | undefined };
  /** Что назначено автоматически: «сигнал → вывод». */
  assigned: string[];
  /** Что назначить не удалось и почему. */
  problems: string[];
}

const sameAssignment = (a: BoardAssignment, b: BoardAssignment) =>
  a.signal === b.signal && a.pin === b.pin && a.direction === b.direction;

function removeSignal(project: Project, directives: ReturnType<typeof readCst>, signal: string) {
  return {
    ...project,
    files: removePinDirectives(project, directives, signal, ['IO_LOC', 'IO_PORT', 'CLOCK_LOC']),
  };
}

function hasDefaultAssignment(directives: ReturnType<typeof readCst>, assignment: BoardAssignment) {
  const commands = directives.filter((item) => item.signal === assignment.signal);
  const clock = assignment.pin === 4 && assignment.direction === 'input';
  return (
    commands.length === (clock ? 3 : 2) &&
    commands.some((item) => item.kind === 'IO_LOC' && item.value === String(assignment.pin)) &&
    commands.some(
      (item) => item.kind === 'IO_PORT' && /^IO_TYPE=LVCMOS33\s+PULL_MODE=NONE$/.test(item.value),
    ) &&
    (!clock || commands.some((item) => item.kind === 'CLOCK_LOC' && item.value === 'BUFG'))
  );
}

/** Apply the schematic's board-terminal changes to the selected constraint file. */
export function syncBoardConstraints(
  project: Project,
  previous: CircuitDocument | null,
  next: CircuitDocument,
  constraintsFile?: string,
): BoardSync {
  if (project.board === 'saylinx') return { project, assigned: [], problems: [] };
  const wanted = boardAssignments(next);
  const before = previous ? boardAssignments(previous) : [];
  const additions = wanted.filter((item) => !before.some((old) => sameAssignment(item, old)));
  const removals = before.filter((item) => !wanted.some((next) => sameAssignment(item, next)));
  if (!additions.length && !removals.length) return { project, assigned: [], problems: [] };

  const signals = wanted.map((item) => ({ name: item.signal, direction: item.direction }));
  const ports = new Set(
    next.nodes.filter((node) => blocks[node.kind].port).map((node) => node.name),
  );
  const active =
    project.files.find((file) => file.name === constraintsFile && file.name.endsWith('.cst')) ??
    project.files.find((file) => file.name.endsWith('.cst'));
  const file = active?.name ?? 'board.cst';
  let current = withActiveConstraints(project, file);
  const assigned: string[] = [];
  const problems: string[] = [];
  for (const old of removals) {
    const directives = readCst(current);
    if (hasDefaultAssignment(directives, old))
      current = removeSignal(current, directives, old.signal);
  }
  for (const item of additions) {
    const directives = readCst(current);
    // Treat existing directives for the scalar name or its [0] alias as authored constraints.
    if (
      directives.some(
        (value) => value.signal === item.signal || value.signal === `${item.signal}[0]`,
      )
    )
      continue;
    const holder = directives.find(
      (value) => value.kind === 'IO_LOC' && assignedPins([value]).includes(item.pin),
    );
    if (holder && (previous || ports.has(holder.signal.replace(/\[\d+\]$/, '')))) {
      problems.push(
        t('Вывод {pin} уже занят портом {signal}. Для {signal2} назначение не добавлено.', {
          pin: item.pin,
          signal: holder.signal,
          signal2: item.signal,
        }),
      );
      continue;
    }
    try {
      // Initial example seeding may replace template constraints for ports absent from the example.
      const available = holder ? removeSignal(current, directives, holder.signal) : current;
      const edited = applyPinEdit(available, signals, {
        signal: item.signal,
        pin: item.pin,
        file,
        pull: 'NONE',
      });
      validateProject(mergeConstraints(project, edited));
      current = edited;
      assigned.push(`${item.signal} → ${item.pin}`);
    } catch (error) {
      problems.push(
        error instanceof Error
          ? error.message
          : t('{signal}: назначение не удалось.', { signal: item.signal }),
      );
    }
  }
  const after = current.files.find((source) => source.name === file)?.content;
  if (active?.content === after) return { project, assigned, problems };
  return {
    project: mergeConstraints(project, current),
    constraints: { name: file, before: active?.content, after },
    assigned,
    problems,
  };
}
