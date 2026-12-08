// Author: ZCode, December 2026. Three more projects for the chapter «Т. Небольшие проекты»:
// a game with a counter, a game with memory and a crossing light driven by a state machine.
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

export const specs: VerilogLessonSpec[] = [
  {
    id: 'dice',
    chapter: 'projects',
    title: t('Электронный кубик'),
    minutes: 10,
    theory: [
      {
        title: t('Что делает кубик кубиком'),
        md: t(
          'Кубик показывает число от 1 до 6, и каждый раз новое. В схеме это делает счётчик, который бежит по кругу 1, 2, 3, 4, 5, 6 и снова 1. Пока кнопка `roll` нажата, счётчик несётся, и глаз не успевает его прочитать.\n\nКогда кнопку отпускают, счётчик останавливается на текущем числе: это и есть бросок. На настоящей плате за время нажатия счётчик пройдёт миллионы чисел, и результат непредсказуем.',
        ),
        code: t(
          'face: 1 → 2 → 3 → 4 → 5 → 6 → 1 → …\nroll = 1: считать\nroll = 0: остановиться и показать',
        ),
      },
      {
        title: t('Шесть, а не восемь'),
        md: t(
          'Три бита дают восемь состояний, а граней у кубика шесть. Значит, после 6 счётчик должен вернуться к 1, а не считать дальше до 7. Это условие ставят первым:\n\n`if (face == 6) face <= 1; else face <= face + 1;`\n\nЕсли хочется настоящей случайности, счётчик заменяют регистром LFSR из главы «Устойчивые схемы».',
        ),
        code: t(
          "always @(posedge clk)\n    if (reset)\n        face <= 3'd1;\n    else if (roll)\n        face <= (face == 3'd6) ?\n                3'd1 : face + 3'd1;",
        ),
      },
    ],
    quiz: {
      question: t(
        'Кубик считает 1…6 по кругу. Сейчас face = 2, и roll держится нажатой 14 тактов. Какое число выпадет?',
      ),
      options: [t('4'), t('16'), t('2')],
      answer: 0,
      explain: t(
        'За пять шагов счётчик дойдёт от 2 до 1, ещё за шесть — снова до 1, и за оставшиеся три шага — до 4.',
      ),
      feedback: {
        1: t('Счётчик не считает подряд: дойдя до 6, он начинается заново с 1.'),
        2: t('Кнопку держали 14 тактов, и счётчик всё это время шёл вперёд.'),
      },
    },
    practice: {
      text: t(
        'Сделай электронный кубик. Пока roll = 1, face считает по кругу 1, 2, 3, 4, 5, 6 и снова 1. Когда roll = 0, face останавливается и показывает результат.',
      ),
      starter: `// Урок: электронный кубик
module top (
    input wire clk,
    input wire reset,
    input wire roll,
    output reg [2:0] face
);
    always @(posedge clk) begin
        if (reset)
            face <= 3'd1;
        else if (roll)
            face <= face + 3'd1; // TODO: после 6 возвращаться к 1
    end
endmodule
`,
      solution: `// Урок: электронный кубик
module top (
    input wire clk,
    input wire reset,
    input wire roll,
    output reg [2:0] face
);
    always @(posedge clk) begin
        if (reset)
            face <= 3'd1;
        else if (roll)
            face <= (face == 3'd6) ?
                3'd1 : face + 3'd1;
    end
endmodule
`,
      output: 'face',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 24,
        inputs: { roll: '0' },
        stimuli: [
          { cycle: 2, inputs: { roll: '1' } },
          { cycle: 10, inputs: { roll: '0' } },
          { cycle: 14, inputs: { roll: '1' } },
          { cycle: 19, inputs: { roll: '0' } },
        ],
      },
      cases: [
        at(2, { roll: '1' }, '010', t('Первый бросок: 2')),
        at(3, { roll: '1' }, '011', t('Первый бросок: 3')),
        at(4, { roll: '1' }, '100', t('Первый бросок: 4')),
        at(5, { roll: '1' }, '101', t('Первый бросок: 5')),
        at(6, { roll: '1' }, '110', t('Первый бросок: 6')),
        at(7, { roll: '1' }, '001', t('Снова 1: круг замкнулся')),
        at(8, { roll: '1' }, '010', t('Второй круг: 2')),
        at(9, { roll: '1' }, '011', t('Второй круг: 3')),
        at(11, { roll: '0' }, '011', t('Кнопку отпустили: держит 3')),
        at(12, { roll: '0' }, '011', t('Держит 3')),
        at(14, { roll: '1' }, '100', t('Второй бросок: 4')),
        at(15, { roll: '1' }, '101', t('Второй бросок: 5')),
        at(16, { roll: '1' }, '110', t('Второй бросок: 6')),
        at(17, { roll: '1' }, '001', t('Второй бросок: 1')),
        at(18, { roll: '1' }, '010', t('Второй бросок: 2')),
        at(20, { roll: '0' }, '010', t('Остановился на 2')),
        at(22, { roll: '0' }, '010', t('Держит 2')),
      ],
      hints: [
        t('Проверь, не равен ли face шести, прежде чем прибавлять единицу.'),
        t('Условный оператор пригодится: face <= (face == 6) ? 1 : face + 1;'),
        t("face <= (face == 3'd6) ? 3'd1 : face + 3'd1;"),
      ],
    },
  },
  {
    id: 'reaction-duel',
    chapter: 'projects',
    title: t('Кто быстрее: дуэль на кнопках'),
    minutes: 12,
    theory: [
      {
        title: t('Первый нажавший побеждает'),
        md: t(
          'Два игрока ждут сигнала и жмут кнопки. Победил тот, кто нажал первым. Схема должна заметить первое нажатие и **запомнить** победителя: после этого вторая кнопка уже ничего не меняет.\n\nЭто делает регистр `winner`: пока он нулевой, схема смотрит на кнопки. Как только в него записалось число, слушать кнопки незачем.',
        ),
        code: t(
          'a:      ______|‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾\nb:      ____________|‾‾‾‾‾‾‾‾‾‾\nwinner: 0 0 0 0 A A A A A A A A\n        A — игрок A нажал раньше',
        ),
      },
      {
        title: t('Ничья и новый раунд'),
        md: t(
          'Если обе кнопки нажаты в один такт, победителя нет: регистр остаётся нулевым, и раунд продолжается. Чтобы начать новый раунд, судья нажимает `clear`, и регистр обнуляется.\n\nНа настоящей плате кнопки дребезгят, поэтому перед этой схемой стоит подавитель дребезга, а перед ним — синхронизатор.',
        ),
        code: t(
          "if (winner == 2'd0) begin\n    if (a && !b) winner <= 2'd1;\n    else if (b && !a) winner <= 2'd2;\nend",
        ),
      },
    ],
    quiz: {
      question: t(
        'Игрок A нажал кнопку, и winner стал 1. Что произойдёт, если теперь нажмёт игрок B?',
      ),
      options: [
        t('Ничего: winner остаётся 1, пока судья не нажмёт clear'),
        t('winner станет 2: нажатие B более позднее, оно и запишется'),
        t('winner станет 3: учитываются оба нажатия'),
      ],
      answer: 0,
      explain: t(
        'Схема слушает кнопки, только пока winner нулевой. После первого нажатия результат закрыт до нового раунда.',
      ),
      feedback: {
        1: t(
          'Схема смотрит на кнопки только пока winner равен нулю. Что делает запись победителя с этим условием?',
        ),
        2: t(
          'Для двух игроков достаточно двух значений. Может ли запись в регистр складываться с прежней?',
        ),
      },
    },
    practice: {
      text: t(
        'Сделай судью дуэли. winner = 0, пока никто не нажал. Если нажата только кнопка a, winner = 1; если только b, winner = 2. После первого нажатия результат зафиксирован, пока clear не обнулит его.',
      ),
      starter: `// Урок: дуэль на кнопках
module top (
    input wire clk,
    input wire reset,
    input wire a,
    input wire b,
    input wire clear,
    output reg [1:0] winner
);
    always @(posedge clk) begin
        if (reset || clear)
            winner <= 2'd0;
        else if (winner == 2'd0) begin
            if (a)
                winner <= 2'd1; // TODO: учесть кнопку b и одновременное нажатие
        end
    end
endmodule
`,
      solution: `// Урок: дуэль на кнопках
module top (
    input wire clk,
    input wire reset,
    input wire a,
    input wire b,
    input wire clear,
    output reg [1:0] winner
);
    always @(posedge clk) begin
        if (reset || clear)
            winner <= 2'd0;
        else if (winner == 2'd0) begin
            if (a && !b)
                winner <= 2'd1;
            else if (b && !a)
                winner <= 2'd2;
        end
    end
endmodule
`,
      output: 'winner',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 22,
        inputs: { a: '0', b: '0', clear: '0' },
        stimuli: [
          { cycle: 2, inputs: { a: '1' } },
          { cycle: 3, inputs: { a: '0' } },
          { cycle: 5, inputs: { clear: '1' } },
          { cycle: 6, inputs: { clear: '0' } },
          { cycle: 8, inputs: { b: '1' } },
          { cycle: 9, inputs: { b: '0' } },
          { cycle: 11, inputs: { clear: '1' } },
          { cycle: 12, inputs: { clear: '0' } },
          { cycle: 14, inputs: { a: '1', b: '1' } },
          { cycle: 15, inputs: { a: '0', b: '0' } },
          { cycle: 16, inputs: { b: '1' } },
          { cycle: 17, inputs: { b: '0' } },
        ],
      },
      cases: [
        at(2, { a: '1', b: '0', clear: '0' }, '01', t('Нажал игрок A')),
        at(4, { a: '0', b: '0', clear: '0' }, '01', t('A отпустил кнопку: победа запомнена')),
        at(5, { a: '0', b: '0', clear: '1' }, '00', t('Судья нажал clear')),
        at(7, { a: '0', b: '0', clear: '0' }, '00', t('Новый раунд')),
        at(8, { a: '0', b: '1', clear: '0' }, '10', t('Нажал игрок B')),
        at(10, { a: '0', b: '0', clear: '0' }, '10', t('Победа B запомнена')),
        at(11, { a: '0', b: '0', clear: '1' }, '00', t('Clear снова')),
        at(13, { a: '0', b: '0', clear: '0' }, '00', t('Раунд третий')),
        at(14, { a: '1', b: '1', clear: '0' }, '00', t('Оба сразу: победителя нет')),
        at(15, { a: '0', b: '0', clear: '0' }, '00', t('Оба отпустили')),
        at(16, { a: '0', b: '1', clear: '0' }, '10', t('Теперь нажал B')),
        at(17, { a: '0', b: '0', clear: '0' }, '10', t('Победа B держится')),
      ],
      hints: [
        t('Внутри условия winner == 0 проверь обе кнопки: a нажата, а b нет — победа A.'),
        t(
          'Кнопка b должна дать 2, но только если a не нажата: иначе одновременное нажатие даст победу A.',
        ),
        t("if (a && !b) winner <= 2'd1; else if (b && !a) winner <= 2'd2;"),
      ],
    },
  },
  {
    id: 'pedestrian-light',
    chapter: 'projects',
    title: t('Светофор с кнопкой пешехода'),
    minutes: 15,
    theory: [
      {
        title: t('Три состояния и таймер'),
        md: t(
          'Светофор для машин горит зелёным, пока пешеход не нажмёт кнопку. Тогда он переключается на жёлтый, держит его заданное время, потом красный, тоже заданное время, и возвращается к зелёному.\n\nЭто конечный автомат: три состояния и таймер, который отсчитывает, сколько тактов прошло в текущем. В коде таймер называется `tmr`: он прибавляет единицу каждый такт и обнуляется при переходе. В зелёном состоянии таймер не нужен: светофор просто ждёт кнопку.',
        ),
        code: t(
          'зелёный ─кнопка─► жёлтый\nжёлтый ─3 такта─► красный\nкрасный ─5 тактов─► зелёный\n\nled_n: 011 → 101 → 110',
        ),
      },
      {
        title: t('Выход по состоянию'),
        md: t(
          'Светодиоды на плате горят нулём, поэтому в шине `led_n = {красный, жёлтый, зелёный}` горит тот разряд, где стоит 0: зелёный — `011`, жёлтый — `101`, красный — `110`.\n\nВыход зависит только от состояния, поэтому его пишут в отдельном комбинационном блоке. А на настоящей плате такты в таймере заменяют тиками делителя: жёлтый держится секунды, а не три такта.',
        ),
        code: t(
          "case (state)\n    GREEN:\n        if (button) begin\n            state <= YELLOW;\n            tmr <= 3'd0;\n        end\n    YELLOW:\n        if (tmr == 3'd2) begin\n            state <= RED;\n            tmr <= 3'd0;\n        end\n    // RED — так же, с числом 4\nendcase",
        ),
      },
    ],
    quiz: {
      question: t(
        'Светофор в красном состоянии, и timer дошёл до 4. Что будет на следующем такте?',
      ),
      options: [
        t('Зелёный: красный держится 5 тактов, и время вышло'),
        t('Красный: таймер обнулился и считает заново'),
        t('Жёлтый: после красного всегда идёт жёлтый'),
      ],
      answer: 0,
      explain: t(
        'В красном состоянии светофор держится, пока tmr не дойдёт до 4: это пять тактов, от 0 до 4. Потом он возвращается к зелёному.',
      ),
      feedback: {
        1: t(
          'Таймер здесь не циклический: он измеряет время состояния. Что делает автомат, когда время вышло?',
        ),
        2: t('Порядок цветов у светофора строгий. Какой цвет разрешает машинам ехать?'),
      },
    },
    practice: {
      text: t(
        'Допиши светофор с кнопкой. Пока button = 0, горит зелёный. Кнопка переводит светофор в жёлтый на 3 такта, затем в красный на 5 тактов, затем снова в зелёный. Выход led_n = {красный, жёлтый, зелёный}, горит разряд с нулём.',
      ),
      starter: `// Урок: светофор с кнопкой
module top (
    input wire clk,
    input wire reset,
    input wire button,
    output reg [2:0] led_n
);
    localparam GREEN = 2'd0;
    localparam YELLOW = 2'd1;
    localparam RED = 2'd2;

    reg [1:0] state;
    reg [2:0] tmr;

    always @(posedge clk) begin
        if (reset) begin
            state <= GREEN;
            tmr <= 3'd0;
        end else begin
            // TODO: таймер прибавляет единицу каждый такт
            case (state)
                GREEN:
                    if (button) begin
                        state <= YELLOW;
                        tmr <= 3'd0;
                    end
                YELLOW:
                    // TODO: три такта — и в красный
                    state <= GREEN;
                RED:
                    // TODO: пять тактов — и в зелёный
                    state <= GREEN;
                default:
                    state <= GREEN;
            endcase
        end
    end

    always @(*)
        case (state)
            GREEN: led_n = 3'b011;
            YELLOW: led_n = 3'b101;
            default: led_n = 3'b110;
        endcase
endmodule
`,
      solution: `// Урок: светофор с кнопкой
module top (
    input wire clk,
    input wire reset,
    input wire button,
    output reg [2:0] led_n
);
    localparam GREEN = 2'd0;
    localparam YELLOW = 2'd1;
    localparam RED = 2'd2;

    reg [1:0] state;
    reg [2:0] tmr;

    always @(posedge clk) begin
        if (reset) begin
            state <= GREEN;
            tmr <= 3'd0;
        end else begin
            tmr <= tmr + 3'd1;
            case (state)
                GREEN:
                    if (button) begin
                        state <= YELLOW;
                        tmr <= 3'd0;
                    end
                YELLOW:
                    if (tmr == 3'd2) begin
                        state <= RED;
                        tmr <= 3'd0;
                    end
                RED:
                    if (tmr == 3'd4) begin
                        state <= GREEN;
                        tmr <= 3'd0;
                    end
                default:
                    state <= GREEN;
            endcase
        end
    end

    always @(*)
        case (state)
            GREEN: led_n = 3'b011;
            YELLOW: led_n = 3'b101;
            default: led_n = 3'b110;
        endcase
endmodule
`,
      output: 'led_n',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 18,
        inputs: { button: '0' },
        stimuli: [
          { cycle: 3, inputs: { button: '1' } },
          { cycle: 4, inputs: { button: '0' } },
        ],
      },
      cases: [
        at(2, { button: '0' }, '011', t('Зелёный: кнопки нет')),
        at(3, { button: '1' }, '101', t('Кнопка нажата: сразу жёлтый')),
        at(4, { button: '0' }, '101', t('Жёлтый горит')),
        at(5, { button: '0' }, '101', t('Жёлтый держится')),
        at(6, { button: '0' }, '110', t('Три такта жёлтого прошли: красный')),
        at(7, { button: '0' }, '110', t('Красный')),
        at(8, { button: '0' }, '110', t('Красный держится')),
        at(9, { button: '0' }, '110', t('Красный держится дальше')),
        at(10, { button: '0' }, '110', t('Последний такт красного')),
        at(13, { button: '0' }, '011', t('Снова зелёный')),
        at(15, { button: '0' }, '011', t('Зелёный ждёт следующую кнопку')),
      ],
      hints: [
        t(
          'В жёлтом состоянии таймер считает такты. Когда tmr станет равен 2, пройдёт третий такт: пора переключаться.',
        ),
        t('При переключении не забудь обнулить timer, иначе в новом состоянии счёт продолжится.'),
        t("if (tmr == 3'd2) begin state <= RED; tmr <= 3'd0; end В красном то же с числом 4."),
      ],
    },
  },
];
