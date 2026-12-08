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
  {
    id: 'real-ws2812-bit',
    chapter: 'real',
    title: t('WS2812: бит из ширины импульса'),
    minutes: 10,
    theory: [
      {
        title: t('Светодиод на одной линии'),
        md: t(
          'На плате Tang Nano 20K есть умный светодиод WS2812: он подключён к контакту 79 и принимает цвет по единственному проводу. Нет ни тактового сигнала, ни адреса — значение бита кодируется только шириной импульса. Короткий высокий импульс — это 0, длинный — 1.',
        ),
        code: t(
          '0: высокий 0,4 мкс, низкий 0,85 мкс\n1: высокий 0,8 мкс, низкий 0,45 мкс\nвесь бит: около 1,25 мкс',
        ),
      },
      {
        title: t('Время в тактах'),
        md: t(
          'Такт платы — 27 МГц, то есть около 37 нс. Значит бит длится около 34 тактов: нулю отдают 11 тактов высокого уровня, единице — 22. Счётчик считает от 0 до 33, и пока его значение меньше порога, линия высокая. Порог выбирают по значению бита: 11 для нуля, 22 для единицы.',
        ),
        code: "assign data = bit_in ?\n    (count < 6'd22) :\n    (count < 6'd11);",
      },
    ],
    quiz: {
      question: t('Как линия WS2812 отличает 1 от 0?'),
      options: [
        t('Шириной высокого импульса: у единицы он длиннее'),
        t('Уровнем напряжения: у единицы он выше'),
        t('Отдельным проводом для единиц'),
      ],
      answer: 0,
      explain: t(
        'Провод один, уровни одинаковые. Различается только время высокого уровня внутри бита.',
      ),
      feedback: {
        1: t('Уровни одинаковы — 0 и 3,3 В. Что тогда различается между нулём и единицей?'),
        2: t('Провод у светодиода один. Информацию несёт время.'),
      },
    },
    practice: {
      text: t(
        'Допиши счётчик count (сброс обнуляет, после 33 снова 0, иначе +1) и сформируй data: при bit_in = 1 высокий уровень 22 такта, при bit_in = 0 — 11 тактов от начала бита.',
      ),
      starter: `// Урок: бит для WS2812
module top (
    input wire clk,
    input wire reset,
    input wire bit_in,
    output wire data
);
    reg [5:0] count;
    always @(posedge clk) begin
        if (reset) count <= 0;
        // TODO: считай от 0 до 33 по кругу
    end
    // TODO: ширина импульса по bit_in
    assign data = 1'b0;
endmodule
`,
      solution: `// Урок: бит для WS2812
module top (
    input wire clk,
    input wire reset,
    input wire bit_in,
    output wire data
);
    reg [5:0] count;
    always @(posedge clk) begin
        if (reset) count <= 0;
        else if (count == 33) count <= 0;
        else count <= count + 1;
    end
    assign data = bit_in ? (count < 22) :
                           (count < 11);
endmodule
`,
      output: 'data',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 72,
        inputs: { bit_in: '1' },
        stimuli: [{ cycle: 36, inputs: { bit_in: '0' } }],
      },
      cases: [
        { title: t('Единица: импульс начался'), cycle: 5, inputs: {}, expected: '1' },
        { title: t('Единица: ещё высокий, 22-й такт'), cycle: 21, inputs: {}, expected: '1' },
        { title: t('Единица: высокий кончился'), cycle: 22, inputs: {}, expected: '0' },
        { title: t('Единица: низкий до конца бита'), cycle: 33, inputs: {}, expected: '0' },
        { title: t('Новый бит начался'), cycle: 34, inputs: {}, expected: '1' },
        {
          title: t('Ноль: ещё высокий, 11-й такт'),
          cycle: 44,
          inputs: { bit_in: '0' },
          expected: '1',
        },
        { title: t('Ноль: высокий кончился'), cycle: 45, inputs: { bit_in: '0' }, expected: '0' },
        {
          title: t('Ноль: низкий до конца бита'),
          cycle: 67,
          inputs: { bit_in: '0' },
          expected: '0',
        },
      ],
      hints: [
        t('Счётчик должен сбрасываться в 0 после значения 33, иначе прибавлять единицу.'),
        t('Высокий уровень — пока count меньше порога: 22 для единицы, 11 для нуля.'),
        "assign data = bit_in ? (count < 6'd22) : (count < 6'd11);",
      ],
    },
  },
  {
    id: 'real-uart-send',
    chapter: 'real',
    title: t('UART: передать байт по одному проводу'),
    minutes: 12,
    theory: [
      {
        title: t('Кадр из десяти бит'),
        md: t(
          'UART передаёт байт по линии `tx`, которую подключают к контакту 69 (на плате она идёт в USB-мост). В покое линия высокая. Передача начинается стартовым битом 0, потом идут 8 бит данных, младший первым, и кончается стоповым битом 1. Всего десять бит, у каждого одна и та же длительность.',
        ),
        code: t('покой: 1\nстарт: 0\nданные: D0 D1 … D7\nстоп: 1'),
      },
      {
        title: t('Сдвиг по таймеру'),
        md: t(
          'Кадр собирают в десятибитный регистр `{1, данные, 0}` и сдвигают вправо раз в длительность бита; на линию выдают младший бит. На плате бит длится 234 такта (115200 бод). В уроке берём 4 такта, чтобы кадр было видно целиком; логика остаётся той же.',
        ),
        code: "frame <= {1'b1, data, 1'b0};\n...\nframe <= {1'b1, frame[9:1]};\nassign tx = busy ? frame[0] : 1'b1;",
      },
    ],
    quiz: {
      question: t('Какой бит байта UART отправляет первым после стартового?'),
      options: [t('Младший, D0'), t('Старший, D7'), t('Стоповый бит')],
      answer: 0,
      explain: t('UART передаёт данные младшим битом вперёд: D0, затем D1 и так до D7.'),
      feedback: {
        1: t('Со старшего начинают в других протоколах. У UART порядок обратный.'),
        2: t('Стоп завершает кадр. После старта идут данные.'),
      },
    },
    practice: {
      text: t(
        'Передатчик почти готов: по send он загружает кадр и ставит busy. Допиши сдвиг: раз в 4 такта кадр сдвигается вправо (старшие разряды заполняются единицами), после десятого бита busy сбрасывается.',
      ),
      starter: `// Урок: передатчик UART
module top (
    input wire clk,
    input wire reset,
    input wire send,
    input wire [7:0] data,
    output wire tx
);
    reg busy;
    reg [1:0] tick;
    reg [3:0] n;
    reg [9:0] frame;
    always @(posedge clk) begin
        if (reset) begin
            busy <= 0; tick <= 0; n <= 0;
            frame <= 10'h3FF;
        end else if (!busy) begin
            if (send) begin
                frame <= {1'b1,data,1'b0};
                busy <= 1; tick <= 0;
                n <= 0;
            end
        end
        // TODO: пока busy, сдвигай кадр раз в 4 такта
    end
    assign tx = busy ? frame[0] : 1'b1;
endmodule
`,
      solution: `// Урок: передатчик UART
module top (
    input wire clk,
    input wire reset,
    input wire send,
    input wire [7:0] data,
    output wire tx
);
    reg busy;
    reg [1:0] tick;
    reg [3:0] n;
    reg [9:0] frame;
    always @(posedge clk) begin
        if (reset) begin
            busy <= 0; tick <= 0; n <= 0;
            frame <= 10'h3FF;
        end else if (!busy) begin
            if (send) begin
                frame <= {1'b1,data,1'b0};
                busy <= 1; tick <= 0;
                n <= 0;
            end
        end else if (tick == 2'd3) begin
            tick <= 0;
            frame <= {1'b1, frame[9:1]};
            if (n == 9) busy <= 0;
            else n <= n + 1;
        end else tick <= tick + 1;
    end
    assign tx = busy ? frame[0] : 1'b1;
endmodule
`,
      output: 'tx',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 60,
        inputs: { send: '0', data: '165' },
        stimuli: [
          { cycle: 3, inputs: { send: '1' } },
          { cycle: 4, inputs: { send: '0' } },
        ],
      },
      cases: [
        { title: t('Покой: линия высокая'), cycle: 2, inputs: {}, expected: '1' },
        { title: t('Стартовый бит'), cycle: 4, inputs: {}, expected: '0' },
        { title: t('D0 = 1'), cycle: 8, inputs: {}, expected: '1' },
        { title: t('D1 = 0'), cycle: 12, inputs: {}, expected: '0' },
        { title: t('D2 = 1'), cycle: 16, inputs: {}, expected: '1' },
        { title: t('D3 = 0'), cycle: 20, inputs: {}, expected: '0' },
        { title: t('D4 = 0'), cycle: 24, inputs: {}, expected: '0' },
        { title: t('D5 = 1'), cycle: 28, inputs: {}, expected: '1' },
        { title: t('D6 = 0'), cycle: 32, inputs: {}, expected: '0' },
        { title: t('D7 = 1'), cycle: 36, inputs: {}, expected: '1' },
        { title: t('Стоповый бит'), cycle: 40, inputs: {}, expected: '1' },
        { title: t('После кадра линия высокая'), cycle: 50, inputs: {}, expected: '1' },
      ],
      hints: [
        t('Пока busy равен 1, считай tick; когда он дошёл до 3, сдвигай кадр вправо.'),
        t(
          "Сдвиг вправо с единицей слева: frame <= {1'b1, frame[9:1]}; после десятого бита busy <= 0.",
        ),
        "else if (tick == 2'd3) begin tick <= 0; frame <= {1'b1, frame[9:1]}; if (n == 9) busy <= 0; else n <= n + 1; end else tick <= tick + 1;",
      ],
    },
  },
  {
    id: 'real-capstone-build',
    chapter: 'real',
    title: t('Итог, шаг 2–4: код, выводы, прошивка'),
    minutes: 14,
    theory: [
      {
        title: t('Кнопка требует синхронизатора'),
        md: t(
          'Кнопку нажимают в любой момент, а схема читает её только на фронте такта. Если сигнал изменится рядом с фронтом, триггер может «растеряться» и выдать мусор. Поэтому внешний вход пропускают через два триггера подряд: первый ловит сигнал, второй отдаёт его уже спокойным. Светодиод на плате горит при нуле, поэтому выход инвертируют.',
        ),
        code: 'always @(posedge clk) begin\n    s1 <= btn;\n    s2 <= s1;\nend\nassign led_n = ~s2;',
      },
      {
        title: t('Контакты и прошивка'),
        md: t(
          'Когда код проверен, остаются два шага. В файле выводов каждому порту дают контакт платы: `clk` — 4, `btn` — 87 (кнопка S2), `led_n` — 15 (светодиод LED0). Потом проект собирают: синтез, размещение, трассировка и создание файла прошивки. Прошивку записывают в плату по USB — и светодиод отвечает на нажатие.',
        ),
        code: t('IO_LOC "clk" 4;\nIO_LOC "btn" 87;\nIO_LOC "led_n" 15;'),
      },
    ],
    quiz: {
      question: t('Зачем кнопку пропускают через два триггера подряд?'),
      options: [
        t('Чтобы нестабильный сигнал успел успокоиться до того, как его прочтёт схема'),
        t('Чтобы светодиод горел вдвое ярче'),
        t('Чтобы кнопка работала без контакта на плате'),
      ],
      answer: 0,
      explain: t(
        'Внешний сигнал не связан с тактом. Два триггера дают первому время «разобраться», и дальше схема читает уверенный уровень.',
      ),
      feedback: {
        1: t('Яркость от триггеров не зависит. Что они делают с сигналом: держат или усиливают?'),
        2: t('Контакт нужен всегда: без него сигнал не попадёт в плату.'),
      },
    },
    practice: {
      text: t(
        'Допиши синхронизатор: s1 берёт btn, s2 берёт s1; сброс обнуляет оба. Светодиод горит при нуле, поэтому led_n — это инвертированный s2.',
      ),
      starter: `// Итог: кнопка и светодиод на плате
module top (
    input wire clk,
    input wire reset,
    input wire btn,
    output wire led_n
);
    reg s1, s2;
    always @(posedge clk) begin
        if (reset) begin
            s1 <= 0;
            s2 <= 0;
        end
        // TODO: передай btn через два триггера
    end
    // TODO: светодиод горит при нуле
    assign led_n = 1'b1;
endmodule
`,
      solution: `// Итог: кнопка и светодиод на плате
module top (
    input wire clk,
    input wire reset,
    input wire btn,
    output wire led_n
);
    reg s1, s2;
    always @(posedge clk) begin
        if (reset) begin
            s1 <= 0;
            s2 <= 0;
        end else begin
            s1 <= btn;
            s2 <= s1;
        end
    end
    assign led_n = ~s2;
endmodule
`,
      output: 'led_n',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 14,
        inputs: { btn: '0' },
        stimuli: [
          { cycle: 3, inputs: { btn: '1' } },
          { cycle: 8, inputs: { btn: '0' } },
        ],
      },
      cases: [
        { title: t('Не нажато: светодиод погашен'), cycle: 2, inputs: {}, expected: '1' },
        { title: t('Кнопка нажата: ещё один такт задержки'), cycle: 3, inputs: {}, expected: '1' },
        { title: t('Светодиод загорелся'), cycle: 4, inputs: {}, expected: '0' },
        { title: t('Держим нажатой: горит'), cycle: 7, inputs: {}, expected: '0' },
        { title: t('Кнопка отпущена: задержка'), cycle: 8, inputs: {}, expected: '0' },
        { title: t('Светодиод погас'), cycle: 9, inputs: {}, expected: '1' },
      ],
      hints: [
        t('В ветке else за сбросом на каждом такте s1 берёт btn, а s2 берёт s1.'),
        t('Светодиод горит при нуле, значит, выход — это s2 с обратным знаком.'),
        'else begin s1 <= btn; s2 <= s1; end   assign led_n = ~s2;',
      ],
    },
  },
];
