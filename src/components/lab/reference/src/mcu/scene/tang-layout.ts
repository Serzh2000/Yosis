import { boards } from '../../../../../../../shared/boards';
import { t } from '../../../../../../../shared/i18n';
import type { BoardPart } from './board-parts';
import { boardPackages } from './board-packages';
import { mcuBoards } from '../../../shared/mcu';

function tangLook(board: 'tangnano' | 'tangnano9k' | 'tangnano4k' | 'tangnano1k', pcb: string) {
  return {
    pcb,
    chip: mcuBoards[board].chip,
    name: boards[board].name.toUpperCase(),
    trace: 'rgba(118,139,166,.27)',
  };
}
export const smallTang = {
  tangnano: tangLook('tangnano', '#25252b'),
  tangnano9k: tangLook('tangnano9k', '#191e27'),
  tangnano4k: tangLook('tangnano4k', '#1c2328'),
  tangnano1k: tangLook('tangnano1k', '#1a202d'),
};

type SmallTang = keyof typeof smallTang;
export function isSmallTang(board: string): board is SmallTang {
  return Object.hasOwn(smallTang, board);
}

/** Fixed silk positions keep the LED and button designators beside the matching packages. */
export function tangInk(board: SmallTang) {
  const { name } = smallTang[board];
  const label = (text: string, x: number, z: number, size: number, angle = 0) => ({
    text,
    x,
    z,
    size,
    angle,
  });
  switch (board) {
    case 'tangnano9k':
      return [
        label(name, -8.3, 7.6, 1.28),
        label('SIPEED', -1.5, -0.2, 1.1, -Math.PI / 2),
        label('S1', -28.8, -7.4, 1.1),
        label('S2', -28.8, 7.4, 1.1),
        ...boards[board].leds.map((_, i) => label(String(i), -18.15, -5.75 + i * 2.3, 0.94)),
      ];
    case 'tangnano4k':
      return [
        label(name, -15, 5.8, 1.45),
        label('SIPEED', -16.5, 3.8, 1),
        label('S1', -24.6, -6.2, 1.15),
        label('S2', -24.6, 6.2, 1.15),
        label('LED', 15.7, -4.92, 0.87),
      ];
    case 'tangnano':
    case 'tangnano1k':
      return [
        label(name, 12.6, 0.52, 1.67),
        label('SIPEED', 22.8, 0.52, 1.22),
        label(board === 'tangnano' ? 'S2' : 'S1', -23.7, 5.9, 1.12),
        label(board === 'tangnano' ? 'S1' : 'S2', -23.7, -5.9, 1.12),
        label('RGB', 1.9, 5, 0.96),
      ];
  }
}

const part = (
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  title: string,
  detail: string,
): BoardPart => ({ id, x, z, w, d, h, title, detail });

/**
 * The Sipeed drawings have USB-C to the left. These footprints drive both the
 * meshes and hit testing. LED packages are enlarged for visibility on screen.
 */
