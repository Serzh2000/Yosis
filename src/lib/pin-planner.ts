import { validateProject } from '../../shared/project-validation';
import type { Project, YosysNetlist } from '../../shared/types';
import { expandPortDeclarations, parsePortDeclarations } from '../../shared/verilog-ports';
import { boardPorts, portBitName } from './virtual-board';
import {
  boards,
  isBga,
  pinLocation,
  pinNumber,
  tangIoType,
  type TangBoardId,
} from '../../shared/boards';
import { packagePinsFor, cstHeader, tangBoard, standardForPin, type PackagePin } from './tang-pins';
import { t } from './i18n';
export type { PackagePin } from './tang-pins';

export interface PlannerSignal {
  name: string;
  direction: 'input' | 'output' | 'inout';
}
/** Default package retained for existing 20K callers. */
export const packagePins = packagePinsFor('tangnano20k');

export function plannerSignals(project: Project, rtl?: YosysNetlist): PlannerSignal[] {
  const ports = boardPorts(project, rtl);
  if (ports.reduce((sum, port) => sum + port.width, 0) > 4096)
    throw new Error(t('Верхний модуль содержит больше 4096 бит портов.'));
  return ports.flatMap((port) =>
    Array.from({ length: port.width }, (_, bit) => ({
      name: portBitName(port, bit),
      direction: port.direction,
    })),
  );
}

/** Match Yosys's scalar name for zero-based one-bit ports before synthesis as well. */
export function plannerSourceSignals(project: Project): PlannerSignal[] | null {
  const ports = parsePortDeclarations(project);
  if (!ports) return null;
  return expandPortDeclarations(
    ports.map((port) =>
      port.range?.width === 1 && port.range.low === 0 ? { ...port, range: null } : port,
    ),
  );
}

/** CST changes don't change the ports; HDL edits must be analysed again. */
export function hasSameHdlSources(project: Project, snapshot: string): boolean {
  try {
    const previous = JSON.parse(snapshot) as Project;
    const hdl = (value: Project) =>
      value.files
        .filter((file) => !file.name.endsWith('.cst'))
        .map((file) => [file.name, file.content]);
    return (
      previous.top === project.top &&
      previous.board === project.board &&
      JSON.stringify(hdl(previous)) === JSON.stringify(hdl(project))
    );
  } catch {
    return false;
  }
}

export interface CstDirective {
  kind: 'IO_LOC' | 'IO_PORT' | 'CLOCK_LOC';
  signal: string;
  value: string;
  file: string;
  line: number;
  start: number;
  end: number;
}
const cstTokens = /"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g;

/** Mask comments without changing offsets, including comments between command tokens. */
function maskCstComments(content: string): string {
  return content.replace(cstTokens, (token) =>
    token.startsWith('"') ? token : token.replace(/[^\r\n]/g, ' '),
  );
}

export function readCst(project: Project): CstDirective[] {
  return project.files
    .filter((file) => file.name.endsWith('.cst'))
    .flatMap((file) => {
      const source = maskCstComments(file.content);
      return [...source.matchAll(/\b(IO_LOC|IO_PORT|CLOCK_LOC)\s+"([^"\r\n]+)"\s+([^;]+);/gi)].map(
        (match) => ({
          kind: match[1].toUpperCase() as CstDirective['kind'],
          signal: match[2],
          value: match[3].trim(),
          file: file.name,
          line: file.content.slice(0, match.index).split('\n').length,
          start: match.index,
          end: match.index + match[0].length,
        }),
      );
    });
}

