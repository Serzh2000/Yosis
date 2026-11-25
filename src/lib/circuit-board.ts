import type { Project } from '../../shared/types';
import {
  blocks,
  boardAssignments,
  parseCircuit,
  type BoardAssignment,
  type CircuitDocument,
} from '../../shared/schematic';
import { applyPinEdit, assignedPins, readCst, type PlannerSignal } from './pin-planner';
import { t } from './i18n';

/** A project with the pins of the board blocks of its schematic already assigned in the .cst. */
export function assignSchematicPins(project: Project, schematic: string): Project {
  return syncBoardConstraints(project, null, parseCircuit(schematic)).project;
}

export interface BoardSync {
  project: Project;
  /** Что назначено автоматически: «сигнал → вывод». */
  assigned: string[];
  /** Что назначить не удалось и почему. */
  problems: string[];
}
const cstName = (project: Project) =>
  project.files.find((file) => file.name.endsWith('.cst'))?.name ?? 'board.cst';

/** Удаляет все команды сигнала (IO_LOC, IO_PORT, CLOCK_LOC), остальной текст .cst не меняется. */
function removeSignal(project: Project, signal: string): Project {
  const directives = readCst(project).filter((value) => value.signal === signal);
  return {
    ...project,
    files: project.files.map((file) => {
      let content = file.content;
      for (const command of directives
        .filter((value) => value.file === file.name)
        .sort((a, b) => b.start - a.start)) {
        const lineStart = content.lastIndexOf('\n', command.start - 1) + 1,
          lineEnd = content.indexOf('\n', command.end),
          rest =
            content.slice(lineStart, command.start) +
            content.slice(command.end, lineEnd < 0 ? content.length : lineEnd);
        content = rest.trim()
          ? content.slice(0, command.start) + content.slice(command.end)
          : content.slice(0, lineStart) + content.slice(lineEnd < 0 ? content.length : lineEnd + 1);
      }
      return { ...file, content };
    }),
  };
}
/**
 * Приводит .cst в соответствие с платными терминалами схемы (кнопки, светодиоды, такт).
 * Назначения, которые ученик сделал для других портов, не трогаются.
 * `previous` — схема до изменения: убираем только то, что ставили сами, и только если вывод не менялся вручную.
 */
export function syncBoardConstraints(
  project: Project,
  previous: CircuitDocument | null,
  next: CircuitDocument,
): BoardSync {
  if (project.board === 'saylinx') return { project, assigned: [], problems: [] };
  const wanted = boardAssignments(next),
    before = previous ? boardAssignments(previous) : [];
  const signals: PlannerSignal[] = next.nodes.flatMap((node) => {
    const assignments = boardAssignments({ ...next, nodes: [node] });
    return assignments.map((item) => ({ name: item.signal, direction: item.direction }));
  });
  // Every port of the circuit, board blocks and plain input/output alike: a pin held by one of
  // them is in use, however the .cst got there.
  const ports = new Set(
    next.nodes.filter((node) => blocks[node.kind].port).map((node) => node.name),
  );
  const isPort = (signal: string) => ports.has(signal.replace(/\[\d+\]$/, ''));
  const assigned: string[] = [],
    problems: string[] = [];
  let current = project;
  const file = cstName(project);
  const pinOf = (signal: string) =>
    assignedPins(
      readCst(current).filter((value) => value.kind === 'IO_LOC' && value.signal === signal),
    )[0];
  // 1. Снимаем назначения терминалов, которые удалены или переименованы (вместе с их IO_PORT).
  const keep = new Set(wanted.map((item) => item.signal));
  for (const old of before) {
    if (keep.has(old.signal) || pinOf(old.signal) !== old.pin) continue;
    current = removeSignal(current, old.signal);
  }
  // 2. Назначаем нужные выводы.
  for (const item of wanted as BoardAssignment[]) {
    if (pinOf(item.signal) === item.pin) continue;
    const holder = readCst(current).find(
      (value) =>
        value.kind === 'IO_LOC' &&
        value.signal !== item.signal &&
        assignedPins([value]).includes(item.pin),
    );
    if (holder && isPort(holder.signal)) {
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
      // The pin was held by a name that is no longer a port of the circuit: the whole stale
      // assignment goes, not only its IO_LOC, or an IO_PORT line without a pin stays behind.
      if (holder) current = removeSignal(current, holder.signal);
      current = applyPinEdit(current, signals, {
        signal: item.signal,
        pin: item.pin,
        file,
        pull: 'NONE',
      });
      assigned.push(`${item.signal} → ${item.pin}`);
    } catch (error) {
      problems.push(
        error instanceof Error
          ? error.message
          : t('{signal}: назначение не удалось.', { signal: item.signal }),
      );
    }
  }
  return { project: current, assigned, problems };
}
