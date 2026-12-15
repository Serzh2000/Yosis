import { t } from './i18n';
import type { Project } from '../../shared/types';
import { boards, isRgb, pinNumber, type TangBoardId } from '../../shared/boards';
import { partForPin } from './board-parts';
import { defaultPull, packagePinsFor, tangBoard } from './tang-pins';
import {
  applyPinEdit,
  assignedPins,
  constraintPort,
  pinCompatibility,
  type CstDirective,
  type PackagePin,
  type PlannerSignal,
} from './pin-planner';

export interface PinSuggestion {
  signal: string;
  pin: number;
  /** One plain sentence: why this pin fits this signal. */
  reason: string;
}

const bitOf = (name: string) => {
  const match = /^(.*)\[(\d+)\]$/.exec(name);
  return match ? { base: match[1], index: Number(match[2]) } : { base: name, index: null };
};

/** Suggest the on-board part that a port with a typical name is meant for. */
export function suggestPinForSignal(
  signal: PlannerSignal,
  board: TangBoardId = 'tangnano20k',
): PinSuggestion | null {
  const { base, index } = bitOf(signal.name);
  const { clock, clockMHz, leds, buttons, uart } = boards[board];
  const make = (number?: string): PinSuggestion | null => {
    if (!number) return null;
    const pin = pinNumber(board, number);
    const contact = packagePinsFor(board)[pin - 1];
    if (!contact || pinCompatibility(signal, contact)) return null;
    return {
      signal: signal.name,
      pin,
      reason: t('Вывод {pin} · {label}', { pin: contact.location, label: contact.label }),
    };
  };
  if (signal.direction === 'input') {
    if (
      index === null &&
      (/^(clk|clock|sys_?clk)$/i.test(base) ||
        Number(/^clk_?(\d+)m?$/i.exec(base)?.[1]) === clockMHz)
    )
      return make(clock);
    if (index === null && /^(reset|rst)(_?n)?$/i.test(base)) return make(buttons[0]);
    if (/^(btn|button|key|sw|switch|s)_?(1|a)?$/i.test(base) && (index === null || index === 0))
      return make(buttons[0]);
    const indexed = /^(?:btn|button|key|sw|switch|s)_?([2-5]|b)$/i.exec(base);
    if (indexed && index === null)
      return make(buttons[indexed[1].toLowerCase() === 'b' ? 1 : Number(indexed[1]) - 1]);
    if (/^(btn|button|key|sw|switch|buttons|keys)$/i.test(base) && index !== null)
      return make(buttons[index]);
    if (index === null && /^(uart_?)?rxd?$/i.test(base)) return make(uart?.rx);
  }
  if (signal.direction === 'output') {
    if (/^(led|leds|led_?n|led_?o|ledn)$/i.test(base)) return make(leds[index ?? 0]);
    if (isRgb(board)) {
      if (/^rgb(_led)?(_n)?$/i.test(base)) return make(leds[index ?? 0]);
      const color = /^(?:led_?)?([rgb])(?:_n)?$/i.exec(base);
      if (color && index === null) return make(leds['rgb'.indexOf(color[1].toLowerCase())]);
    }
    if (index === null && /^(uart_?)?txd?$/i.test(base)) return make(uart?.tx);
  }
  return null;
}

export function pinOwner(
  directives: CstDirective[],
  pin: number,
  board: TangBoardId = 'tangnano20k',
): string | undefined {
  return directives.find(
    (item) => item.kind === 'IO_LOC' && assignedPins([item], board).includes(pin),
  )?.signal;
}

/** Suggestions only for signals that have no pin yet, never reusing a pin that is taken. */
export function quickSuggestions(
  signals: PlannerSignal[],
  directives: CstDirective[],
  board: TangBoardId = 'tangnano20k',
): PinSuggestion[] {
  const ports = new Map(signals.map((signal) => [signal.name, signal]));
  const assigned = new Set(
    directives
      .filter((item) => item.kind === 'IO_LOC')
      .map((item) => constraintPort(item.signal, ports)?.name ?? item.signal),
  );
  const used = new Set(assignedPins(directives, board));
  const result: PinSuggestion[] = [];
  for (const signal of signals) {
    if (assigned.has(signal.name)) continue;
    const suggestion = suggestPinForSignal(signal, board);
    if (!suggestion || used.has(suggestion.pin)) continue;
    used.add(suggestion.pin);
    result.push(suggestion);
  }
  return result;
}