export function assignedPins(
  directives: CstDirective[],
  board: TangBoardId = 'tangnano20k',
): number[] {
  return directives
    .filter((value) => value.kind === 'IO_LOC')
    .flatMap((value) =>
      value.value
        .split(',')
        .map((pin) => pinNumber(board, pin.trim()))
        .filter(Number.isInteger),
    );
}
export function pinCompatibility(
  signal: PlannerSignal | undefined,
  pin: PackagePin,
): string | null {
  if (pin.reserved)
    return t('Вывод {number} занят питанием, конфигурацией или программатором платы.', {
      number: pin.location,
    });
  if (signal && pin.direction && pin.direction !== signal.direction)
    return t('Вывод {number}: {label}. Здесь нужен {kind} схемы.', {
      number: pin.location,
      label: pin.label,
      kind: pin.direction === 'input' ? t('вход') : t('выход'),
    });
  return null;
}

interface CstPinEdit {
  signal: string;
  pin: number | null;
  file: string;
}

export interface PinEdit extends CstPinEdit {
  pull: 'NONE' | 'UP' | 'DOWN';
}
function isSignalName(name: string, signal: string, port?: PlannerSignal): boolean {
  if (!port) return name === signal;
  return name === port.name || (!port.name.endsWith(']') && name === `${port.name}[0]`);
}

function properties(
  directives: CstDirective[],
  signal: string,
  port?: PlannerSignal,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const directive of directives.filter(
    (value) => value.kind === 'IO_PORT' && isSignalName(value.signal, signal, port),
  )) {
    const matches = [...directive.value.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s]+)/g)];
    if (
      !matches.length ||
      directive.value.replace(/([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s]+)/g, '').trim()
    )
      throw new Error(
        t('Не удалось разобрать свойства {signal}. Исправьте IO_PORT в текстовом редакторе.', {
          signal,
        }),
      );
    for (const match of matches) {
      const key = match[1].toUpperCase();
      if (result.has(key) && result.get(key) !== match[2])
        throw new Error(
          t('Для {signal} заданы противоречивые свойства {key} в .cst.', { signal, key }),
        );
      result.set(key, match[2]);
    }
  }
  return result;
}
export function readPinProperties(
  directives: CstDirective[],
  signal: string,
  port?: PlannerSignal,
): Record<string, string> {
  try {
    return Object.fromEntries(properties(directives, signal, port));
  } catch {
    return {};
  }
}

/** Gowin accepts the scalar port x in the .cst as either x or x[0]. */
export function constraintPort(name: string, signals: ReadonlyMap<string, PlannerSignal>) {
  return signals.get(name) ?? (name.endsWith('[0]') ? signals.get(name.slice(0, -3)) : undefined);
}

export function removePinDirectives(
  project: Project,
  directives: CstDirective[],
  signal: string,
  kinds: CstDirective['kind'][],
  port?: PlannerSignal,
) {
  return project.files.map((file) => {
    let content = file.content;
    for (const command of directives
      .filter(
        (value) =>
          value.file === file.name &&
          isSignalName(value.signal, signal, port) &&
          kinds.includes(value.kind),
      )
      .sort((a, b) => b.start - a.start)) {
      const segment = content.slice(command.start, command.end);
      const newline = segment.includes('\r\n') ? '\r\n' : '\n';
      const comments = [...segment.matchAll(cstTokens)]
        .map((match) => match[0])
        .filter((token) => !token.startsWith('"'));
      const retained = comments.join(newline) + (comments.at(-1)?.startsWith('//') ? newline : '');
      let start = command.start,
        end = command.end;
      const lineStart = content.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = content.indexOf('\n', end);
      const remaining =
        content.slice(lineStart, start) +
        content.slice(end, lineEnd < 0 ? content.length : lineEnd);
      if (!retained && !remaining.trim()) {
        start = lineStart;
        end = lineEnd < 0 ? content.length : lineEnd + 1;
      }
      content = content.slice(0, start) + retained + content.slice(end);
    }
    return { ...file, content };
  });
}

