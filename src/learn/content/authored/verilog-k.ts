// Author: ZCode, December 2026. Chapter «Р. Разговор с внешним миром»: bytes over a wire, a
// foreign clock, a multiplexed display and the meaning of a press.
import type { LessonCase } from '../../../lib/lessons';
import type { VerilogLessonSpec } from './types';
import { t } from '../../../lib/i18n';

/** A case read at the end of a clock period. */
const at = (
  cycle: number,
  inputs: Record<string, string>,
  expected: string,
  title: string,
): LessonCase => ({ title, cycle, inputs, expected });

/** A case read at an explicit time in nanoseconds, late in its clock period. */
const when = (
  timeNs: number,
  inputs: Record<string, string>,
  expected: string,
  title: string,
): LessonCase => ({ title, cycle: Math.floor(timeNs / 10), timeNs, inputs, expected });

/** The segment table of the display lessons: gfedcba, active level 1. */
const SEGMENTS = `        case (digit)
            4'h0: seg = 7'h3F;
            4'h1: seg = 7'h06;
            4'h2: seg = 7'h5B;
            4'h3: seg = 7'h4F;
            4'h4: seg = 7'h66;
            4'h5: seg = 7'h6D;
            4'h6: seg = 7'h7D;
            4'h7: seg = 7'h07;
            4'h8: seg = 7'h7F;
            4'h9: seg = 7'h6F;
            4'hA: seg = 7'h77;
            4'hB: seg = 7'h7C;
            4'hC: seg = 7'h39;
            4'hD: seg = 7'h5E;
            4'hE: seg = 7'h79;
            default: seg = 7'h71;
        endcase`;