/** An output bus that fits the board's LED channels, in logical bit order. */
export function ledBusPlan(
  signals: PlannerSignal[],
  directives: CstDirective[],
  board: TangBoardId = 'tangnano20k',
): PinSuggestion[] {
  const leds = boards[board].leds;
  const buses = new Map<string, Array<{ name: string; index: number }>>();
  for (const signal of signals) {
    const { base, index } = bitOf(signal.name);
    if (signal.direction !== 'output' || index === null) continue;
    buses.set(base, [...(buses.get(base) ?? []), { name: signal.name, index }]);
  }
  const candidates = [...buses.entries()].filter(
    ([base, bits]) => bits.length >= 2 && bits.length <= leds.length && !/^uart/i.test(base),
  );
  const [bus] =
    candidates.find(([base]) => /led/i.test(base)) ??
    (candidates.length === 1 ? candidates[0] : []);
  if (!bus) return [];
  const bits = buses.get(bus)!.sort((a, b) => a.index - b.index);
  const taken = (pin: number, signal: string) => {
    const owner = pinOwner(directives, pin, board);
    return owner !== undefined && owner !== signal;
  };
  return bits
    .map((bit, position) => ({
      signal: bit.name,
      pin: pinNumber(board, leds[position]),
      reason: t('Бит {bit} → светодиод LED{position} (вывод {pin}).', {
        bit: bit.index,
        position,
        pin: leds[position],
      }),
    }))
    .filter((item) => !taken(item.pin, item.signal));
}

/** Apply several suggestions at once; every one goes through the normal validation. */
export function applySuggestions(
  project: Project,
  signals: PlannerSignal[],
  suggestions: PinSuggestion[],
  file: string,
): Project {
  let next = project;
  for (const item of suggestions)
    next = applyPinEdit(next, signals, {
      signal: item.signal,
      pin: item.pin,
      file,
      pull: defaultPull(tangBoard(project.board), item.pin),
    });
  return next;
}

export interface PinDetails {
  pin: PackagePin;
  title: string;
  /** What assigning a signal to this pin does physically. */
  effect: string;
  assignedTo: string[];
  warnings: string[];
}
export function pinDetails(
  pin: PackagePin,
  directives: CstDirective[],
  signal?: PlannerSignal,
): PinDetails {
  const part =
    pin.board === 'tangnano20k'
      ? partForPin(pin.number)
      : pin.role
        ? { service: pin.reserved, title: pin.role, effect: pin.label, direction: pin.direction }
        : undefined;
  const assignedTo = directives
    .filter(
      (item) => item.kind === 'IO_LOC' && assignedPins([item], pin.board).includes(pin.number),
    )
    .map((item) => item.signal);
  const warnings: string[] = [];
  if (pin.reserved)
    warnings.push(
      t('Этот вывод занят платой (питание, программатор или флеш). Его нельзя назначать.'),
    );
  if (signal) {
    const incompatible = pinCompatibility(signal, pin);
    if (incompatible && !pin.reserved) warnings.push(incompatible);
    const others = assignedTo.filter((name) => name !== signal.name);
    if (others.length) warnings.push(t('Уже назначен: {names}.', { names: others.join(', ') }));
  } else if (assignedTo.length > 1)
    warnings.push(
      t('К одному выводу назначено несколько сигналов: {names}.', { names: assignedTo.join(', ') }),
    );
  if (pin.hint) warnings.push(pin.hint);
  if (part && !part.service && signal && part.direction === signal.direction && !warnings.length)
    warnings.push(
      t(
        'На плате к этому выводу уже подключено: {title}. Назначайте сигнал, только если хотите им управлять.',
        { title: part.title },
      ),
    );
  return {
    pin,
    title:
      part?.title ?? (pin.reserved ? t('Служебный контакт') : t('Свободный вывод ввода-вывода')),
    effect:
      part?.effect ??
      (pin.reserved
        ? t('Питание, земля или служебный контакт корпуса.')
        : t(
            'Проверьте по схеме платы, выведен ли этот контакт на разъём и что к нему уже подключено.',
          )),
    assignedTo,
    warnings,
  };
}

export { parsePortsFromSource } from '../../shared/verilog-ports';
