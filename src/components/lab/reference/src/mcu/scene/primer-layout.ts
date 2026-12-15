import { boards, type PrimerBoardId } from '../../../../../../../shared/boards';
import { t } from '../../../../../../../shared/i18n';
import { HOLE_PITCH as pitch } from '../../../shared/breadboard';
import type { BoardPart } from './board-parts';

// Sipeed carrier top views. The two arrays in headerRows hold the outside and
// inside rows of each dual-row connector in turn. The sockets face up on the
// bench so that even a right-angle PMOD can take an individual jumper.
// https://wiki.sipeed.com/hardware/en/tang/tang-primer-20k/primer-20k.html
// https://wiki.sipeed.com/hardware/en/tang/tang-primer-25k/primer-25k.html
export function primerContact(board: PrimerBoardId, side: 'left' | 'right', i: number) {
  const inset = side === 'left' ? 0 : pitch;
  const pmod = (index: number, spacing: number, center: number) =>
    (Math.floor(index / 6) - center) * spacing + ((index % 6) - 2.5) * pitch;
  switch (board) {
    case 'tangprimer20k':
      return { x: pmod(i, 19, 1.5), z: -25 + inset, socket: true };
    case 'tangprimer25k':
      return i < 20
        ? { x: (i - 9.5) * pitch, z: -18.25 + inset, socket: false }
        : { x: pmod(i - 20, 22.5, 1), z: 17.5 - inset, socket: true };
    case 'tangprimer20klite': {
      if (i < 40)
        return {
          x: -35.5 + (i % 20) * pitch,
          z: (i < 20 ? -1 : 1) * (24.5 - inset),
          socket: false,
        };
      // The plug-in LED module covers both rows of J8.
      if (i >= 58) return;
      const j = (i - 40) % 12;
      return {
        x: (i < 52 ? -1 : 1) * (40 - inset),
        z: (j < 6 ? -17.5 : 4.8) + (j % 6) * pitch,
        socket: false,
      };
    }
  }
}

export const liteModuleTop = 9.5;
type Point = [number, number];
function part(
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  title: string,
  detail: string,
): BoardPart {
  return { id, x, z, w, d, h, title, detail };
}
/** Shared by rendering, key picking, pointer highlights and the parts overlay. */
export function primerParts(board: PrimerBoardId): BoardPart[] {
  const profile = boards[board];
  const lite = board === 'tangprimer20klite',
    small = board === 'tangprimer25k';
  const keys: Point[] = lite
    ? [
        [18.4, -23],
        [24, -23],
      ]
    : small
      ? [
          [28.5, -11.8],
          [28.5, -7.1],
        ]
      : profile.buttons.map((_, i) => [-41, -17 + i * 8]);
  const leds: Point[] = lite
    ? [
        [38.7, 8],
        [38.7, 14],
      ]
    : small
      ? [[-20, -9]]
      : profile.leds.map((_, i) => [41, 14 - 2.5 * i]);
  const parts = [
    ...keys.map(([x, z], i) =>
      part(
        's' + (i + 1),
        x,
        z,
        4.4,
        3.4,
        2.2,
        t('Кнопка {key}', { key: 'S' + (i + 1) }),
        profile.buttonsActiveLow
          ? t('Вывод {pin}. При нажатии на нём 0, при отпускании 1.', { pin: profile.buttons[i]! })
          : t('Вывод {pin}. При нажатии на нём 1, при отпускании 0.', { pin: profile.buttons[i]! }),
      ),
    ),
    ...leds.map(([x, z], i) =>
      part(
        'led' + i,
        x,
        z,
        2.45,
        1.8,
        1.03 + (lite ? liteModuleTop : 0),
        lite ? t('Модуль J8 · LED{index}', { index: i }) : small ? 'READY' : 'LED' + i,
        t('Светится при {level} на выводе {pin}.', {
          level: profile.ledsActiveLow ? 0 : 1,
          pin: profile.leds[i]!,
        }),
      ),
    ),
  ];
  const clock = t('Тактирование {freq} МГц на выводе {pin}.', {
    freq: profile.clockMHz,
    pin: profile.clock,
  });
  const usb = (x: number, z: number, w: number, d: number) =>
    part('usb', x, z, w, d, 3.26, 'USB-C · JTAG', t('Разъём питания и встроенного отладчика.'));
  if (small)
    return [
      ...parts,
      usb(29, 1.4, 7.5, 8.94),
      part(
        'usb-a',
        -27,
        0,
        11,
        13,
        6,
        'USB-A',
        t('Разъём USB для периферии. В лаборатории не моделируется.'),
      ),
      part('fpga', -3, -3.6, 9.2, 9.2, 4.9, 'Gowin GW5A-25A', clock),
      part('flash', 7, -3.6, 4, 5, 5.2, 'SPI Flash', t('Память для хранения конфигурации ПЛИС.')),
      part('debug', 17, 0, 5.2, 5.2, 1.2, 'BL616', t('Встроенный отладчик USB–JTAG и UART.')),
    ];
  parts.push(
    part('fpga', -4, 2, 16.5, 16.5, 5.3, 'Gowin GW2A-18', clock),
    part(
      'ddr',
      -21.8,
      2,
      10,
      14,
      5.3,
      'DDR3',
      t('Внешняя память на модуле. В лаборатории не моделируется.'),
    ),
    part('jtag', 26, 13, 10, 4, 6.4, 'JTAG', t('Разъём внешнего отладчика на модуле ПЛИС.')),
  );
  if (!lite)
    parts.push(
      usb(33, 32, 8.94, 7.5),
      part(
        'usb-otg',
        -4,
        32,
        8.94,
        7.5,
        3.26,
        'USB-C · OTG',
        t('Разъём USB для периферии. В лаборатории не моделируется.'),
      ),
      part('hdmi', 15, 30, 15, 11, 6, 'HDMI', t('Видеовыход. В лаборатории не моделируется.')),
      part(
        'ethernet',
        -21,
        26,
        16,
        18,
        13,
        'RJ45',
        t('Разъём Ethernet. В лаборатории не моделируется.'),
      ),
    );
  return parts;
}
