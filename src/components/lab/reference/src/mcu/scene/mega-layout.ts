import {
  boards,
  ledConnector,
  type MegaBoardId as MegaCarrier,
} from '../../../../../../../shared/boards';
import { t } from '../../../../../../../shared/i18n';
import { HOLE_PITCH as pitch } from '../../../shared/breadboard';
import type { BoardPart } from './board-parts';

// Locations in board millimetres, from Sipeed's top views. PMOD sockets stand
// upright to make both rows reachable with the lab's vertical jumper plugs.
// https://wiki.sipeed.com/hardware/en/tang/tang-mega-138k/mega-138k.html
// https://wiki.sipeed.com/hardware/en/tang/tang-mega-138k/mega-138k-pro.html
// https://wiki.sipeed.com/hardware/en/tang/tang-console/mega-console.html
export const megaLedHeight = (board: MegaCarrier) => (board === 'tangmega138kpro' ? 0 : 9.5);
export function megaContact(board: MegaCarrier, side: 'left' | 'right', i: number) {
  const outer = side === 'left' ? 0 : pitch;
  const pro = board === 'tangmega138kpro';
  const index = i - (pro ? 20 : 40);
  if (index >= 0) {
    const offset = ((index % 6) - 2.5) * pitch;
    if (board === 'tangconsole138k') return { x: -40 + outer, z: -10 + offset, socket: true };
    return {
      x: (pro ? -37 + 23 * Math.floor(index / 6) : -16) + offset,
      z: (pro ? -37 : -33) + outer,
      socket: true,
    };
  }
  const x = ((i % 20) - 9.5) * pitch;
  if (pro) return { x: 33 + x, z: 35 - outer, socket: false };
  if (board === 'tangconsole138k') return { x, z: (i < 20 ? 1 : -1) * (25 - outer), socket: false };
  return { x: -29 + (i < 20 ? -x : x), z: i < 20 ? 28 - outer : -19 + outer, socket: false };
}

export function megaParts(board: MegaCarrier): BoardPart[] {
  const profile = boards[board],
    pro = board === 'tangmega138kpro',
    compact = board === 'tangconsole138k';
  const parts: BoardPart[] = [];
  function add(
    id: string,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    title: string,
    detail: string,
  ) {
    parts.push({ id, x, z, w, d, h, title, detail });
  }
  const usb = t('Разъём питания и встроенного отладчика.');
  const peripheral = t('Разъём USB для периферии. В лаборатории не моделируется.');
  const video = t('Видеовыход. В лаборатории не моделируется.');
  const ram = t('Внешняя память на модуле. В лаборатории не моделируется.');
  const connector = ledConnector(board);
  profile.buttons.forEach((pin, i) => {
    const x = compact ? 37 : pro ? -60 + i * 6 : [-61, -54, -28][i];
    const z = compact ? -14 + i * 28 : pro ? -36 : -32;
    add(
      's' + (i + 1),
      x,
      z,
      4.4,
      3.4,
      2.2,
      t('Кнопка {key}', { key: 'S' + (i + 1) }),
      t('Вывод {pin}. При нажатии на нём 0, при отпускании 1.', { pin }),
    );
  });
  profile.leds.forEach((pin, i) => {
    const x = compact ? -38.6 : pro ? 46 + 3.1 * i : -45.4 + (i >> 1) * 3.6;
    const z = compact ? 4 + i * 3 : pro ? -35 : -33 + (i % 2) * 3;
    add(
      'led' + i,
      x,
      z,
      2.45,
      1.8,
      megaLedHeight(board) + 1.03,
      (connector ? connector + ' · ' : '') + 'LED' + i,
      t('Светится при {level} на выводе {pin}.', { pin, level: profile.ledsActiveLow ? 0 : 1 }),
    );
  });
  const { x, z } = megaCore(board);
  add(
    'fpga',
    x - (pro ? 6 : 5),
    z,
    pro ? 26 : 23,
    pro ? 26 : 23,
    pro ? 6.35 : 5.6,
    'Gowin GW5AST-138',
    t('Тактирование {freq} МГц на выводе {pin}.', { freq: profile.clockMHz, pin: profile.clock }),
  );
  for (const n of [0, 1])
    add(
      'ddr' + n,
      x + (pro ? 20 : 13),
      z + (n ? 1 : -1) * (pro ? 6 : 5.5),
      pro ? 13 : 11,
      pro ? 10 : 9,
      5.15,
      'DDR3',
      ram,
    );
  if (compact) {
    add('usb', -36, 24, 9, 7.5, 3.26, 'USB-C · JTAG', usb);
    add('jtag', -19, -5, 3.2, 10, 6.5, 'JTAG', t('Разъём внешнего отладчика на модуле ПЛИС.'));
  } else if (pro) {
    add('usb', 69, 9, 7.5, 8.94, 3.26, 'USB-C · JTAG', usb);
    add('usb-otg', 69, -5, 7.5, 8.94, 3.26, 'USB-C', peripheral);
    add('hdmi', -66, -25, 13.5, 12, 6.6, 'HDMI TX', video);
    add(
      'hdmi-rx',
      -66,
      -12,
      13.5,
      12,
      6.6,
      'HDMI RX',
      t('Видеовход. В лаборатории не моделируется.'),
    );
    add(
      'ethernet',
      -64,
      2.7,
      18,
      15,
      13,
      'RJ45',
      t('Разъём Ethernet. В лаборатории не моделируется.'),
    );
    for (const i of [0, 1])
      add(
        'sfp' + i,
        -49,
        16.5 + i * 11.8,
        47,
        11.2,
        9.6,
        'SFP ' + i,
        t('Разъём модуля SFP. В лаборатории не моделируется.'),
      );
    add('debug', 52, 9, 7, 7, 1.1, 'BL616', t('Встроенный отладчик USB–JTAG и UART.'));
  } else {
    add('usb', -62, -6, 7.5, 8.94, 3.26, 'USB-C · JTAG', usb);
    add('usb-otg', 42, -33, 8.94, 7.5, 3.26, 'USB-C', peripheral);
    add('usb-a', 25, -30, 14, 13, 6, 'USB-A', peripheral);
    add('hdmi', 4, -31, 15.5, 11, 6.6, 'HDMI', video);
    add(
      'ethernet',
      -57,
      10,
      18,
      16,
      13,
      'RJ45',
      t('Разъём Ethernet. В лаборатории не моделируется.'),
    );
    add('debug', -43, -6, 7, 7, 1.1, 'BL616', t('Встроенный отладчик USB–JTAG и UART.'));
  }
  return parts;
}

export function megaCore(board: MegaCarrier) {
  if (board === 'tangmega138kpro') return { x: 8, z: 0, w: 65, d: 49 };
  if (board === 'tangconsole138k') return { x: 0, z: 0, w: 45, d: 35 };
  return { x: 9, z: 3, w: 45, d: 35 };
}
