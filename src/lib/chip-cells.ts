import { t } from './i18n';
import type { PlacedCell } from '../../shared/physical';
import { layerOfCell, type ChipLayer } from './chip-map';

/**
 * What a placed cell is, in words a beginner can use. nextpnr names cells by their Gowin type
 * (`GSR`, `DFFE`, `ALU`), which says little; the map shows this description beside the name.
 */
export interface CellInfo {
  /** Short name of the kind of element: «Триггер», «Таблица истинности». */
  title: string;
  /** What it does for the design, in a sentence. */
  role: string;
  /** Put there by the tools, not written by the learner: the name carries no information. */
  auto: boolean;
  layer: Exclude<ChipLayer, 'routing'>;
}

const info = (cell: PlacedCell, title: string, role: string, auto = false): CellInfo => ({
  title,
  role,
  auto,
  layer: layerOfCell(cell),
});

export function describeCell(cell: PlacedCell): CellInfo {
  const type = cell.type.toUpperCase();
  if (type === 'GSR')
    return info(
      cell,
      t('Глобальный сброс'),
      t(
        'Служебный блок Gowin: при включении питания приводит все триггеры в начальное состояние. Его добавляет сам синтезатор.',
      ),
      true,
    );
  if (type === 'GND' || type === 'VCC')
    return info(
      cell,
      type === 'VCC' ? t('Постоянная единица') : t('Постоянный ноль'),
      t('Источник константы: сюда подключают входы, которые всегда равны 1 или 0.'),
      true,
    );
  if (/^(R?PLL|PLLVR|PLLA)/.test(type))
    return info(
      cell,
      t('Умножитель частоты (PLL)'),
      t('Из частоты платы 27 МГц делает другую, более высокую или низкую.'),
    );
  if (/^(OSC|OSCZ|OSCH|OSCF|OSCO)/.test(type))
    return info(cell, t('Встроенный генератор'), t('Источник тактового сигнала внутри кристалла.'));
  if (/BUF/.test(type) && cell.category !== 'IO')
    return info(
      cell,
      t('Буфер сигнала'),
      t('Усиливает сигнал и разносит его по кристаллу, например тактовый.'),
      true,
    );
  if (cell.category === 'IO' || /^(IBUF|OBUF|IOBUF|TBUF|IOB)/.test(type)) {
    const output = /^OBUF|^TBUF/.test(type);
    const input = /^IBUF/.test(type);
    return info(
      cell,
      input ? t('Входной вывод') : output ? t('Выходной вывод') : t('Вывод кристалла'),
      input
        ? t('Принимает сигнал снаружи — например, от кнопки.')
        : output
          ? t('Выдаёт сигнал наружу — например, на светодиод.')
          : t('Выход схемы к ножке микросхемы.'),
    );
  }
  if (cell.category === 'FF' || /^DFF|^DL|^LATCH/.test(type))
    return info(
      cell,
      t('Триггер'),
      t(
        'Запоминает один бит и обновляет его по фронту такта. Из таких ячеек состоят регистры и счётчики.',
      ),
    );
  if (cell.category === 'ALU' || type === 'ALU')
    return info(
      cell,
      t('Сумматор (ALU)'),
      t('Один разряд сложения или сравнения: цепочка таких ячеек считает счётчики и сумму.'),
    );
  if (/^MUX2_LUT/.test(type))
    return info(
      cell,
      t('Объединение таблиц'),
      t('Соединяет две таблицы LUT, когда логике не хватает четырёх входов.'),
    );
  if (cell.category === 'LUT' || /^LUT/.test(type))
    return info(
      cell,
      t('Таблица истинности (LUT)'),
      t('Таблица ответов на 4 входа: из неё собраны ваши логические выражения.'),
    );
  if (cell.category === 'BRAM' || /^(SP|DP|SDP|pROM|ROM)/i.test(type))
    return info(cell, t('Блок памяти'), t('Хранит массивы данных: буфер, ПЗУ, таблицу значений.'));
  if (cell.category === 'DSP' || /^(MULT|PADD|ALU54)/.test(type))
    return info(cell, t('Умножитель (DSP)'), t('Быстро умножает и складывает большие числа.'));
  return info(cell, cell.type, t('Элемент кристалла. Подробности — по ссылке на тип ячейки.'));
}

/** The name the learner wrote, or nothing when the tools made it up (`GSR`, `$PACKER_GND`). */
export function visibleName(cell: PlacedCell): string {
  const short = cell.name.slice(cell.name.lastIndexOf('.') + 1);
  if (short.toUpperCase() === cell.type.toUpperCase() || /^\$?PACKER_/.test(short)) return '';
  return short;
}

/** What kind of tile it is, from where it stands and what stands in it. */
export function tileKind(
  tile: { cells: PlacedCell[]; x: number; y: number },
  edge: boolean,
): { title: string; hint: string } {
  const layers = new Set(tile.cells.map((cell) => layerOfCell(cell)));
  if (edge)
    return {
      title: t('Тайл ввода-вывода'),
      hint: t('У края кристалла: отсюда схема выходит к ножкам микросхемы.'),
    };
  if (layers.has('memory'))
    return {
      title: t('Тайл памяти и DSP'),
      hint: t('Блочная память или умножитель.'),
    };
  if (!tile.cells.length)
    return { title: t('Свободный тайл'), hint: t('Здесь ничего не размещено.') };
  if (tile.cells.every((cell) => describeCell(cell).auto))
    return {
      title: t('Служебный тайл'),
      hint: t('В нём только элементы, которые добавил синтезатор.'),
    };
  return {
    title: t('Тайл логики'),
    hint: t('Квадрат кристалла: 8 таблиц LUT и 6 триггеров.'),
  };
}
