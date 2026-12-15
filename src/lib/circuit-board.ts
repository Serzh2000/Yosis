import type { Project } from '../../shared/types';
import { boards, pinLocation, tangIoType, type TangBoardId } from '../../shared/boards';
import { validateProject } from '../../shared/project-validation';
import {
  blocks,
  boardAssignments,
  unavailableBoardPart,
  parseCircuit,
  type BoardAssignment,
  type CircuitDocument,
} from '../../shared/schematic';
import { applyPinEdit, assignedPins, readCst, removePinDirectives } from './pin-planner';
import { mergeConstraints, withActiveConstraints } from './physical-config';
import { t } from './i18n';
import { defaultPull } from './tang-pins';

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

function schematicPull(board: TangBoardId, pin: number) {
  // Keep the exact 20K template, so undo and deletion still recognise older assignments.
  return board === 'tangnano20k' ? 'NONE' : defaultPull(board, pin);
}

function hasDefaultAssignment(
  board: TangBoardId,
  directives: ReturnType<typeof readCst>,
  assignment: BoardAssignment,
) {
  const commands = directives.filter((item) => item.signal === assignment.signal);
  const address = pinLocation(board, assignment.pin);
  const clock = address === boards[board].clock && assignment.direction === 'input';
  const standard = tangIoType(board, assignment.pin);
  const pull = schematicPull(board, assignment.pin);
  return (
    commands.length === (clock ? 3 : 2) &&
    commands.some((item) => item.kind === 'IO_LOC' && item.value === address) &&
    commands.some(
      (item) =>
        item.kind === 'IO_PORT' &&
        item.value.replace(/\s+/g, ' ') === `IO_TYPE=${standard} PULL_MODE=${pull}`,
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
  const board = project.board;
  const wanted = boardAssignments(next, board);
  const before = previous ? boardAssignments(previous, board) : [];
  const problems: string[] = [];
  const priorNodes = new Map(previous?.nodes.map((node) => [node.id, node]));
  for (const node of next.nodes) {
    if (node.kind !== 'led' && node.kind !== 'ledbank' && node.kind !== 'button') continue;
    const old = priorNodes.get(node.id);
    if (
      old?.kind === node.kind &&
      old.params.index === node.params.index &&
      old.params.which === node.params.which
    )
      continue;
    if (!blocks[node.kind].port?.board?.(node.params, node.name, board).length) {
      problems.push(unavailableBoardPart(node, board));
    }
  }
  const additions = wanted.filter((item) => !before.some((old) => sameAssignment(item, old)));
  const removals = before.filter((item) => !wanted.some((next) => sameAssignment(item, next)));
  if (!additions.length && !removals.length) return { project, assigned: [], problems };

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
  for (const old of removals) {
    const directives = readCst(current);
    if (hasDefaultAssignment(board, directives, old))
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
      (value) => value.kind === 'IO_LOC' && assignedPins([value], board).includes(item.pin),
    );
    if (holder && (previous || ports.has(holder.signal.replace(/\[\d+\]$/, '')))) {
      problems.push(
        t('Вывод {pin} уже занят портом {signal}. Для {signal2} назначение не добавлено.', {
          pin: pinLocation(board, item.pin),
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
        pull: schematicPull(board, item.pin),
      });
      validateProject(mergeConstraints(project, edited));
      current = edited;
      assigned.push(`${item.signal} → ${pinLocation(board, item.pin)}`);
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
