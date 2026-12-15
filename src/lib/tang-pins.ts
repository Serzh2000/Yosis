import {
  boards,
  isRgb,
  ledConnector,
  pinLocation,
  tangIoType,
  type BoardId,
  type TangBoardId,
} from '../../shared/boards';
import type { Project } from '../../shared/types';
import { t } from './i18n';
import nano1k from './tangnano1k-pins.json';
import nano4k from './tangnano4k-pins.json';
import nano9k from './tangnano9k-pins.json';
import nano20k from './tangnano20k-pins.json';
import primer20k from './tangprimer20k-pins.json';
import primer25k from './tangprimer25k-pins.json';
import originalNano from './tangnano-pins.json';
import mega from './tangmega138k-pins.json';
import megaPro from './tangmega138kpro-pins.json';

const packages = {
  tangnano: originalNano,
  tangmega138k: mega,
  tangmega138kpro: megaPro,
  tangconsole138k: mega,
  tangnano1k: nano1k,
  tangnano4k: nano4k,
  tangnano9k: nano9k,
  tangnano20k: nano20k,
  tangprimer20k: primer20k,
  tangprimer20klite: primer20k,
  tangprimer25k: primer25k,
} satisfies Record<TangBoardId, unknown>;

export interface PackagePin {
  board: TangBoardId;
  /** One-based lookup index. Only location is a physical CST address. */
  number: number;
  location: string;
  io?: string;
  bank?: number;
  functions: string[];
  label: string;
  role?: string;
  hint?: string;
  reserved: boolean;
  direction?: 'input' | 'output';
}

export function tangBoard(id: BoardId): TangBoardId {
  if (id === 'saylinx') throw new Error(t('Для этой платы используйте назначения QSF.'));
  return id;
}

export function packageLabel(board: TangBoardId) {
  return boards[board].package.replace(/^QFN/, 'QN');
}

export function cstHeader(project: Project) {
  const board = boards[tangBoard(project.board)];
  return (
    t('// Назначения {board} по номерам выводов корпуса {package}.', {
      board: board.name,
      package: board.package,
    }) + '\n'
  );
}

function pinRole(board: TangBoardId, number: number, functions: string[]) {
  const profile = boards[board];
  const pin = pinLocation(board, number);
  const reserved = profile.reserved;
  if (reserved[number] === 'non-I/O') return;
  if (reserved[number])
    return { role: reserved[number].replace('RECONFIG_N', 'RECONFIG'), label: reserved[number] };
  if (profile.clock === pin)
    return {
      role: t('{mhz} МГц', { mhz: profile.clockMHz }),
      label: t('Генератор {mhz} МГц', { mhz: profile.clockMHz }),
      direction: 'input' as const,
    };
  const button = profile.buttons.findIndex((value) => value === pin);
  if (button >= 0) {
    const role = 'S' + (button + 1);
    return {
      role,
      label: t('Кнопка {button} · нажата = {level}', {
        button: role,
        level: profile.buttonsActiveLow ? 0 : 1,
      }),
      direction: 'input' as const,
    };
  }
  const led = profile.leds.findIndex((value) => value === pin);
  if (led >= 0) {
    const role = 'LED' + led + (isRgb(board) ? ' ' + 'RGB'[led] : '');
    const connector = ledConnector(board);
    const alternate = functions.find((name) => name === 'READY' || name === 'DONE');
    const hint = alternate
      ? t(
          '{pin} совмещён с {alternate}. Для управления светодиодом разрешите использование {alternate} как GPIO в настройках Gowin.',
          { pin, alternate },
        )
      : connector
        ? t('Подключите внешний модуль светодиодов к разъёму {connector}.', { connector })
        : undefined;
    const part = connector ? role + ' · ' + (connector === 'J8' ? 'PMOD J8' : connector) : role;
    return {
      role,
      label: part + ' · ' + (profile.ledsActiveLow ? t('светится при 0') : t('светится при 1')),
      hint,
      direction: 'output' as const,
    };
  }
  if (profile.uart?.tx === pin)
    return { role: 'TX', label: 'UART TX → USB', direction: 'output' as const };
  if (profile.uart?.rx === pin)
    return { role: 'RX', label: 'UART RX ← USB', direction: 'input' as const };
  return undefined;
}

const pinCache = new Map<TangBoardId, PackagePin[]>();
/** Index by package number minus one, including supply pins missing from the I/O database. */
export function packagePinsFor(board: TangBoardId): PackagePin[] {
  const cached = pinCache.get(board);
  if (cached) return cached;
  const profile = boards[board];
  const pads = new Map(packages[board].pins.map((pad) => [pad.number, pad] as const));
  const pins = Array.from({ length: profile.pinCount }, (_, index) => {
    const number = index + 1;
    const pad = pads.get(number);
    const role = pinRole(board, number, pad?.functions ?? []);
    return {
      board,
      number,
      location: pinLocation(board, number),
      io: pad?.io,
      bank: pad?.bank,
      functions: pad?.functions ?? [],
      label:
        role?.label ??
        (pad
          ? t('I/O · сверяйте подключение со схемой платы')
          : t('Питание, земля или служебный контакт')),
      role: role?.role,
      hint: role?.hint,
      direction: role?.direction,
      reserved: !pad || Object.hasOwn(profile.reserved, number),
    };
  });
  pinCache.set(board, pins);
  return pins;
}

export function pinName(board: TangBoardId, number: number) {
  const pin = packagePinsFor(board)[number - 1];
  if (!pin) return pinLocation(board, number);
  return pin.role && !pin.reserved ? pin.location + ' · ' + pin.role : pin.location;
}

export function defaultPull(board: TangBoardId, number: number) {
  const { buttons, buttonsActiveLow } = boards[board];
  if (!buttons.includes(pinLocation(board, number))) return 'NONE';
  return buttonsActiveLow ? 'UP' : 'DOWN';
}

/** Only standard single-ended I/O can be moved by the visual editor. */
export function standardForPin(
  board: TangBoardId,
  standard: string | undefined,
  pin: number | null,
) {
  if (!standard) return true;
  const ioType = standard.toUpperCase();
  // Releasing a pin leaves IO_PORT in place, so an unassigned signal can still
  // carry the previous bank's standard when the user picks a new pin.
  if (pin === null)
    return packagePinsFor(board).some(
      (entry) => !entry.reserved && ioType === tangIoType(board, entry.number),
    );
  return ioType === tangIoType(board, pin);
}