export const specs: VerilogLessonSpec[] = [
  {
    id: 'uart-tx',
    chapter: 'io',
    title: t('Передаём байт по UART'),
    minutes: 15,
    theory: [
      {
        title: t('Байт по одному проводу'),
        md: t(
          'UART — самый простой способ отправить байт по одному проводу. Тактовый провод не нужен: обе стороны договорились о скорости, её измеряют в **бодах** (битах в секунду). На Tang Nano 20K обычно берут 115200 бод.\n\nПередача начинается **стартовым битом**: линия, которая в покое держит 1, падает в 0. Дальше идут 8 бит байта, от младшего к старшему, по одному на каждый интервал времени. Заканчивает всё **стоповый бит**: линия возвращается к 1. Такой формат называют 8N1: восемь бит, без контроля чётности, один стоповый.',
        ),
        code: t(
          'байт 10110101, по 4 такта на бит:\n\n     0   1   0   1   0   1   1   0   1   1\n     ↑   b0  b1  b2  b3  b4  b5  b6  b7  ↑\n   старт                              стоп',
        ),
      },
      {
        title: t('Счётчик тактов и сдвиговый регистр'),
        md: t(
          'На такте 27 МГц один бит при 115200 бодах длится 234 такта. Считать такты внутри бита — работа первого счётчика. Выдавать биты по очереди — работа сдвигового регистра, знакомого по главе «Устойчивые схемы».\n\nПока передатчик свободен, `tx = 1`. Пришёл `start` — кладём байт в регистр и выдаём стартовый ноль. На каждой границе битов — очередной бит из регистра, в конце — стоповую единицу.',
        ),
        code: t(
          "if (start && !busy) begin\n    // стоповый бит и восемь бит данных\n    shift <= {1'b1, data};\n    busy <= 1'b1;\n    // стартовый бит\n    tx <= 1'b0;\nend else if (busy && count != 4'd1)\n    count <= count - 4'd1;\nelse if (busy) begin\n    // очередной бит\n    tx <= shift[0];\n    shift <= {1'b1, shift[8:1]};\nend",
        ),
      },
    ],
    quiz: {
      question: t(
        'Скорость линии 115200 бод. Сколько байт в секунду проходит по ней в формате 8N1?',
      ),
      options: [
        t('Около 11520: на каждый байт уходит 10 бит'),
        t('115200: по байту на каждый бит'),
        t('14400: по байту на каждые восемь бит'),
      ],
      answer: 0,
      explain: t(
        'На байт уходят 8 бит данных, стартовый и стоповый — всего 10. 115200 / 10 = 11520 байт в секунду.',
      ),
      feedback: {
        1: t(
          'Один бит переносит ровно один бит, а в байте их восемь, да ещё служебные. Посчитай, сколько бит приходится на один байт.',
        ),
        2: t(
          'Восемь бит — это только данные. В начале и в конце байта есть ещё два служебных бита.',
        ),
      },
    },
    practice: {
      text: t(
        'Допиши передатчик UART. В покое tx = 1. Когда приходит start (на один такт), передатчик выдаёт стартовый бит 0, затем 8 бит data от младшего к старшему, затем стоповый бит 1. Каждый бит длится BIT_CYCLES = 4 такта.',
      ),
      starter: `// Урок: передатчик UART
module top (
    input wire clk,
    input wire reset,
    input wire start,
    input wire [7:0] data,
    output reg tx,
    output reg busy
);
    parameter BIT_CYCLES = 4;

    reg [8:0] shift;   // стоповый бит и восемь бит данных
    reg [3:0] left;    // сколько бит ещё отдать
    reg [3:0] count;   // тактов до конца текущего бита

    always @(posedge clk) begin
        if (reset) begin
            tx <= 1'b1;
            busy <= 1'b0;
            left <= 4'd0;
            count <= 4'd0;
        end else if (!busy) begin
            tx <= 1'b1; // TODO: по start загрузить data и начать передачу
        end else if (count != 4'd1)
            count <= count - 4'd1;
        else begin
            count <= BIT_CYCLES;
            // TODO: выдать очередной бит из shift и сдвинуть регистр
        end
    end
endmodule
`,
      solution: `// Урок: передатчик UART
module top (
    input wire clk,
    input wire reset,
    input wire start,
    input wire [7:0] data,
    output reg tx,
    output reg busy
);
    parameter BIT_CYCLES = 4;

    // стоповый бит и восемь бит данных
    reg [8:0] shift;
    // сколько бит ещё отдать
    reg [3:0] left;
    // тактов до конца текущего бита
    reg [3:0] count;

    always @(posedge clk) begin
        if (reset) begin
            tx <= 1'b1;
            busy <= 1'b0;
            left <= 4'd0;
            count <= 4'd0;
        end else if (!busy) begin
            tx <= 1'b1;
            if (start) begin
                shift <= {1'b1, data};
                left <= 4'd9;
                count <= BIT_CYCLES;
                tx <= 1'b0;
                busy <= 1'b1;
            end
        end else if (count != 4'd1)
            count <= count - 4'd1;
        else begin
            count <= BIT_CYCLES;
            tx <= shift[0];
            shift <= {1'b1, shift[8:1]};
            left <= left - 4'd1;
            if (left == 4'd1)
                busy <= 1'b0;
        end
    end
endmodule
`,
      output: 'tx',
      // The bytes are read in the middle of every bit, so a design that starts a cycle
      // earlier or later still shows the same line.
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 90,
        inputs: { start: '0', data: '181' },
        stimuli: [
          { cycle: 2, inputs: { start: '1' } },
          { cycle: 3, inputs: { start: '0' } },
          { cycle: 44, inputs: { data: '15' } },
          { cycle: 46, inputs: { start: '1' } },
          { cycle: 47, inputs: { start: '0' } },
        ],
      },
      cases: [
        when(45, { start: '0', data: '181' }, '0', t('Стартовый бит: ноль')),
        when(85, { start: '0', data: '181' }, '1', t('Бит 0: младший бит данных')),
        when(125, { start: '0', data: '181' }, '0', t('Бит 1')),
        when(165, { start: '0', data: '181' }, '1', t('Бит 2')),
        when(205, { start: '0', data: '181' }, '0', t('Бит 3')),
        when(245, { start: '0', data: '181' }, '1', t('Бит 4')),
        when(285, { start: '0', data: '181' }, '1', t('Бит 5')),
        when(325, { start: '0', data: '181' }, '0', t('Бит 6')),
        when(365, { start: '0', data: '181' }, '1', t('Бит 7: старший бит')),
        when(405, { start: '0', data: '181' }, '1', t('Стоповый бит: единица')),
        when(445, { start: '0', data: '15' }, '1', t('Линия свободна')),
        when(465, { start: '1', data: '15' }, '0', t('Второй байт: стартовый бит')),
        when(505, { start: '0', data: '15' }, '1', t('Бит 0 второго байта: 00001111')),
        when(665, { start: '0', data: '15' }, '0', t('Бит 4 второго байта')),
        when(785, { start: '0', data: '15' }, '0', t('Бит 7 второго байта')),
        when(825, { start: '0', data: '15' }, '1', t('Стоповый бит второго байта')),
      ],
      hints: [
        t(
          'Count считает такты до конца бита. Когда остался один (count == 1), на следующем такте пора менять бит.',
        ),
        t(
          "Очередной бит — это shift[0]. Выдай его на tx, затем сдвинь регистр вправо и положи в старший разряд 1: shift <= {1'b1, shift[8:1]};",
        ),
        t(
          "По start: shift <= {1'b1, data}; left <= 4'd9; count <= BIT_CYCLES; tx <= 1'b0; busy <= 1'b1. Когда бит выдан и left был равен 1, опусти busy.",
        ),
      ],
    },
  },
  {
    id: 'uart-rx',
    chapter: 'io',
    title: t('Принимаем байт по UART'),
    minutes: 15,
    theory: [
      {
        title: t('Ловим начало'),
        md: t(
          'Приёмник зеркально противоположен передатчику: он смотрит на линию и ждёт, когда единица покоя упадёт в ноль. Это стартовый бит — сигнал «приготовься, сейчас пойдут биты данных».\n\nОтсчитать ровно BIT_CYCLES от падения нельзя: попадёшь на границу, где значение как раз меняется. Поэтому приёмник ждёт **полтора бита** — до середины бита 0, — а дальше берёт выборку в середине каждого бита.',
        ),
        code: t(
          'rx: ‾‾‾|________‾‾‾‾‾‾‾‾________‾‾‾‾‾‾‾‾‾\n         старт   b0=1    b1=0    стоп\nвыборка:          ^       ^       ^',
        ),
      },
      {
        title: t('Куда складывать биты'),
        md: t(
          'Биты приходят по очереди, младший первым. Заведём счётчик `step`: 0 — это бит 0, 1 — бит 1, и так до 7. Выборку кладём в разряд `data[step]`, после чего step увеличивается. После восьми бит приходит очередь стопового: он должен быть единицей.\n\nКогда байт принят, приёмник поднимает `valid` на один такт и возвращается к ожиданию следующего стартового бита. А если стоповый бит оказался нулём, посылка битая: `valid` не поднимается.',
        ),
        code: t(
          "if (step < 8) begin\n    data[step] <= rx;\n    step <= step + 4'd1;\nend else begin\n    busy  <= 1'b0;\n    // стоповый бит — единица\n    valid <= rx;\nend",
        ),
      },
    ],
    quiz: {
      question: t(
        'Приёмник заметил стартовый бит. Почему первый бит данных выбирают через полтора бита, а не через один?',
      ),
      options: [
        t('Чтобы попасть в середину бита, подальше от его границ'),
        t('Чтобы скомпенсировать задержку провода'),
        t('Тактов не хватает на целый бит'),
      ],
      answer: 0,
      explain: t(
        'Сигнал меняется на границах битов. Выборка точно на границе может зацепить соседний бит, а в середине значение надёжно.',
      ),
      feedback: {
        1: t(
          'Задержка провода на такой скорости ничтожна. Подумай, в какой момент бита значение меняется.',
        ),
        2: t(
          'Тактов хватает: на бит отведено целое число. Дело не в количестве, а в том, где внутри бита делать выборку.',
        ),
      },
    },
    practice: {
      text: t(
        'Допиши приёмник UART. Начало уже написано: заметив стартовый бит, схема ждёт полтора бита, до середины бита 0. Твоя часть — на каждой выборке класть бит в разряд data[step], а после восьми бит проверить стоповый и поднять valid. Проверка читает valid и data как одно слово: сначала бит valid, потом восемь бит data. Среди посылок есть битая, без стопового бита: на неё valid отвечать не должен.',
      ),
      starter: `// Урок: приёмник UART
module top (
    input wire clk,
    input wire reset,
    input wire rx,
    output reg [7:0] data,
    output reg valid
);
    parameter BIT_CYCLES = 4;   // тактов на один бит
    parameter HALF = 2;         // половина бита

    reg busy;
    reg [3:0] count;   // тактов до середины бита
    reg [3:0] step;    // сколько бит уже взяли

    always @(posedge clk) begin
        valid <= 1'b0;
        if (reset) begin
            busy <= 1'b0;
        end else if (!busy) begin
            busy <= !rx; // старт: ждём полтора бита
            count <= BIT_CYCLES + HALF;
            step <= 4'd0;
        end else if (count != 4'd1)
            count <= count - 4'd1;
        else begin
            count <= BIT_CYCLES; // середина бита
            // TODO: сложить биты по разрядам, после восьми проверить стоповый
        end
    end
endmodule
`,
      solution: `// Урок: приёмник UART
module top (
    input wire clk,
    input wire reset,
    input wire rx,
    output reg [7:0] data,
    output reg valid
);
    // тактов на один бит
    parameter BIT_CYCLES = 4;
    // половина бита
    parameter HALF = 2;

    reg busy;
    // тактов до середины бита
    reg [3:0] count;
    // сколько бит уже взяли
    reg [3:0] step;

    always @(posedge clk) begin
        valid <= 1'b0;
        if (reset) begin
            busy <= 1'b0;
        end else if (!busy) begin
            // старт: ждём полтора бита
            busy <= !rx;
            count <= BIT_CYCLES + HALF;
            step <= 4'd0;
        end else if (count != 4'd1)
            count <= count - 4'd1;
        else begin
            // середина бита
            count <= BIT_CYCLES;
            if (step < 8) begin
                data[step] <= rx;
                step <= step + 4'd1;
            end else begin
                busy <= 1'b0;
                // стоповый бит — единица
                valid <= rx;
            end
        end
    end
endmodule
`,
      output: '{valid, data}',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 136,
        inputs: { rx: '1' },
        stimuli: [],
        // Three frames, the least significant bit first: 10110101, then 00110010 twice. The
        // sender is one percent slower than four clocks per bit, as two devices with different
        // clocks are, and the frames start at different moments inside a clock period. Only
        // samples in the middle of the bits survive that. The third frame repeats the second
        // byte but has no stop bit: the line stays low, and valid must not rise for it.
        timedStimuli: [
          { timeNs: 34.9, inputs: { rx: '0' } },
          { timeNs: 75.3, inputs: { rx: '1' } },
          { timeNs: 115.7, inputs: { rx: '0' } },
          { timeNs: 156.1, inputs: { rx: '1' } },
          { timeNs: 196.5, inputs: { rx: '0' } },
          { timeNs: 236.9, inputs: { rx: '1' } },
          { timeNs: 277.3, inputs: { rx: '1' } },
          { timeNs: 317.7, inputs: { rx: '0' } },
          { timeNs: 358.1, inputs: { rx: '1' } },
          { timeNs: 398.5, inputs: { rx: '1' } },
          { timeNs: 505.1, inputs: { rx: '0' } },
          { timeNs: 585.9, inputs: { rx: '1' } },
          { timeNs: 626.3, inputs: { rx: '0' } },
          { timeNs: 707.1, inputs: { rx: '1' } },
          { timeNs: 787.9, inputs: { rx: '0' } },
          { timeNs: 868.7, inputs: { rx: '1' } },
          { timeNs: 925.1, inputs: { rx: '0' } },
          { timeNs: 1005.9, inputs: { rx: '1' } },
          { timeNs: 1046.3, inputs: { rx: '0' } },
          { timeNs: 1127.1, inputs: { rx: '1' } },
          { timeNs: 1207.9, inputs: { rx: '0' } },
        ],
      },
      cases: [
        at(41, { rx: '1' }, '110110101', t('Первый байт принят: valid = 1')),
        at(43, { rx: '1' }, '010110101', t('Импульс valid длился один такт')),
        at(45, { rx: '1' }, '010110101', t('Линия в покое: байт держится')),
        at(89, { rx: '1' }, '100110010', t('Второй байт принят: valid = 1')),
        at(93, { rx: '1' }, '000110010', t('После второго байта valid снова нуль')),
        at(95, { rx: '1' }, '000110010', t('Второй байт держится')),
        at(131, { rx: '0' }, '000110010', t('Стоповый бит потерян: valid не поднимается')),
        at(134, { rx: '0' }, '000110010', t('Битая посылка не меняет байт')),
      ],
      hints: [
        t('step считает принятые биты. Очередной бит ложится в разряд data[step].'),
        t(
          'Пока step меньше 8, клади бит и увеличивай step. Когда step равен 8, настала очередь стопового: подними valid, если rx = 1, и вернись в ожидание.',
        ),
        t(
          "if (step < 8) begin data[step] <= rx; step <= step + 4'd1; end else begin busy <= 1'b0; valid <= rx; end",
        ),
      ],
    },
  },
  {
    id: 'spi-slave',
    chapter: 'io',
    title: t('SPI: байты по чужому такту'),
    minutes: 12,
    theory: [
      {
        title: t('Чужой такт'),
        md: t(
          'UART обходится без тактового провода: обе стороны считают время сами. **SPI** идёт другим путём: хозяин подаёт тактовый сигнал `sclk`, и подчинённый сдвигает биты по его фронтам. Так проще и быстрее — не нужно договариваться о скорости.\n\nВ обмене всегда две линии данных: `mosi` (от хозяина к подчинённому) и `miso` (обратно). И ещё `cs_n`: когда он равен 0, хозяин выбрал именно эту микросхему.\n\nЦифры под тактом — бит `data`, который хозяин читает на этом фронте: от старшего к младшему.',
        ),
        code: t(
          'cs_n ‾‾________________________________/‾‾\nsclk ___/‾\\_/‾\\_/‾\\_/‾\\_/‾\\_/‾\\_/‾\\_/‾\\_\n        7   6   5   4   3   2   1   0',
        ),
      },
      {
        title: t('Выдаём по одному биту'),
        md: t(
          'Пока `cs_n = 1`, подчинённый держит в регистре байт `data`. Когда хозяин опустил `cs_n`, старший бит уже ждёт на `miso`: его увидит первый фронт.\n\nНа каждом **спаде** `sclk`, между фронтами, подчинённый подготавливает следующий бит: сдвигает регистр и выставляет `miso`. Хозяин читает `miso` на фронтах, и там всегда спокойно и готово.\n\nВход `mosi` можно сдвигать в тот же регистр: за восемь тактов оба байта обменяются.',
        ),
        code: t(
          'always @(posedge cs_n or negedge sclk)\n    if (cs_n) begin\n        // cs_n = 1: старший бит готов\n        shift <= data;\n        miso <= data[7];\n    end else begin\n        // спад sclk: следующий бит\n        shift <= {shift[6:0], mosi};\n        miso <= shift[6];\n    end',
        ),
      },
    ],
    quiz: {
      question: t(
        'Хозяин SPI читает miso на фронтах sclk. Когда подчинённому удобнее менять miso?',
      ),
      options: [
        t('На спадах sclk: между чтениями значение успокоится'),
        t('На фронтах sclk: одновременно с чтением'),
        t('В любой момент: хозяин всё равно прочитает'),
      ],
      answer: 0,
      explain: t(
        'Если значение меняется в тот же момент, когда его читают, можно зацепить старое или новое. На спаде между фронтами у сигнала есть полпериода, чтобы устояться.',
      ),
      feedback: {
        1: t(
          'Если менять значение в момент чтения, непонятно, старое оно или новое. Есть ли у такта другая точка?',
        ),
        2: t(
          'Хозяин читает в строго определённые моменты. Что он увидит, если значение меняется прямо в этот момент?',
        ),
      },
    },
    practice: {
      text: t(
        'Сделай подчинённого SPI. Когда cs_n = 1, miso показывает старший бит data. Когда cs_n = 0, на каждом спаде sclk на miso появляется следующий бит data, от старшего к младшему.',
      ),
      starter: `// Урок: подчинённый SPI
module top (
    input wire sclk,
    input wire cs_n,
    input wire mosi,
    input wire [7:0] data,
    output reg miso
);
    reg [7:0] shift;

    always @(posedge cs_n or
             negedge sclk) begin
        if (cs_n) begin
            shift <= data;
            miso <= 1'b0; // TODO: старший бит data
        end else begin
            shift <= {shift[6:0], mosi};
            // TODO: выдать следующий бит на miso
        end
    end
endmodule
`,
      solution: `// Урок: подчинённый SPI
module top (
    input wire sclk,
    input wire cs_n,
    input wire mosi,
    input wire [7:0] data,
    output reg miso
);
    reg [7:0] shift;

    always @(posedge cs_n or
             negedge sclk) begin
        if (cs_n) begin
            shift <= data;
            miso <= data[7];
        end else begin
            shift <= {shift[6:0], mosi};
            miso <= shift[6];
        end
    end
endmodule
`,
      output: 'miso',
      // The host clocks eight times. miso is read before the first rising edge and right
      // after every rising one: the bit must hold until the falling edge brings the next.
      config: {
        clock: null,
        reset: null,
        periodNs: 10,
        cycles: 40,
        inputs: { sclk: '0', cs_n: '1', mosi: '0', data: '181' },
        stimuli: [],
        timedStimuli: [
          { timeNs: 10, inputs: { cs_n: '0' } },
          { timeNs: 30, inputs: { mosi: '1' } },
          { timeNs: 50, inputs: { sclk: '1' } },
          { timeNs: 70, inputs: { sclk: '0' } },
          { timeNs: 90, inputs: { sclk: '1' } },
          { timeNs: 110, inputs: { sclk: '0' } },
          { timeNs: 130, inputs: { sclk: '1', mosi: '0' } },
          { timeNs: 150, inputs: { sclk: '0' } },
          { timeNs: 170, inputs: { sclk: '1' } },
          { timeNs: 190, inputs: { sclk: '0' } },
          { timeNs: 210, inputs: { sclk: '1', mosi: '1' } },
          { timeNs: 230, inputs: { sclk: '0' } },
          { timeNs: 250, inputs: { sclk: '1' } },
          { timeNs: 270, inputs: { sclk: '0' } },
          { timeNs: 290, inputs: { sclk: '1', mosi: '0' } },
          { timeNs: 310, inputs: { sclk: '0' } },
          { timeNs: 330, inputs: { sclk: '1' } },
          { timeNs: 350, inputs: { sclk: '0' } },
          { timeNs: 370, inputs: { cs_n: '1' } },
        ],
      },
      cases: [
        when(45, { sclk: '0', cs_n: '0', mosi: '1' }, '1', t('До первого фронта: старший бит')),
        when(
          55,
          { sclk: '1', cs_n: '0', mosi: '1' },
          '1',
          t('После 1-го фронта: старший бит ещё держится'),
        ),
        when(95, { sclk: '1', cs_n: '0', mosi: '1' }, '0', t('После 1-го спада: бит 6')),
        when(135, { sclk: '1', cs_n: '0', mosi: '1' }, '1', t('Бит 5')),
        when(175, { sclk: '1', cs_n: '0', mosi: '0' }, '1', t('Бит 4')),
        when(215, { sclk: '1', cs_n: '0', mosi: '0' }, '0', t('Бит 3')),
        when(255, { sclk: '1', cs_n: '0', mosi: '1' }, '1', t('Бит 2')),
        when(295, { sclk: '1', cs_n: '0', mosi: '1' }, '0', t('Бит 1')),
        when(335, { sclk: '1', cs_n: '0', mosi: '0' }, '1', t('Бит 0')),
      ],
      hints: [
        t('Пока cs_n = 1, на miso ждёт старший бит: data[7].'),
        t('На спаде sclk следующим идёт бит shift[6]: текущий уже отдан, остальные сдвигаются.'),
        t('miso <= data[7] в ветке cs_n и miso <= shift[6] в ветке спада.'),
      ],
    },
  },
  {
    id: 'seg-multiplex',
    chapter: 'io',
    title: t('Четыре цифры по очереди'),
    minutes: 12,
    theory: [
      {
        title: t('Четыре цифры, один набор сегментов'),
        md: t(
          'На индикаторе четыре цифры, и у каждой свои семь сегментов? Не совсем. Чтобы сэкономить выводы, все цифры подключают к **одному** набору сегментов, а по очереди включают каждую цифру своим анодом.\n\nСхема делает это быстро: показывает цифру 0 и включает её анод, через такт показывает цифру 1 и включает её анод, и так по кругу. Глаз не успевает заметить переключения, и все четыре цифры кажутся горящими одновременно.',
        ),
        code: t(
          'такт:   1    2    3    4    1    2 …\nанод:   0001 0010 0100 1000 0001 0010\nцифра:  0    1    2    3    0    …',
        ),
      },
      {
        title: t('Счётчик выбирает цифру'),
        md: t(
          'Нужен счётчик `slot`, который бежит 0, 1, 2, 3 и снова 0. Он выбирает, какую из четырёх цифр показать и какой анод включить.\n\nЦифра превращается в сегменты уже знакомым `case` по таблице 0…F. В нашем выходе `disp` старшие четыре бита — выбор анода (единица в разряде с номером slot), младшие семь — сегменты.',
        ),
        code: t(
          "case (slot)\n    2'd0: digit = digit0;\n    2'd1: digit = digit1;\n    2'd2: digit = digit2;\n    default: digit = digit3;\nendcase\n// единица сдвигается на номер разряда\nan = 4'b0001 << slot;",
        ),
      },
    ],
    quiz: {
      question: t(
        'В каждый такт включён один из четырёх анодов. Почему человек видит все четыре цифры горящими?',
      ),
      options: [
        t('Переключение идёт так быстро, что глаз не успевает его заметить'),
        t('Схема включает все аноды сразу после каждого такта'),
        t('У каждой цифры собственные семь сегментов'),
      ],
      answer: 0,
      explain: t(
        'Схема переключается миллионы раз в секунду. Глаз сохраняет картинку на долю секунды, и все четыре цифры сливаются в одну ровную.',
      ),
      feedback: {
        1: t('В каждый момент включён ровно один анод: иначе цифры смешались бы. Дело в скорости.'),
        2: t(
          'В этой схеме набор сегментов один на всех. Именно поэтому цифры и показывают по очереди.',
        ),
      },
    },
    practice: {
      text: t(
        'Сделай динамическую индикацию. Счётчик slot идёт 0, 1, 2, 3 по кругу. Выход disp: старшие 4 бита — анод с единицей в разряде slot, младшие 7 — сегменты цифры digit0, digit1, digit2 или digit3 в порядке gfedcba.',
      ),
      starter: `// Урок: четыре цифры по очереди
module top (
    input wire clk,
    input wire reset,
    input wire [3:0] digit0,
    input wire [3:0] digit1,
    input wire [3:0] digit2,
    input wire [3:0] digit3,
    output reg [10:0] disp
);
    reg [1:0] slot;
    reg [3:0] digit;
    reg [6:0] seg;

    always @(posedge clk) begin
        if (reset)
            slot <= 2'd0;
        else
            slot <= slot + 2'd1;
    end

    always @(*) begin
        digit = digit0; // TODO: выбрать цифру по slot
        seg = 7'h3F;    // TODO: таблица сегментов
        disp = {4'b0001, seg};
    end
endmodule
`,
      solution: `// Урок: четыре цифры по очереди
module top (
    input wire clk,
    input wire reset,
    input wire [3:0] digit0,
    input wire [3:0] digit1,
    input wire [3:0] digit2,
    input wire [3:0] digit3,
    output reg [10:0] disp
);
    reg [1:0] slot;
    reg [3:0] digit;
    reg [6:0] seg;

    always @(posedge clk) begin
        if (reset)
            slot <= 2'd0;
        else
            slot <= slot + 2'd1;
    end

    always @(*) begin
        case (slot)
            2'd0: digit = digit0;
            2'd1: digit = digit1;
            2'd2: digit = digit2;
            default: digit = digit3;
        endcase
${SEGMENTS}
        disp = {(4'b0001 << slot), seg};
    end
endmodule
`,
      output: 'disp',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 11,
        inputs: { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
        stimuli: [{ cycle: 6, inputs: { digit0: '0', digit2: '8' } }],
      },
      cases: [
        at(
          1,
          { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
          '00101111100',
          t('Второй разряд: цифра b'),
        ),
        at(
          2,
          { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
          '01000111001',
          t('Третий разряд: цифра C'),
        ),
        at(
          3,
          { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
          '10001110001',
          t('Четвёртый разряд: цифра F'),
        ),
        at(
          4,
          { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
          '00011101101',
          t('Снова первый: цифра 5'),
        ),
        at(
          5,
          { digit0: '5', digit1: '11', digit2: '12', digit3: '15' },
          '00101111100',
          t('Второй круг: второй разряд'),
        ),
        at(
          6,
          { digit0: '0', digit1: '11', digit2: '8', digit3: '15' },
          '01001111111',
          t('Цифры обновились: третий разряд показывает 8'),
        ),
        at(
          7,
          { digit0: '0', digit1: '11', digit2: '8', digit3: '15' },
          '10001110001',
          t('Четвёртый разряд снова'),
        ),
        at(
          8,
          { digit0: '0', digit1: '11', digit2: '8', digit3: '15' },
          '00010111111',
          t('Первый разряд: теперь 0'),
        ),
        at(
          9,
          { digit0: '0', digit1: '11', digit2: '8', digit3: '15' },
          '00101111100',
          t('Второй разряд: b в конце'),
        ),
      ],
      hints: [
        t(
          'Второй always — комбинационный. Сначала case (slot) выбирает digit, затем case (digit) даёт seg, и только потом собирается disp.',
        ),
        t("Анод: 4'b0001 << slot сдвигает единицу в разряд с номером slot."),
        t(
          "Таблица сегментов та же, что в уроке про индикатор: 0 = 7'h3F, 1 = 7'h06, 2 = 7'h5B, 3 = 7'h4F, 4 = 7'h66, 5 = 7'h6D, 6 = 7'h7D, 7 = 7'h07, 8 = 7'h7F, 9 = 7'h6F, A = 7'h77, b = 7'h7C, C = 7'h39, d = 7'h5E, E = 7'h79, F = 7'h71.",
        ),
      ],
    },
  },
  {
    id: 'press-long-short',
    chapter: 'io',
    title: t('Короткое и длинное нажатие'),
    minutes: 12,
    theory: [
      {
        title: t('Одна кнопка, два смысла'),
        md: t(
          'У плеера одна кнопка делает два дела: короткое нажатие — следующий трек, длинное — перемотка. Как отличить одно от другого? Измерить, **сколько тактов** кнопка была нажата.\n\nКороткое нажатие узнают в момент отпускания: если кнопка не удержалась до порога, это «коротко». Длинное — в момент, когда счётчик дошёл до порога: событие приходит, пока кнопка ещё нажата.',
        ),
        code: t(
          'btn:   ___|‾‾‾|______|‾‾‾‾‾‾‾‾|___\n         короткое     длинное\npulse: ________|‾|_________|‾|______',
        ),
      },
      {
        title: t('Флажок, чтобы не посчитать дважды'),
        md: t(
          'Длинное нажатие не должно закончиться ещё и коротким. Поэтому заводят флажок `fired`: он поднимается, когда длинное событие уже отправлено.\n\nПри отпускании смотрят на флажок: поднят — значит, событие уже было, и больше ничего делать не надо.',
        ),
        code: t(
          "if (btn) begin\n    if (held != 3'd5)\n        held <= held + 3'd1;\n    else if (!fired) begin\n        // длинное: 6 тактов\n        pulse[1] <= 1'b1;\n        fired <= 1'b1;\n    end\nend else begin\n    if (!fired && held != 3'd0)\n        // короткое: отпустили раньше\n        pulse[0] <= 1'b1;\n    held <= 3'd0;\n    fired <= 1'b0;\nend",
        ),
      },
    ],
    quiz: {
      question: t('Кнопку держали восемь тактов и отпустили. Какое событие выдаст схема?'),
      options: [
        t('Только длинное: короткое не приходит, если длинное уже было'),
        t('Длинное на шестом такте и короткое при отпускании'),
        t('Только короткое: кнопка отпустилась, значит, нажатие кончилось'),
      ],
      answer: 0,
      explain: t(
        'На шестом такте вместе с длинным событием поднимается флажок fired. При отпускании флажок говорит, что короткое уже не нужно.',
      ),
      feedback: {
        1: t(
          'Второе событие получилось бы, если бы схема не помнила о первом. Зачем здесь флажок fired?',
        ),
        2: t('Отпускание после шести тактов — это конец длинного нажатия, а не короткое.'),
      },
    },
    practice: {
      text: t(
        'Сделай распознаватель нажатий. Если btn держится 6 тактов, на один такт появляется pulse = 10. Если btn отпустили раньше, на один такт появляется pulse = 01. После длинного короткое не приходит.',
      ),
      starter: `// Урок: короткое и длинное нажатие
module top (
    input wire clk,
    input wire reset,
    input wire btn,
    output reg [1:0] pulse
);
    reg [2:0] held;
    reg fired;

    always @(posedge clk) begin
        if (reset) begin
            held <= 3'd0;
            fired <= 1'b0;
            pulse <= 2'b00;
        end else begin
            pulse <= 2'b00;
            // TODO: считать такты нажатия и выдавать события
        end
    end
endmodule
`,
      solution: `// Урок: короткое и длинное нажатие
module top (
    input wire clk,
    input wire reset,
    input wire btn,
    output reg [1:0] pulse
);
    reg [2:0] held;
    reg fired;

    always @(posedge clk) begin
        pulse <= 2'b00;
        if (reset) begin
            held <= 3'd0;
            fired <= 1'b0;
        end else if (btn) begin
            if (held != 3'd5)
                held <= held + 3'd1;
            else if (!fired) begin
                pulse[1] <= 1'b1;
                fired <= 1'b1;
            end
        end else begin
            if (!fired && held != 3'd0)
                pulse[0] <= 1'b1;
            held <= 3'd0;
            fired <= 1'b0;
        end
    end
endmodule
`,
      output: 'pulse',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 24,
        inputs: { btn: '0' },
        stimuli: [
          { cycle: 2, inputs: { btn: '1' } },
          { cycle: 10, inputs: { btn: '0' } },
          { cycle: 13, inputs: { btn: '1' } },
          { cycle: 15, inputs: { btn: '0' } },
          { cycle: 18, inputs: { btn: '1' } },
          { cycle: 19, inputs: { btn: '0' } },
        ],
      },
      cases: [
        at(4, { btn: '1' }, '00', t('Кнопка держится: событий ещё нет')),
        at(6, { btn: '1' }, '00', t('Пятый такт: порог не достигнут')),
        at(7, { btn: '1' }, '10', t('Шесть тактов: длинное нажатие')),
        at(8, { btn: '1' }, '00', t('Событие было только одно')),
        at(9, { btn: '1' }, '00', t('Кнопка всё ещё держится')),
        at(10, { btn: '0' }, '00', t('Отпустили после длинного: короткого не будет')),
        at(12, { btn: '0' }, '00', t('Тишина')),
        at(15, { btn: '0' }, '01', t('Отпустили быстро: короткое нажатие')),
        at(16, { btn: '0' }, '00', t('Событие одно')),
        at(19, { btn: '0' }, '01', t('Совсем короткое: тоже короткое')),
        at(20, { btn: '0' }, '00', t('Тишина после события')),
        at(22, { btn: '0' }, '00', t('В конце')),
      ],
      hints: [
        t(
          'held считает, сколько тактов кнопка нажата. Когда held достигает 5, настаёт шестой такт: пора с длинным событием.',
        ),
        t(
          'Флажок fired запоминает, что длинное событие уже было, и не даёт появиться короткому при отпускании.',
        ),
        t(
          "if (btn) begin if (held != 3'd5) held <= held + 3'd1; else if (!fired) begin pulse[1] <= 1'b1; fired <= 1'b1; end end else begin if (!fired && held != 3'd0) pulse[0] <= 1'b1; held <= 3'd0; fired <= 1'b0; end",
        ),
      ],
    },
  },
];