function assertPinTarget(
  board: TangBoardId,
  directives: CstDirective[],
  signal: string,
  number: number,
  port?: PlannerSignal,
) {
  const pin = packagePinsFor(board)[number - 1];
  if (!pin)
    throw new Error(t('Такого вывода нет у {package}.', { package: boards[board].package }));
  const incompatible = pinCompatibility(port, pin);
  if (incompatible) throw new Error(incompatible);
  const occupied = directives.find(
    (value) =>
      value.kind === 'IO_LOC' &&
      !isSignalName(value.signal, signal, port) &&
      assignedPins([value], board).includes(number),
  );
  if (occupied)
    throw new Error(
      t('Вывод {pin} уже назначен сигналу {signal} ({file}:{line}).', {
        pin: pin.location,
        signal: occupied.signal,
        file: occupied.file,
        line: occupied.line,
      }),
    );
}

/** Edit the stored IO_LOC for a name known only from the constraint files. */
export function applyCstPinEdit(project: Project, edit: CstPinEdit): Project {
  const { signal, pin, file: destination } = edit;
  if (/["\r\n\\]/.test(signal))
    throw new Error(t('Это имя порта требует ручного назначения в .cst.'));
  if (!/\.cst$/i.test(destination)) throw new Error(t('Выберите файл .cst.'));

  const directives = readCst(project);
  const locations = directives.filter((item) => item.kind === 'IO_LOC' && item.signal === signal);
  if (locations.length > 1) throw new Error(t('{signal}: несколько IO_LOC.', { signal }));
  const [location] = locations;
  const board = tangBoard(project.board);
  if (location && !Number.isInteger(pinNumber(board, location.value)))
    throw new Error(t('Парное или символьное назначение редактируйте в тексте .cst.'));
  if (!location && !directives.some((item) => item.kind === 'IO_PORT' && item.signal === signal))
    throw new Error(t('В .cst нет записи для {signal}.', { signal }));
  if (pin !== null) {
    assertPinTarget(board, directives, signal, pin);
    // This edit preserves all IO_PORT clauses. Don't move a stored port to a bank
    // that requires a different standard without reviewing those clauses.
    if (
      board !== 'tangnano20k' &&
      !standardForPin(board, properties(directives, signal).get('IO_TYPE'), pin)
    )
      throw new Error(
        t('Проверьте стандарт IO_TYPE в .cst для вывода {pin}.', { pin: pinLocation(board, pin) }),
      );
  }

  if (pin !== null && location?.file === destination) {
    const files = project.files.map((file) => {
      if (file.name !== destination) return file;
      const command = file.content.slice(location.start, location.end);
      const address = pinLocation(board, pin);
      // Replace the entire address (H11, not just 11), preserving inline comments.
      const start = location.start + maskCstComments(command).lastIndexOf(location.value);
      if (start < location.start)
        throw new Error(t('Проверьте назначение вывода {pin} в тексте .cst.', { pin: address }));
      const end = start + location.value.length;
      return { ...file, content: file.content.slice(0, start) + address + file.content.slice(end) };
    });
    return validateProject({ ...project, files });
  }

  const files = removePinDirectives(project, directives, signal, ['IO_LOC']);
  if (pin !== null) {
    let file = files.find((item) => item.name === destination);
    if (!file) {
      file = { name: destination, content: '' };
      files.push(file);
    }
    const newline = file.content.includes('\r\n') ? '\r\n' : '\n';
    if (file.content && !file.content.endsWith('\n')) file.content += newline;
    file.content += `IO_LOC "${signal}" ${pinLocation(board, pin)};${newline}`;
  }
  return validateProject({ ...project, files });
}

/** Removes a single-pin record for a name absent from the synthesized top-level ports. */
export function removeObsoletePinAssignment(
  project: Project,
  verifiedSignals: PlannerSignal[],
  signal: string,
  pin: number,
): Project {
  const directives = readCst(project);
  const locations = directives.filter((item) => item.kind === 'IO_LOC' && item.signal === signal);
  const board = tangBoard(project.board);
  if (
    constraintPort(signal, new Map(verifiedSignals.map((item) => [item.name, item]))) ||
    locations.length !== 1 ||
    pinNumber(board, locations[0].value) !== pin
  ) {
    throw new Error(
      t('Проверьте назначение вывода {pin} в тексте .cst.', { pin: pinLocation(board, pin) }),
    );
  }
  const standard = properties(directives, signal).get('IO_TYPE');
  if (!standardForPin(board, standard, pin)) {
    throw new Error(
      t('Проверьте назначение вывода {pin} в тексте .cst.', { pin: pinLocation(board, pin) }),
    );
  }
  const files = removePinDirectives(project, directives, signal, ['IO_LOC', 'IO_PORT']);
  return validateProject({ ...project, files });
}

/** Patch only this signal's commands; all other constraints and comments survive. */
export function applyPinEdit(project: Project, signals: PlannerSignal[], edit: PinEdit): Project {
  const signal = constraintPort(edit.signal, new Map(signals.map((item) => [item.name, item])));
  if (!signal) throw new Error(t('Сигнал отсутствует в свежем верхнем модуле. Обновите порты.'));
  if (/["\r\n\\]/.test(edit.signal))
    throw new Error(t('Это имя порта требует ручного назначения в .cst.'));
  if (!/\.cst$/i.test(edit.file)) throw new Error(t('Выберите файл .cst.'));
  if (!['NONE', 'UP', 'DOWN'].includes(edit.pull)) throw new Error(t('Неизвестная подтяжка.'));
  const directives = readCst(project);
  const locations = directives.filter(
    (value) => value.kind === 'IO_LOC' && isSignalName(value.signal, edit.signal, signal),
  );
  if (locations.length > 1)
    throw new Error(t('{signal}: несколько IO_LOC.', { signal: edit.signal }));
  const board = tangBoard(project.board);
  if (edit.pin !== null) assertPinTarget(board, directives, edit.signal, edit.pin, signal);
  const attributes = properties(directives, edit.signal, signal);
  const prior = locations.length === 1 ? pinNumber(board, locations[0].value) : null;
  const oldPin = Number.isInteger(prior) ? prior : null;
  if (!standardForPin(board, attributes.get('IO_TYPE'), oldPin))
    throw new Error(
      t(
        'Дифференциальные и другие стандарты редактируйте в тексте .cst. Для этого вывода предусмотрен {standard}.',
        {
          standard: tangIoType(board, oldPin ?? edit.pin ?? boards[board].clock),
        },
      ),
    );
  // Never turn an existing pair assignment into a single pin silently.
  if (locations.length && oldPin === null)
    throw new Error(t('Парное или символьное назначение редактируйте в тексте .cst.'));
  if (edit.pin !== null) attributes.set('IO_TYPE', tangIoType(board, edit.pin));
  attributes.set('PULL_MODE', edit.pull);
  const replaceKinds: CstDirective['kind'][] =
    edit.pin === null ? ['IO_LOC'] : ['IO_LOC', 'IO_PORT'];
  const files = removePinDirectives(project, directives, edit.signal, replaceKinds, signal);
  if (edit.pin !== null) {
    let file = files.find((value) => value.name === edit.file);
    if (!file) {
      file = {
        name: edit.file,
        content: cstHeader(project),
      };
      files.push(file);
    }
    const newline = project.files
      .find((value) => value.name === edit.file)
      ?.content.includes('\r\n')
      ? '\r\n'
      : '\n';
    const address = pinLocation(board, edit.pin);
    const clock =
      address === boards[board].clock &&
      signal.direction === 'input' &&
      !directives.some(
        (value) => value.kind === 'CLOCK_LOC' && isSignalName(value.signal, edit.signal, signal),
      )
        ? `CLOCK_LOC "${edit.signal}" BUFG;${newline}`
        : '';
    const separator = file.content && !file.content.endsWith('\n') ? newline : '';
    const options = [...attributes].map(([key, value]) => `${key}=${value}`).join(' ');
    file.content += `${separator}IO_LOC "${edit.signal}" ${address};${newline}IO_PORT "${edit.signal}" ${options};${newline}${clock}`;
  }
  return validateProject({ ...project, files });
}

export function plannerIssues(project: Project, signals: PlannerSignal[]): string[] {
  const board = tangBoard(project.board);
  const commands = readCst(project);
  const directives = commands.filter((value) => value.kind === 'IO_LOC'),
    signalIndex = new Map(signals.map((item) => [item.name, item])),
    seenSignals = new Set<string>(),
    usedPins = new Map<number, string>(),
    issues: string[] = [];
  for (const assignment of directives) {
    const signal = constraintPort(assignment.signal, signalIndex);
    const name = signal?.name ?? assignment.signal;
    if (seenSignals.has(name))
      issues.push(t('{signal}: несколько IO_LOC.', { signal: assignment.signal }));
    seenSignals.add(name);
    if (!signal)
      issues.push(t('{signal}: нет такого порта в верхнем модуле.', { signal: assignment.signal }));
    const pins = assignedPins([assignment], board);
    const addresses = assignment.value.split(',').map((value) => value.trim());
    if (pins.length !== addresses.length && isBga(board)) {
      for (const address of addresses.filter(
        (value) => !Number.isInteger(pinNumber(board, value)),
      )) {
        issues.push(
          t('{signal}: вывод {number} вне корпуса {package}.', {
            signal: assignment.signal,
            number: address,
            package: boards[board].package,
          }),
        );
      }
    } else if (!pins.length)
      issues.push(
        t('{signal}: символьное назначение, проверяйте в .cst.', { signal: assignment.signal }),
      );
    for (const number of pins) {
      if (usedPins.has(number))
        issues.push(
          t('Вывод {number}: конфликт {first} и {second}.', {
            number: pinLocation(board, number),
            first: usedPins.get(number) ?? '',
            second: assignment.signal,
          }),
        );
      usedPins.set(number, assignment.signal);
      const pin = packagePinsFor(board)[number - 1];
      if (!pin)
        issues.push(
          t('{signal}: вывод {number} вне корпуса {package}.', {
            signal: assignment.signal,
            number,
            package: boards[board].package,
          }),
        );
      else if (signal) {
        const error = pinCompatibility(signal, pin);
        if (error) issues.push(`${assignment.signal}: ${error}`);
        if (!error && pins.length === 1 && board !== 'tangnano20k') {
          const declared = readPinProperties(commands, assignment.signal, signal).IO_TYPE;
          if (declared && /^LVCMOS\d+$/i.test(declared) && !standardForPin(board, declared, number))
            issues.push(
              t('Для вывода {pin} на {board} нужен {expected}. В .cst указан {actual}.', {
                pin: pin.location,
                board: boards[board].name,
                expected: tangIoType(board, number),
                actual: declared,
              }),
            );
        }
      }
    }
  }
  return issues;
}

export function pinPosition(
  number: number,
  board: TangBoardId = 'tangnano20k',
): {
  x: number;
  y: number;
  side: 'left' | 'bottom' | 'right' | 'top' | 'grid';
  pitch?: number;
} {
  if (isBga(board)) {
    const columns = Math.sqrt(boards[board].pinCount);
    const pitch = 624 / columns;
    return {
      x: 38 + (((number - 1) % columns) + 0.5) * pitch,
      y: 38 + (Math.floor((number - 1) / columns) + 0.5) * pitch,
      side: 'grid',
      pitch,
    };
  }
  const perEdge = boards[board].pinCount / 4;
  const side = Math.floor((number - 1) / perEdge),
    index = (number - 1) % perEdge,
    offset = (399 * index) / (perEdge - 1),
    p = 153 + offset;
  return side === 0
    ? { x: 115, y: p, side: 'left' }
    : side === 1
      ? { x: p, y: 585, side: 'bottom' }
      : side === 2
        ? { x: 585, y: 552 - offset, side: 'right' }
        : { x: 552 - offset, y: 115, side: 'top' };
}