export function smallTangParts(board: SmallTang): BoardPart[] {
  const { buttons, leds, clock, pinCount, package: pkg } = boards[board];
  const left = -boardPackages[board].width / 2;
  const key = (i: 0 | 1, x: number, z: number) =>
    part(
      i ? 's2' : 's1',
      x,
      z,
      3.4,
      4.4,
      2.2,
      i ? t('Кнопка S2') : t('Кнопка S1'),
      t('Вывод {pin}. При нажатии на нём 0, при отпускании 1.', { pin: buttons[i]! }),
    );
  const led = (i: number, x: number, z: number) =>
    part(
      'led' + i,
      x,
      z,
      2.45,
      1.8,
      1.03,
      'LED' + i,
      t('Горит при уровне 0 на выводе {pin}.', { pin: leds[i]! }),
    );
  const fpga = (x: number, z: number, size: number) =>
    part(
      'fpga',
      x,
      z,
      size,
      size,
      1.1,
      'Gowin ' + smallTang[board].chip,
      t('В этой микросхеме работает ваша схема. Корпус {pkg}, выводов {pins}.', {
        pkg,
        pins: pinCount,
      }),
    );
  const debug = (x: number, z: number) =>
    part(
      'debug',
      x,
      z,
      4.4,
      4.4,
      1,
      t('Отладчик USB-JTAG'),
      t('Загружает схему в ПЛИС через USB.'),
    );
  const oscillator = (x: number, z: number) =>
    part(
      'osc',
      x,
      z,
      3.2,
      2.5,
      0.9,
      t('Генератор {mhz} МГц', { mhz: boards[board].clockMHz }),
      t('Подаёт тактовый сигнал на вывод {pin} ПЛИС.', { pin: clock }),
    );
  const flash = (x: number, z: number) =>
    part(
      'flash',
      x,
      z,
      5.4,
      4,
      1,
      t('Флеш-память'),
      t('Хранит схему, чтобы после включения питания плата загрузила её сама.'),
    );
  const usb = part(
    'usb',
    left + 2.8,
    0,
    7.5,
    8.94,
    3.26,
    t('Разъём USB Type-C'),
    t('Питание и подключение встроенного программатора к компьютеру.'),
  );
  const hdmi = part(
    'hdmi',
    -left - 3.6,
    0,
    13.5,
    15.5,
    6.6,
    t('Разъём HDMI'),
    t('Выход видео: схема сама формирует сигнал для монитора.'),
  );
  const display = (x: number, z: number) =>
    part('fpc', x, z, 23, 5, 2.2, t('Разъём FPC'), t('Гибкий шлейф: сюда подключают экран RGB.'));

  switch (board) {
    case 'tangnano9k':
      return [
        key(0, -31.6, -7.4),
        key(1, -31.6, 7.4),
        ...leds.map((_, i) => led(i, -16, -5.75 + i * 2.3)),
        usb,
        debug(-22.5, 4.9),
        fpga(-8.1, 0.7, 10.5),
        oscillator(3, 1),
        flash(6.8, -6.2),
        part(
          'spi',
          14,
          0,
          4.4,
          5.8,
          2,
          t('Разъём экрана SPI'),
          t('Для подключения дисплея с интерфейсом SPI.'),
        ),
        display(10.4, 6.4),
        hdmi,
      ];
    case 'tangnano4k':
      return [
        key(0, -28, -8),
        key(1, -28, 8),
        led(0, 15.7, -6.6),
        usb,
        debug(-17.5, 0),
        fpga(7, -0.4, 6.5),
        oscillator(7, -6.3),
        flash(7, 5.7),
        part(
          'camera',
          -2.8,
          0,
          5.6,
          15.6,
          2.2,
          t('Разъём камеры'),
          t('Для подключения камеры с параллельным интерфейсом DVP.'),
        ),
        hdmi,
      ];
    case 'tangnano':
    case 'tangnano1k':
      return [
        key(0, -27.3, board === 'tangnano' ? -7.2 : 7.2),
        key(1, -27.3, board === 'tangnano' ? 7.2 : -7.2),
        part(
          'rgb',
          -1.1,
          4.8,
          3.2,
          3.2,
          1.2,
          t('RGB-светодиод платы'),
          t(
            'Красный канал на выводе {red}, зелёный на {green}, синий на {blue}. Каждый включается уровнем 0.',
            { red: leds[0]!, green: leds[1]!, blue: leds[2]! },
          ),
        ),
        usb,
        debug(-16, -0.6),
        fpga(-1.1, -0.6, 6.5),
        oscillator(-9, 5),
        ...(board === 'tangnano'
          ? [
              part(
                'psram',
                -9.6,
                -3.4,
                5.7,
                4.9,
                1.5,
                'PSRAM',
                t('Внешняя память на модуле. В лаборатории не моделируется.'),
              ),
            ]
          : []),
        display(15.7, -3.25),
      ];
  }
}
