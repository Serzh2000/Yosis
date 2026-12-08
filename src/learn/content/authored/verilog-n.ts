// The chapter «Настоящая плата: детали на разъёмах». The bench lessons of the chapter «Н» wire a
// part to Tang Nano 20K; here the part is driven by code, and the practice is judged by the
// simulator with the polarity of that part. Pins are those of the headers J5 and J6 of the board.
import { table } from './helpers';
import type { VerilogLessonSpec } from './types';
import { t } from '../../../lib/i18n';

/** Segments a…g of a hexadecimal digit, bit 0 = a (the usual table, a segment lights at 1). */
const hexSegments = [
  0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71,
];
const bits = (value: number, width: number) => value.toString(2).padStart(width, '0');
/** A common-anode indicator lights a segment at 0: the table is turned over. */
const hexSegmentsN = hexSegments.map((value) => bits(~value & 0x7f, 7));

const segCase = (digit: number) => ({
  title: t('Цифра {digit}', { digit: digit.toString(16).toUpperCase() }),
  cycle: digit,
  inputs: { digit: String(digit) },
  expected: hexSegmentsN[digit]!,
});

export const specs: VerilogLessonSpec[] = [
  {
    id: 'real-rgb-colors',
    chapter: 'real',
    title: t('RGB-модуль: цвет по двум переключателям'),
    minutes: 8,
    theory: [
      {
        title: t('Общий анод: цвет горит при 0'),
        md: t(
          'В уроке «RGB-светодиод» вы подключили три вывода модуля к контактам платы. У модуля с **общим анодом** общий вывод идёт к питанию, поэтому цвет загорается, когда на его выводе **0**. Это та же полярность, что у светодиодов на самой плате Tang Nano 20K: они горят при нулевом уровне.\n\nВ коде удобно сначала решить, какие цвета включить («1 — включить»), а на порты выдать перевёрнутые значения: так не запутаться в полярности.',
        ),
        code: "wire red_on = 1;\nassign rgb_n = ~{red_on, 1'b0, 1'b0};",
      },
      {
        title: t('Три вывода — одна шина'),
        md: t(
          'Три вывода RGB удобно держать одной шиной `rgb_n[2:0]`: старший бит — красный, средний — зелёный, младший — синий. В файле выводов каждому биту даётся свой контакт разъёма J5, например:',
        ),
        code: 'IO_LOC "rgb_n[2]" 75;\nIO_LOC "rgb_n[1]" 80;\nIO_LOC "rgb_n[0]" 42;\nIO_PORT "rgb_n[2]"\n    IO_TYPE=LVCMOS33;',
      },
    ],
    quiz: {
      question: t('Модуль с общим анодом. Какое значение rgb_n зажжёт только красный цвет?'),
      options: [t('011: красный бит равен 0'), t('100: красный бит равен 1'), t('111')],
      answer: 0,
      explain: t(
        'Цвет горит при 0. Красный — старший бит, поэтому он 0, а зелёный и синий остаются 1 и не горят.',
      ),
      feedback: {
        1: t(
          'Это значение погасит красный и зажжёт зелёный с синим. Какая полярность у общего анода?',
        ),
        2: t('При 111 все три вывода равны 1, и ни один цвет не горит.'),
      },
    },
    practice: {
      text: t(
        'Два переключателя mode выбирают цвет: 00 — выключено, 01 — красный, 10 — зелёный, 11 — жёлтый (красный и зелёный вместе). Выход rgb_n — для модуля с общим анодом.',
      ),
      starter: `// Урок: RGB-модуль с общим анодом
module top (
    input wire [1:0] mode,
    output reg [2:0] rgb_n
);
    // TODO: выбери цвет по mode, помни: горит 0
    always @(*) rgb_n = 3'b111;
endmodule
`,
      solution: `// Урок: RGB-модуль с общим анодом
module top (
    input wire [1:0] mode,
    output reg [2:0] rgb_n
);
    always @(*) begin
        case (mode)
            2'd0: rgb_n = 3'b111;
            2'd1: rgb_n = 3'b011;
            2'd2: rgb_n = 3'b101;
            default: rgb_n = 3'b001;
        endcase
    end
endmodule
`,
      output: 'rgb_n',
      cases: table(['mode[1]', 'mode[0]'], ['111', '011', '101', '001']).map((item, row) => ({
        ...item,
        inputs: { mode: String(row) },
      })),
      hints: [
        t('Сначала реши, какие цвета горят, потом переверни: горит 0.'),
        t('Красный — старший бит rgb_n, зелёный — средний. Жёлтый — это красный и зелёный вместе.'),
        "2'd1: rgb_n = 3'b011; 2'd2: rgb_n = 3'b101; default: rgb_n = 3'b001;",
      ],
    },
  },
  {
    id: 'real-bar-level',
    chapter: 'real',
    title: t('Линейка: уровень тремя переключателями'),
    minutes: 8,
    theory: [
      {
        title: t('Уровень — это сколько горит'),
        md: t(
          'Светодиодную линейку используют как стрелочный прибор: чем больше число, тем больше светодиодов горит подряд. Такая запись называется «термометр». Число от 0 до 7 с трёх переключателей `level` превращается в восемь светодиодов: при 0 не горит ни один, при 3 горят три младших, при 7 — семь.',
        ),
        code: t('level  bar\n  0   00000000\n  1   00000001\n  3   00000111\n  7   01111111'),
      },
      {
        title: t('Сдвиг и вычитание'),
        md: t(
          'Короткий способ получить термометр: сдвинуть единицу на `level` разрядов и вычесть 1. Из `1 << 3` = `1000` вычитание даёт `0111`. Линейка подключается к восьми контактам разъёма J5, в коде им соответствует шина `bar[7:0]`. Светодиоды линейки горят при 1.',
        ),
        code: "assign bar = (9'd1 << level) - 9'd1;",
      },
    ],
    quiz: {
      question: t('Что покажет линейка при level = 5?'),
      options: [
        t('Пять светодиодов подряд с младшего'),
        t('Только пятый светодиод'),
        t('Все восемь'),
      ],
      answer: 0,
      explain: t(
        'Сдвиг 1 << 5 даёт 100000, вычитание единицы — 011111: пять младших битов равны 1.',
      ),
      feedback: {
        1: t('Один светодиод горел бы при записи 1 << 5 без вычитания. Что даёт «минус 1»?'),
        2: t('Все восемь горят при level = 8 и больше, а у level всего три бита.'),
      },
    },
    practice: {
      text: t(
        'Сделай уровень: bar равен нулю при level = 0, а при больших level горят подряд level младших светодиодов. level — трёхбитный.',
      ),
      starter: `// Урок: линейка-уровень
module top (
    input wire [2:0] level,
    output wire [7:0] bar
);
    // TODO: сдвинь единицу на level и вычти 1
    assign bar = 8'd0;
endmodule
`,
      solution: `// Урок: линейка-уровень
module top (
    input wire [2:0] level,
    output wire [7:0] bar
);
    assign bar = (9'd1 << level) - 9'd1;
endmodule
`,
      output: 'bar',
      cases: Array.from({ length: 8 }, (_, level) => ({
        title: t('Уровень {level}', { level }),
        cycle: level,
        inputs: { level: String(level) },
        expected: bits(2 ** level - 1, 8),
      })),
      hints: [
        t('Нужен «термометр»: level единиц подряд, начиная с младшего бита.'),
        t('Сдвиг единицы влево: 1 << level. Потом вычти единицу.'),
        "assign bar = (9'd1 << level) - 9'd1;",
      ],
    },
  },
  {
    id: 'real-seg-hex',
    chapter: 'real',
    title: t('Индикатор: шестнадцатеричная цифра'),
    minutes: 10,
    theory: [
      {
        title: t('Цифра — это набор сегментов'),
        md: t(
          'Индикатор из урока «Семисегментный индикатор» зажигает сегменты `a`…`g`. Чтобы показать цифру, нужна таблица: какие сегменты горят. Например, «1» — это `b` и `c`, а «8» — все семь. Шина `seg[6:0]` собрана так, что бит 0 — сегмент `a`, а бит 6 — сегмент `g`.',
        ),
        code: t('цифра  gfedcba\n  0    0111111\n  1    0000110\n  8    1111111\n  F    1110001'),
      },
      {
        title: t('Общий анод переворачивает таблицу'),
        md: t(
          'Таблица выше — для индикатора, где сегмент горит при **1** (общий катод). У индикатора с общим анодом сегмент горит при **0**, и все значения нужно перевернуть: вместо `0000110` для «1» на ножки подают `1111001`. Удобно держать в коде таблицу «как есть» и переворачивать одним знаком `~`. Сегменты занимают семь контактов разъёма J6.',
        ),
        code: t("// единица, общий анод\nassign seg_n = ~7'b0000110;"),
      },
    ],
    quiz: {
      question: t('Какие значения seg_n зажгут цифру «1» на индикаторе с общим анодом?'),
      options: [t('1111001: горят b и c, остальные погашены'), t('0000110'), t('1111111')],
      answer: 0,
      explain: t(
        '«1» — сегменты b и c, это биты 1 и 2. На общем аноде они горят при 0, остальные равны 1: получается 1111001.',
      ),
      feedback: {
        1: t('Это таблица для общего катода, где сегмент горит при 1. Что изменит общий анод?'),
        2: t('При 1111111 не горит ни один сегмент: все ножки равны 1.'),
      },
    },
    practice: {
      text: t(
        'Покажи цифру digit (0…F) на индикаторе с общим анодом: seg_n — семь бит gfedcba, сегмент горит при 0. Удобно записать таблицу для общего катода и перевернуть её через ~.',
      ),
      starter: `// Урок: шестнадцатеричный индикатор
module top (
    input wire [3:0] digit,
    output reg [6:0] seg_n
);
    reg [6:0] seg;
    always @(*) begin
        // TODO: таблица цифр gfedcba
        seg = 7'b0000000;
    end
    always @(*) seg_n = ~seg;
endmodule
`,
      solution: `// Урок: шестнадцатеричный индикатор
module top (
    input wire [3:0] digit,
    output reg [6:0] seg_n
);
    reg [6:0] seg;
    always @(*) begin
        case (digit)
${hexSegments
  .map(
    (value, digit) =>
      `            4'h${digit.toString(16).toUpperCase()}: seg = 7'b${bits(value, 7)};`,
  )
  .join('\n')}
            default: seg = 7'b0000000;
        endcase
    end
    always @(*) seg_n = ~seg;
endmodule
`,
      output: 'seg_n',
      cases: Array.from({ length: 16 }, (_, digit) => segCase(digit)),
      hints: [
        t('Запиши таблицу как для общего катода (горит 1), а на выход подай ~seg.'),
        t('Нужен case по digit из шестнадцати вариантов; каждый вариант — семь бит gfedcba.'),
        t("4'h0: seg = 7'b0111111; 4'h1: seg = 7'b0000110; и так далее до 4'hF."),
      ],
    },
  },
  {
    id: 'real-buzzer-tone',
    chapter: 'real',
    title: t('Зуммер: тон от делителя'),
    minutes: 10,
    theory: [
      {
        title: t('Звук — это быстрые переключения'),
        md: t(
          'Пассивный зуммер звучит с той частотой, с которой переключается его вход. Тактовый сигнал платы Tang Nano 20K — 27 МГц, это слишком высоко для слуха, поэтому его делят счётчиком. Бит счётчика меняется в 2, 4, 8… раз реже такта: если взять достаточно высокий бит, получится слышимый тон.',
        ),
        code: t('такт 27 МГц\ncount[12]: около 3,3 кГц\ncount[14]: около 0,8 кГц'),
      },
      {
        title: t('Включать тон по кнопке'),
        md: t(
          'Чтобы зуммер молчал, пока кнопка не нажата, тон пропускают через И с сигналом `play`. На плате сигнал `buzz` выводят на контакт 72 разъёма J5. Для проверки в уроке берём маленький счётчик: старший бит трёхбитного счётчика меняется каждые четыре такта.',
        ),
        code: 'assign buzz = play & count[2];',
      },
    ],
    quiz: {
      question: t('Как сделать тон ниже?'),
      options: [
        t('Взять более старший бит счётчика'),
        t('Взять более младший бит счётчика'),
        t('Включить play на дольше'),
      ],
      answer: 0,
      explain: t(
        'Старший бит меняется реже, значит, частота ниже. Каждый следующий бит вдвое медленнее предыдущего.',
      ),
      feedback: {
        1: t('Младший бит меняется быстрее и даёт более высокий тон.'),
        2: t('Длительность сигнала play задаёт, как долго звучит звук, но не его высоту.'),
      },
    },
    practice: {
      text: t(
        'Допиши счётчик count (сброс обнуляет, иначе +1) и выдай на buzz старший бит счётчика, пока play = 1; при play = 0 зуммер молчит.',
      ),
      starter: `// Урок: тон зуммера из делителя
module top (
    input wire clk,
    input wire reset,
    input wire play,
    output wire buzz
);
    reg [2:0] count;
    always @(posedge clk) begin
        if (reset) count <= 3'd0;
        // TODO: считай по кругу
    end
    // TODO: тон только при play
    assign buzz = 1'b0;
endmodule
`,
      solution: `// Урок: тон зуммера из делителя
module top (
    input wire clk,
    input wire reset,
    input wire play,
    output wire buzz
);
    reg [2:0] count;
    always @(posedge clk) begin
        if (reset) count <= 3'd0;
        else count <= count + 3'd1;
    end
    assign buzz = play & count[2];
endmodule
`,
      output: 'buzz',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 20,
        inputs: { play: '1' },
        stimuli: [{ cycle: 14, inputs: { play: '0' } }],
      },
      cases: [
        { title: t('После сброса тишина'), cycle: 3, inputs: {}, expected: '0' },
        { title: t('Тон пошёл вверх'), cycle: 4, inputs: {}, expected: '1' },
        { title: t('Конец половины периода'), cycle: 7, inputs: {}, expected: '1' },
        { title: t('Тон ушёл вниз'), cycle: 8, inputs: {}, expected: '0' },
        { title: t('Следующий период'), cycle: 12, inputs: {}, expected: '1' },
        { title: t('Нажатие отпущено: тишина'), cycle: 14, inputs: { play: '0' }, expected: '0' },
        { title: t('Тишина держится'), cycle: 15, inputs: { play: '0' }, expected: '0' },
      ],
      hints: [
        t('Счётчик должен прибавлять единицу на каждом такте, пока нет сброса.'),
        t('Тон — это старший бит счётчика: count[2]. Чтобы зуммер молчал, умножь его на play.'),
        t("else count <= count + 3'd1; и assign buzz = play & count[2];"),
      ],
    },
  },
];
