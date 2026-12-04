import type { PartDef, PartProp, PinDef, PropOption, Resolved } from './catalog';
import { t } from '../../../shared/i18n';

/**
 * Parts that talk over a bus or a protocol: displays, memories, sensors, remote controls. Each one
 * names its behaviour in `params.model` (see bus/index.ts); the picture is chosen by `shape`.
 * Pin direction is seen from the part: `in` receives the FPGA's level, `out` drives an FPGA
 * input, `io` is an open-drain line that both sides may pull low (it needs a pull-up, which the
 * laboratory supplies).
 */
const pin = (id: string, dir: PinDef[2], label = id): PinDef => [id, label, dir];
const i2c: PinDef[] = [pin('SDA', 'io'), pin('SCL', 'in')];

const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(2, '0')}`;
const addresses = (from: number, count: number): PropOption[] =>
  Array.from({ length: count }, (_, index) => ({
    value: from + index,
    label: hex(from + index),
  }));
const addressProp = (from: number, count: number, hint: string): PartProp => ({
  key: 'address',
  label: t('Адрес I²C'),
  type: 'select',
  options: addresses(from, count),
  default: from,
  hint,
});

type Source = Omit<PartDef, 'pins' | 'kind'> & { pins?: readonly PinDef[] };
/** Fills the default pins and parameters from the default property values. */
function bus(model: string, source: Source): PartDef {
  const defaults = Object.fromEntries(
    (source.props ?? []).map((prop) => [prop.key, prop.default]),
  ) as Record<string, string | number | boolean>;
  const derived = source.derive?.(defaults);
  return {
    ...source,
    kind: 'bus',
    pins: derived?.pins ?? source.pins ?? [],
    params: { ...source.params, ...derived?.params, model },
    shape: derived?.shape ?? source.shape,
  };
}

const lcdSize: PartProp = {
  key: 'size',
  label: t('Размер'),
  type: 'select',
  options: [
    { value: '16x2', label: t('16 символов × 2 строки') },
    { value: '20x4', label: t('20 символов × 4 строки') },
  ],
  default: '16x2',
};
const lcdGeometry = (values: Readonly<Record<string, string | number | boolean>>) => {
  const wide = values.size === '20x4';
  return { columns: wide ? 20 : 16, rows: wide ? 4 : 2 };
};

export const BUS_PARTS: PartDef[] = [
  bus('ssd1306', {
    id: 'oled-ssd1306',
    title: t('OLED-экран 128×64 (SSD1306)'),
    group: 'Индикаторы',
    shape: 'bus-oled',
    pins: i2c,
    props: [addressProp(0x3c, 2, t('Обычно 0x3C; перемычка на плате меняет на 0x3D.'))],
    note: t(
      'Графический экран по I²C, адрес 0x3C: байт 0x00 — команды, 0x40 — пиксели. После включения он погашен.',
    ),
  }),
  bus('lcd-i2c', {
    id: 'lcd-i2c',
    title: t('ЖК-экран с переходником I²C'),
    group: 'Индикаторы',
    shape: 'bus-lcd',
    pins: i2c,
    props: [
      lcdSize,
      {
        ...addressProp(0x27, 1, t('У переходников PCF8574 это 0x27, у PCF8574A — 0x3F.')),
        options: [
          { value: 0x27, label: '0x27' },
          { value: 0x3f, label: '0x3F' },
        ],
      },
    ],
    derive: (values) => ({ params: lcdGeometry(values) }),
    note: t(
      'Символьный экран HD44780 за микросхемой PCF8574, адрес 0x27: каждый байт — это состояние ножек RS, E, подсветки и D4–D7.',
    ),
  }),
  bus('lcd-parallel', {
    id: 'lcd-parallel',
    title: t('ЖК-экран напрямую (HD44780)'),
    group: 'Индикаторы',
    shape: 'bus-lcd',
    props: [
      lcdSize,
      {
        key: 'bus',
        label: t('Шина данных'),
        type: 'select',
        options: [
          { value: 4, label: t('4 бита: D4–D7') },
          { value: 8, label: t('8 бит: D0–D7') },
        ],
        default: 4,
        hint: t('RW у этой детали подключён к земле: экран только принимает данные.'),
      },
    ],
    derive: (values) => ({
      params: { ...lcdGeometry(values), bits: values.bus },
      pins: [
        pin('RS', 'in'),
        pin('E', 'in'),
        ...(values.bus === 8 ? [0, 1, 2, 3] : []).map((n) => pin(`D${n}`, 'in')),
        ...[4, 5, 6, 7].map((n) => pin(`D${n}`, 'in')),
      ],
    }),
    note: t(
      'Символьный экран HD44780 на прямых проводах: RS, E и четыре (или восемь) линии данных; данные принимаются по спаду E.',
    ),
  }),
  bus('lm75', {
    id: 'lm75',
    title: t('Термометр LM75'),
    group: 'Датчики',
    shape: 'bus-lm75',
    pins: i2c,
    props: [addressProp(0x48, 8, t('Три ножки A0–A2 меняют адрес от 0x48 до 0x4F.'))],
    note: t(
      'Датчик температуры по I²C, адрес 0x48: регистр 0 отдаёт два байта, шаг 0,5 °C. Температуру задаёт ползунок.',
    ),
  }),
  bus('eeprom', {
    id: 'eeprom-24c02',
    title: t('Память EEPROM 24C02'),
    group: 'Микросхемы',
    shape: 'bus-eeprom',
    pins: i2c,
    props: [addressProp(0x50, 8, t('Три ножки A0–A2 меняют адрес от 0x50 до 0x57.'))],
    note: t(
      'Энергонезависимая память 256 байт по I²C, адрес 0x50. Запись занимает 5 мс, и пока она идёт, микросхема не отвечает.',
    ),
  }),
  bus('ds1307', {
    id: 'rtc-ds1307',
    supplyRail: '5V',
    title: t('Часы реального времени DS1307'),
    group: 'Микросхемы',
    shape: 'bus-rtc',
    pins: i2c,
    props: [
      {
        key: 'warp',
        label: t('Скорость хода'),
        type: 'select',
        options: [
          { value: 1, label: t('Как в жизни (×1)') },
          { value: 60, label: t('В 60 раз быстрее') },
          { value: 1000, label: t('В 1000 раз быстрее') },
        ],
        default: 1,
        live: true,
        hint: t(
          'Лаборатория считает медленнее реального времени, поэтому для показа можно ускорить часы.',
        ),
      },
    ],
    note: t(
      'Часы по I²C, адрес 0x68: секунды, минуты, часы и дата в двоично-десятичном виде. Питание 5 В. После включения остановлены, пока не сбросить бит CH.',
    ),
  }),
  bus('pcf8574', {
    id: 'pcf8574',
    title: t('Расширитель портов PCF8574'),
    group: 'Микросхемы',
    shape: 'bus-pcf8574',
    pins: i2c,
    props: [addressProp(0x20, 8, t('Три ножки A0–A2 меняют адрес от 0x20 до 0x27.'))],
    note: t(
      'Восемь выводов по I²C, адрес 0x20: запись 0 зажигает светодиод, замкнутый переключатель читается нулём.',
    ),
  }),
  bus('max7219', {
    id: 'max7219',
    supplyRail: '5V',
    title: t('Драйвер MAX7219'),
    group: 'Индикаторы',
    shape: 'bus-matrix',
    pins: [pin('DIN', 'in'), pin('CLK', 'in'), pin('CS', 'in', 'CS (LOAD)')],
    props: [
      {
        key: 'mode',
        label: t('Что подключено'),
        type: 'select',
        options: [
          { value: 'matrix', label: t('Матрица 8×8') },
          { value: 'digits', label: t('8 цифр с семью сегментами') },
        ],
        default: 'matrix',
      },
    ],
    derive: (values) => ({ shape: values.mode === 'digits' ? 'bus-digits' : 'bus-matrix' }),
    note: t(
      'Выводит картинку на матрицу или цифры по трём проводам: кадр из 16 бит (адрес и данные) защёлкивается передним фронтом CS. После включения погашен. Питание 5 В. На реальной плате нужен преобразователь уровней: MAX7219 гарантированно распознаёт единицу от 3,5 В.',
    ),
  }),
  bus('tm1637', {
    id: 'tm1637',
    title: t('Индикатор TM1637, 4 цифры'),
    group: 'Индикаторы',
    shape: 'bus-tm1637',
    pins: [pin('CLK', 'in'), pin('DIO', 'io')],
    params: { digits: 4 },
    note: t(
      'Четыре цифры с двоеточием на двух проводах: свой протокол со START, STOP и подтверждением; байты идут младшим битом вперёд.',
    ),
  }),
  bus('ws2812', {
    id: 'ws2812',
    title: t('Лента WS2812B'),
    group: 'Светодиоды',
    shape: 'bus-strip',
    pins: [pin('DIN', 'in')],
    props: [
      {
        key: 'pixels',
        label: t('Светодиодов в ленте'),
        type: 'select',
        options: [
          { value: 8, label: '8' },
          { value: 16, label: '16' },
        ],
        default: 8,
      },
    ],
    derive: (values) => ({ params: { pixels: values.pixels } }),
    note: t(
      'Адресуемые цветные светодиоды на одном проводе: бит — это длина импульса (0,4 мкс — ноль, 0,8 мкс — единица), цвет идёт в порядке G, R, B.',
    ),
  }),
  bus('mcp3008', {
    id: 'adc-mcp3008',
    title: t('АЦП MCP3008 с потенциометром'),
    group: 'Микросхемы',
    shape: 'bus-adc',
    pins: [pin('CS', 'in'), pin('CLK', 'in'), pin('DIN', 'in'), pin('DOUT', 'out')],
    analogPins: Array.from({ length: 8 }, (_, channel) => {
      const id = `CH${channel}`;
      return [id, id, 'analog-in'];
    }),
    note: t(
      'Десятибитный АЦП по SPI. Подключите AO датчика к CH0–CH7. Если CH0 свободен, используется встроенный потенциометр.',
    ),
  }),
  bus('hcsr04', {
    id: 'hc-sr04',
    supplyRail: '5V',
    title: t('Дальномер HC-SR04'),
    group: 'Датчики',
    shape: 'bus-hcsr04',
    pins: [pin('TRIG', 'in'), pin('ECHO', 'out')],
    note: t(
      'Питай HC-SR04 от 5 В. Импульс на TRIG запускает измерение, а ECHO выдаёт 58 мкс на сантиметр. На реальной плате понизь уровень ECHO с 5 В до 3,3 В перед входом ПЛИС.',
    ),
  }),
  bus('dht11', {
    id: 'dht11',
    title: t('Датчик DHT11'),
    group: 'Датчики',
    shape: 'bus-dht11',
    pins: [pin('DATA', 'io')],
    note: t(
      'Температура и влажность по одному проводу: ПЛИС тянет линию к нулю на 18 мс и отпускает, датчик отвечает 40 битами по длине импульса.',
    ),
  }),
  bus('ir', {
    id: 'ir-receiver',
    title: t('ИК-приёмник с пультом'),
    group: 'Датчики',
    shape: 'bus-ir',
    pins: [pin('OUT', 'out')],
    note: t(
      'Приёмник отдаёт кадр протокола NEC без несущей, активный уровень низкий: 9 мс нуля, 4,5 мс единицы, затем 32 бита адреса и команды.',
    ),
  }),
  bus('ps2', {
    id: 'ps2-keyboard',
    title: t('Клавиатура PS/2'),
    group: 'Кнопки и переключатели',
    shape: 'bus-ps2',
    pins: [pin('CLK', 'io'), pin('DATA', 'io')],
    note: t(
      'Клавиатура сама подаёт такты (около 12,5 кГц) и шлёт скан-коды набора 2: старт, 8 бит, нечётность, стоп. Отпускание клавиши — код F0.',
    ),
  }),
];

/** Width and height of the picture of a bus part on the bench. */
export function busBodySize(resolved: Resolved): [number, number] {
  switch (resolved.shape) {
    case 'bus-oled':
      return [276, 168];
    case 'bus-lcd':
      return [
        (resolved.params.columns as number) * 18 + 28,
        (resolved.params.rows as number) * 27 + 50,
      ];
    case 'bus-lm75':
      return [210, 84];
    case 'bus-eeprom':
      return [336, 124];
    case 'bus-rtc':
      return [190, 96];
    case 'bus-pcf8574':
      return [236, 92];
    case 'bus-matrix':
      return [160, 168];
    case 'bus-digits':
      return [340, 104];
    case 'bus-tm1637':
      return [220, 100];
    case 'bus-strip':
      return [(resolved.params.pixels as number) * 28 + 20, 58];
    case 'bus-adc':
      return [250, 66];
    case 'bus-hcsr04':
      return [250, 84];
    case 'bus-dht11':
      return [250, 110];
    case 'bus-ir':
      return [208, 196];
    case 'bus-ps2':
      return [372, 216];
    default:
      return [96, 70];
  }
}
