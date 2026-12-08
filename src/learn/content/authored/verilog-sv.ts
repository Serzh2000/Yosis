// The SystemVerilog twins of the authored lessons of the Verilog book (chapters Ж–Т), by the id
// of the lesson, and the lessons that exist only in SystemVerilog (chapter У). Each author writes
// in their own file: nothing here edits a lesson written by someone else.
import type { VerilogLessonSpec, VerilogTwin } from './types';
import { t } from '../../../lib/i18n';

export const svTwins: Record<string, VerilogTwin> = {
  'fsm-toggle': {
    theory: [
      undefined,
      {
        md: t(
          'Состояние хранится в переменной `state`. Его меняет блок `always_ff @(posedge clk)`: на каждом фронте он вычисляет, каким станет состояние. Тип состояний задаёт `typedef enum` — перечисление с именами `ON` и `OFF`; в коде остаются имена, а не загадочные нули и единицы.\n\n**Сброс** нужен, чтобы автомат знал, с чего начинать, когда плата только включилась. Он стоит первым в цепочке `if`: если `reset` равен 1, то остальное неважно, автомат уходит в начальное состояние `OFF`.\n\nВыход здесь берётся прямо из состояния: `led` равен 1, когда `state` равен `ON`. Выход, который зависит только от состояния, называют выходом автомата Мура.',
        ),
        code: 'typedef enum logic {\n    OFF, ON\n} state_t;\n\nalways_ff @(posedge clk) begin\n    if (reset)\n        state <= OFF;\n    else if (btn)\n        state <= (state == OFF) ?\n                 ON : OFF;\nend\n\nassign led = (state == ON);',
      },
    ],
    practice: {
      starter: `// Урок: кнопка-переключатель
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic {
        OFF, ON
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= OFF;
        // TODO: при btn менять состояние на противоположное
    end

    assign led = (state == ON);
endmodule
`,
      solution: `// Урок: кнопка-переключатель
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic {
        OFF, ON
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= OFF;
        else if (btn)
            state <= (state == OFF) ?
                    ON : OFF;
    end

    assign led = (state == ON);
endmodule
`,
    },
  },
  'fsm-detect-101': {
    theory: [
      undefined,
      undefined,
      {
        md: t(
          'Состояния названы в `typedef enum`, а переходы пишем через `case (state)`: для каждого состояния своя ветка с условием по `x`. Выход берём из состояния, как в прошлом уроке.\n\nОдин такт, пока автомат стоит в `FOUND`, и есть тот самый единственный такт, в который `y = 1`.',
        ),
        code: 'always_ff @(posedge clk) begin\n    if (reset)\n        state <= IDLE;\n    else case (state)\n        IDLE:  state <= x ? GOT1  : IDLE;\n        GOT1:  state <= x ? GOT1  : GOT10;\n        GOT10: state <= x ? FOUND : IDLE;\n        FOUND: state <= x ? GOT1  : GOT10;\n        default: state <= IDLE;\n    endcase\nend\n\nassign y = (state == FOUND);',
      },
    ],
    practice: {
      starter: `// Урок: детектор 101
module top (
    input logic clk,
    input logic reset,
    input logic x,
    output logic y
);
    typedef enum logic [1:0] {
        IDLE, GOT1, GOT10, FOUND
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE:  state <= x ? GOT1 : IDLE;
            GOT1:  state <= x ? GOT1 : GOT10;
            GOT10: state <= IDLE; // TODO: по x = 1 найдено
            FOUND: state <= IDLE; // TODO: куда идти после находки
            default: state <= IDLE;
        endcase
    end

    assign y = 1'b0; // TODO: выход из состояния
endmodule
`,
      solution: `// Урок: детектор 101
module top (
    input logic clk,
    input logic reset,
    input logic x,
    output logic y
);
    typedef enum logic [1:0] {
        IDLE, GOT1, GOT10, FOUND
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE:
                state <=
                    x ? GOT1 : IDLE;
            GOT1:
                state <=
                    x ? GOT1 : GOT10;
            GOT10:
                state <=
                    x ? FOUND : IDLE;
            FOUND:
                state <=
                    x ? GOT1 : GOT10;
            default: state <= IDLE;
        endcase
    end

    assign y = (state == FOUND);
endmodule
`,
    },
  },
  'fsm-detect-1011': {
    practice: {
      starter: `// Урок: детектор 1011
module top (
    input logic clk,
    input logic reset,
    input logic x,
    output logic y
);
    typedef enum logic [2:0] {
        IDLE, GOT1, GOT10, GOT101,
        FOUND
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE:   state <= x ? GOT1 : IDLE;
            GOT1:   state <= x ? GOT1 : GOT10;
            GOT10:  state <= x ? GOT101 : IDLE;
            GOT101: state <= IDLE; // TODO: x = 1 даёт находку, x = 0 не в начало
            FOUND:  state <= IDLE; // TODO: какой хвост остался после находки
            default: state <= IDLE;
        endcase
    end

    assign y = 1'b0; // TODO
endmodule
`,
      solution: `// Урок: детектор 1011
module top (
    input logic clk,
    input logic reset,
    input logic x,
    output logic y
);
    typedef enum logic [2:0] {
        IDLE, GOT1, GOT10, GOT101,
        FOUND
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE:
                state <=
                    x ? GOT1 : IDLE;
            GOT1:
                state <=
                    x ? GOT1 : GOT10;
            GOT10:
                state <=
                    x ? GOT101 : IDLE;
            GOT101:
                state <=
                    x ? FOUND : GOT10;
            FOUND:
                state <=
                    x ? GOT1 : GOT10;
            default:
                state <= IDLE;
        endcase
    end

    assign y = (state == FOUND);
endmodule
`,
    },
  },
  'fsm-moore-mealy': {
    practice: {
      starter: `// Урок: выход в стиле Мили
module top (
    input logic clk,
    input logic reset,
    input logic x,
    input logic take,
    output logic y
);
    typedef enum logic [1:0] {
        IDLE, GOT1, GOT10
    } state_t;
    state_t state;

    // Состояние меняется
    // только когда take = 1
    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else if (take) begin
            case (state)
                IDLE:
                    state <=
                        x ? GOT1 : IDLE;
                GOT1:
                    state <=
                        x ? GOT1 : GOT10;
                GOT10:
                    state <=
                        x ? GOT1 : IDLE;
                default:
                    state <= IDLE;
            endcase
        end
    end

    assign y = 1'b0; // TODO: Мили: состояние и вход вместе
endmodule
`,
      solution: `// Урок: выход в стиле Мили
module top (
    input logic clk,
    input logic reset,
    input logic x,
    input logic take,
    output logic y
);
    typedef enum logic [1:0] {
        IDLE, GOT1, GOT10
    } state_t;
    state_t state;

    // Состояние меняется
    // только когда take = 1
    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else if (take) begin
            case (state)
                IDLE:
                    state <=
                        x ? GOT1 : IDLE;
                GOT1:
                    state <=
                        x ? GOT1 : GOT10;
                GOT10:
                    state <=
                        x ? GOT1 : IDLE;
                default:
                    state <= IDLE;
            endcase
        end
    end

    assign y = (state == GOT10) && x;
endmodule
`,
    },
  },
  'fsm-vending': {
    practice: {
      starter: `// Урок: автомат с монетами
module top (
    input logic clk,
    input logic reset,
    input logic coin5,
    input logic coin10,
    output logic dispense
);
    typedef enum logic [1:0] {
        SUM0, SUM5, SUM10, PAID
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= SUM0;
        else case (state)
            SUM0: begin
                if (coin5) state <= SUM5;
                else if (coin10) state <= SUM10;
            end
            // TODO: SUM5 и SUM10
            PAID: state <= SUM0;
            default: state <= SUM0;
        endcase
    end

    assign dispense = 1'b0; // TODO
endmodule
`,
      solution: `// Урок: автомат с монетами
module top (
    input logic clk,
    input logic reset,
    input logic coin5,
    input logic coin10,
    output logic dispense
);
    typedef enum logic [1:0] {
        SUM0, SUM5, SUM10, PAID
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= SUM0;
        else case (state)
            SUM0:
                if (coin5)
                    state <= SUM5;
                else if (coin10)
                    state <= SUM10;
            SUM5:
                if (coin5)
                    state <= SUM10;
                else if (coin10)
                    state <= PAID;
            SUM10:
                if (coin5 || coin10)
                    state <= PAID;
            PAID:
                state <= SUM0;
            default:
                state <= SUM0;
        endcase
    end

    assign dispense = (state == PAID);
endmodule
`,
    },
  },
  'fsm-door-lock': {
    practice: {
      starter: `// Урок: кодовый замок
module top (
    input logic clk,
    input logic reset,
    input logic b0,
    input logic b1,
    input logic lock,
    output logic unlock
);
    typedef enum logic [1:0] {
        WAIT1, WAIT0, WAIT1B, OPEN
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= WAIT1;
        else case (state)
            WAIT1: if (b1) state <= WAIT0;
            WAIT0: if (b0) state <= WAIT1B; // TODO: неверная кнопка
            // TODO: WAIT1B и OPEN
            default: state <= WAIT1;
        endcase
    end

    assign unlock = 1'b0; // TODO
endmodule
`,
      solution: `// Урок: кодовый замок
module top (
    input logic clk,
    input logic reset,
    input logic b0,
    input logic b1,
    input logic lock,
    output logic unlock
);
    typedef enum logic [1:0] {
        WAIT1, WAIT0, WAIT1B, OPEN
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= WAIT1;
        else case (state)
            WAIT1:
                if (b1)
                    state <= WAIT0;
            WAIT0:
                if (b0)
                    state <= WAIT1B;
                else if (b1)
                    state <= WAIT1;
            WAIT1B:
                if (b1)
                    state <= OPEN;
                else if (b0)
                    state <= WAIT1;
            OPEN:
                if (lock)
                    state <= WAIT1;
            default:
                state <= WAIT1;
        endcase
    end

    assign unlock = (state == OPEN);
endmodule
`,
    },
  },
  'fsm-handshake': {
    practice: {
      starter: `// Урок: рукопожатие req/ack
module top (
    input logic clk,
    input logic reset,
    input logic req,
    input logic ready,
    output logic ack
);
    typedef enum logic [1:0] {
        IDLE, WORK, ACK
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE: if (req) state <= WORK;
            // TODO: WORK и ACK
            default: state <= IDLE;
        endcase
    end

    assign ack = 1'b0; // TODO
endmodule
`,
      solution: `// Урок: рукопожатие req/ack
module top (
    input logic clk,
    input logic reset,
    input logic req,
    input logic ready,
    output logic ack
);
    typedef enum logic [1:0] {
        IDLE, WORK, ACK
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= IDLE;
        else case (state)
            IDLE:
                if (req)
                    state <= WORK;
            WORK:
                if (!req)
                    state <= IDLE;
                else if (ready)
                    state <= ACK;
            ACK:
                if (!req)
                    state <= IDLE;
            default:
                state <= IDLE;
        endcase
    end

    assign ack = (state == ACK);
endmodule
`,
    },
  },
  'pedestrian-light': {
    practice: {
      starter: `// Урок: светофор с кнопкой
module top (
    input logic clk,
    input logic reset,
    input logic button,
    output logic [2:0] led_n
);
    typedef enum logic [1:0] {
        GREEN, YELLOW, RED
    } state_t;
    state_t state;
    logic [2:0] tmr;

    always_ff @(posedge clk) begin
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

    always_comb
        case (state)
            GREEN: led_n = 3'b011;
            YELLOW: led_n = 3'b101;
            default: led_n = 3'b110;
        endcase
endmodule
`,
      solution: `// Урок: светофор с кнопкой
module top (
    input logic clk,
    input logic reset,
    input logic button,
    output logic [2:0] led_n
);
    typedef enum logic [1:0] {
        GREEN, YELLOW, RED
    } state_t;
    state_t state;
    logic [2:0] tmr;

    always_ff @(posedge clk) begin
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

    always_comb
        case (state)
            GREEN: led_n = 3'b011;
            YELLOW: led_n = 3'b101;
            default: led_n = 3'b110;
        endcase
endmodule
`,
    },
  },
  'function-parity': {
    theory: [
      undefined,
      {
        md: t(
          'Чтобы не повторять вычисление в каждом месте, его оформляют как **функцию**. Функция в SystemVerilog считает значение только из своих входов, без тактов и памяти, поэтому превращается в обычную комбинационную схему. Значение она отдаёт через `return`.\n\nСвернуть все биты шины одной операцией позволяет знак `^` перед шиной (**редукция XOR**): `^v` — это `v[3] ^ v[2] ^ v[1] ^ v[0]`.',
        ),
        code: 'function logic parity4(\n    input logic [3:0] v\n);\n    return ^v;\nendfunction\n\nassign p = parity4(d);',
      },
    ],
    practice: {
      starter: `// Урок: функция
module top (
    input logic [3:0] d,
    output logic p
);
    function logic parity4(
        input logic [3:0] v
    );
        return 1'b0; // TODO: XOR всех битов v
    endfunction

    assign p = parity4(d);
endmodule
`,
      solution: `// Урок: функция
module top (
    input logic [3:0] d,
    output logic p
);
    function logic parity4(
        input logic [3:0] v
    );
        return ^v;
    endfunction

    assign p = parity4(d);
endmodule
`,
    },
  },
  'submodule-instance': {
    theory: [
      undefined,
      {
        md: t(
          'Строка подключения состоит из имени модуля, имени экземпляра и списка портов. В списке слева, после точки, имя порта **внутри** модуля, а в скобках сигнал **снаружи**, к которому его присоединяют: `.a(x)` значит «порт `a` модуля подключён к сигналу `x`».\n\nМежду двумя экземплярами нужен промежуточный сигнал: его объявляют словом `logic`. Выход первого экземпляра идёт в этот сигнал, а из него питается вход второго.',
        ),
        code: 'logic m;\nnand2 first  (.a(a), .b(b), .y(m));\nnand2 second (.a(m), .b(c), .y(y));',
      },
    ],
    practice: {
      hints: [
        t(
          'Объяви сигнал между экземплярами: logic m; Он соединит выход первого И-НЕ со входом второго.',
        ),
        t(
          'Первый экземпляр: nand2 first (.a(a), .b(b), .y(m)); Во втором на вход a подай сигнал m, а на b сигнал c.',
        ),
        t('Второй экземпляр: nand2 second (.a(m), .b(c), .y(y));'),
      ],
    },
  },
  'buttons-to-leds-bus': {
    theory: [
      {
        md: t(
          'Знак `+` складывает не только числа, но и значения сигналов. Если сложить две кнопки a и b, получится число нажатых кнопок: 0, 1 или 2. Для результата нужен сигнал пошире, потому что 1 + 1 = 2 в одном бите не помещается.\n\nОбъяви шину нужной ширины и присвой сумму ей: SystemVerilog сам расширит a и b до этой ширины.',
        ),
        code: 'logic [5:0] count;\nassign count = a + b;   // 0, 1 или 2',
      },
    ],
    practice: {
      hints: [
        t('Число нажатых кнопок это просто сумма двух сигналов.'),
        t('Присвой сумму шине count шириной 6 бит: тогда результат не обрежется.'),
        'logic [5:0] count; assign count = a + b;',
      ],
    },
  },
  'two-speed-blink': {
    practice: {
      hints: [
        "Разрешение — это сигнал: logic tick4; assign tick4 = (count[1:0] == 2'b11);",
        t(
          'Внутри тактового блока поставь два условия: если tick4, переключить led0; если tick16, переключить led1.',
        ),
        "logic tick16; assign tick16 = (count == 4'd15); и if (tick16) led1 <= ~led1;",
      ],
    },
  },
  'rom-array': {
    quiz: {
      question: t('Что описывает запись logic [3:0] mem [0:15];?'),
    },
  },
};

/** Cases of a practice without a clock: one combination per row, a cycle per combination. */
const comb = (rows: [Record<string, string>, string][]) =>
  rows.map(([inputs, expected], cycle) => ({
    title: Object.entries(inputs)
      .map(([name, value]) => `${name} = ${value}`)
      .join(', '),
    cycle,
    // The simulator reads the inputs as decimal numbers.
    inputs: Object.fromEntries(
      Object.entries(inputs).map(([name, value]) => [name, String(parseInt(value, 2))]),
    ),
    expected,
  }));
/** One case of a clocked practice. */
const at = (cycle: number, inputs: Record<string, string>, expected: string, title: string) => ({
  title,
  cycle,
  inputs,
  expected,
});

/**
 * The chapter of what SystemVerilog adds. Its lessons exist only in the SystemVerilog book:
 * the reader of the Verilog book never sees them, and the practices here are files `top.sv`.
 */
export const svChapter = { id: 'sv', title: t('Ф. Что добавил SystemVerilog') };
export const svSpecs: VerilogLessonSpec[] = [
  {
    id: 'sv-logic',
    chapter: 'sv',
    title: t('logic и литералы без ширины'),
    minutes: 6,
    theory: [
      {
        title: t('Один тип вместо двух'),
        md: t(
          'Verilog-2001 разделял сигналы на `wire` (соединение) и `reg` (переменную), и приходилось помнить, что где. В SystemVerilog почти всё объявляют словом `logic`: и порты, и внутренние сигналы. Инструмент сам видит по коду, где соединение, а где переменная, и сам решает, как это построить.',
        ),
        code: 'module top (\n    input logic a,\n    output logic y\n);\n    logic help;\n\n    assign help = ~a;\n    assign y = help;\nendmodule',
      },
      {
        title: t("Литералы '0 и '1"),
        md: t(
          'Литералы без ширины — «все нули» и «все единицы»: ширина берётся из присваивания. Шину расширят с четырёх бит до восьми — строка не изменится. Это ещё и надёжнее: не ошибёшься в числе разрядов константы.',
        ),
        code: "always_comb begin\n    if (start) busy = '1;\n    else       busy = '0;\nend",
      },
    ],
    quiz: {
      question: t("Что окажется в logic [3:0] y после строки assign y = '1;?"),
      options: ['1111', '0001', t('х'), t('зависит от ширины')],
      answer: 0,
      explain: t('Литерал без ширины заполняет всю шину: все четыре бита получат единицу.'),
      feedback: {
        1: t(
          "Единица в младшем бите — это 4'b0001, ширина указана. А что делает запись без ширины?",
        ),
        2: t(
          "Неопределённое значение бывает у неприсвоенного сигнала. Здесь присваивание есть: '1.",
        ),
      },
    },
    practice: {
      text: t(
        'Сделай y всеми единицами, когда en = 1, и всеми нулями, когда en = 0. Ширину в литералах не указывай: пусть её подскажет сама шина.',
      ),
      starter: `// Урок: литералы без ширины
module top (
    input logic en,
    output logic [3:0] y
);
    assign y = 4'b0000; // TODO: используй '0 и '1
endmodule
`,
      solution: `// Урок: литералы без ширины
module top (
    input logic en,
    output logic [3:0] y
);
    assign y = en ? '1 : '0;
endmodule
`,
      output: 'y',
      cases: comb([
        [{ en: '0' }, '0000'],
        [{ en: '1' }, '1111'],
      ]),
      hints: [
        t("Литерал без ширины — это апостроф и цифра: '0 или '1."),
        t('Выбор по условию записывают так: условие ? значение : значение.'),
        "assign y = en ? '1 : '0;",
      ],
    },
  },
  {
    id: 'sv-always',
    chapter: 'sv',
    title: t('Три блока по назначению'),
    minutes: 8,
    theory: [
      {
        title: t('Блок называет своё назначение'),
        md: t(
          'В Verilog-2001 и память, и логика писались через `always @`, и по записи нельзя было сказать, что задумано. В SystemVerilog у блока имя по смыслу: `always_comb` — логика без памяти, `always_ff` — регистры, `always_latch` — явная защёлка. Инструмент проверяет обещание: если в `always_comb` спряталась память, он скажет об этом сразу, а не на плате.',
        ),
        code: t(
          '// логика без памяти\nalways_comb\n    y = a & b;\n\n// регистры\nalways_ff @(posedge clk)\n    q <= d;',
        ),
      },
      {
        title: t('Что проверяет always_comb'),
        md: t(
          'Обещание `always_comb` — на любом пути у каждого присваиваемого сигнала есть значение, и пишут в него только из этого блока. Нарушение — забытая ветка `else`, пропущенный `default` — превращается в защёлку. `always_latch` существует для тех редких случаев, когда защёлка нужна нарочно.',
        ),
      },
    ],
    quiz: {
      question: t('В каком блоке описывают регистр?'),
      options: ['always_ff', 'always_comb', 'assign'],
      answer: 0,
      explain: t('always_ff обещает память, меняющуюся по фронту: это и есть регистр.'),
      feedback: {
        1: t('always_comb обещает схему без памяти. Регистр в ней не поместится.'),
        2: t('assign — непрерывная связь без памяти. По фронту она не работает.'),
      },
    },
    practice: {
      text: t(
        'Сделай регистр с разрешением: по фронту clk, когда load = 1, q запоминает d; между фронтами q хранит значение.',
      ),
      starter: `// Урок: блок по назначению
module top (
    input logic clk,
    input logic d,
    input logic load,
    output logic q
);
    // TODO: запоминай d по фронту, когда load = 1;
    // между фронтами q хранит значение.
    always_comb
        q = d;
endmodule
`,
      solution: `// Урок: блок по назначению
module top (
    input logic clk,
    input logic d,
    input logic load,
    output logic q
);
    always_ff @(posedge clk)
        if (load)
            q <= d;
endmodule
`,
      output: 'q',
      config: {
        clock: 'clk',
        reset: null,
        resetActiveLow: false,
        resetCycles: 0,
        periodNs: 10,
        cycles: 6,
        inputs: { d: '1', load: '1' },
        stimuli: [
          { cycle: 2, inputs: { load: '0', d: '0' } },
          { cycle: 4, inputs: { load: '1', d: '1' } },
        ],
      },
      cases: [
        at(1, { d: '1', load: '1' }, '1', t('Загрузили единицу')),
        at(3, { d: '0', load: '0' }, '1', t('Пауза: q хранит значение')),
        at(5, { d: '1', load: '1' }, '1', t('Снова загрузили единицу')),
      ],
      hints: [
        t('Память создаёт блок always_ff с фронтом clk.'),
        t('Запись по условию: if (load) внутри always_ff.'),
        'always_ff @(posedge clk) if (load) q <= d;',
      ],
    },
  },
  {
    id: 'sv-enum',
    chapter: 'sv',
    title: t('Состояния с именами'),
    minutes: 8,
    theory: [
      {
        title: t('Перечисление вместо чисел'),
        md: t(
          '`typedef enum` задаёт тип-перечисление: список имён и ширину под них. Переменная такого типа хранит состояние автомата, и в коде остаются имена, а не числа. Инструмент видит список целиком и поможет, если значение выйдет за него.',
        ),
        code: 'typedef enum logic [1:0] {\n    IDLE, RUN, DONE\n} state_t;\n\nstate_t state;',
      },
      {
        title: t('Автомат с enum'),
        md: t(
          'Сравнение `state == RUN` читается как предложение. Переходы пишут через `case (state)` и перебирают имена. Сброс ставит начальное состояние тоже по имени — числовые коды нигде не появляются.',
        ),
      },
    ],
    quiz: {
      question: t('Что даёт typedef enum для состояний автомата?'),
      options: [
        t('Имена вместо чисел, и инструмент следит за списком'),
        t('Состояния переключаются быстрее'),
        t('Сброс больше не нужен'),
      ],
      answer: 0,
      explain: t(
        'Имена делают переходы читаемыми, а инструмент проверяет, что состояние остаётся в списке. Скорость и сброс не меняются.',
      ),
      feedback: {
        1: t('Схема из тех же битов: ни быстрее, ни медленнее. Дело в читаемости.'),
        2: t('Сброс нужен как был: автомат должен знать, с чего начать.'),
      },
    },
    practice: {
      text: t(
        'Доделай автомат-переключатель на enum: по btn состояние меняется на противоположное. Сброс важнее кнопки.',
      ),
      starter: `// Урок: автомат на enum
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic {
        OFF, ON
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= OFF;
        else if (btn)
            state <= OFF; // TODO: противоположное состояние
    end

    assign led = (state == ON);
endmodule
`,
      solution: `// Урок: автомат на enum
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic {
        OFF, ON
    } state_t;
    state_t state;

    always_ff @(posedge clk) begin
        if (reset)
            state <= OFF;
        else if (btn)
            state <=
                state == ON ? OFF : ON;
    end

    assign led = (state == ON);
endmodule
`,
      output: 'led',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetActiveLow: false,
        resetCycles: 1,
        periodNs: 10,
        cycles: 8,
        inputs: { btn: '0' },
        stimuli: [
          { cycle: 2, inputs: { btn: '1' } },
          { cycle: 3, inputs: { btn: '0' } },
          { cycle: 4, inputs: { btn: '1' } },
          { cycle: 5, inputs: { btn: '0' } },
          { cycle: 6, inputs: { btn: '1' } },
          { cycle: 7, inputs: { btn: '0' } },
        ],
      },
      cases: [
        at(1, { btn: '0' }, '0', t('После сброса: погашен')),
        at(3, { btn: '0' }, '1', t('Первое нажатие: горит')),
        at(5, { btn: '0' }, '0', t('Второе нажатие: погашен')),
        at(7, { btn: '0' }, '1', t('Третье нажатие: горит')),
      ],
      hints: [
        t('Из ON — в OFF, из OFF — в ON. Сравни state с ON.'),
        t('Подойдёт тернарный оператор: условие ? значение : значение.'),
        'state <= state == ON ? OFF : ON;',
      ],
    },
  },
  {
    id: 'sv-unique',
    chapter: 'sv',
    title: t('unique case: обещание без пересечений'),
    minutes: 7,
    theory: [
      {
        title: t('Два обещания в одном слове'),
        md: t(
          '`unique case` обещает, что варианты не совпадают друг с другом и вместе покрывают всё. Нарушенное обещание — ошибка, о которой инструмент скажет при сборке, а не загадочное поведение на плате. Полное присваивание всё равно остаётся на тебе: каждой ветке — значение, остальным — `default`.',
        ),
        code: "always_comb\n    unique case (code)\n        2'd0: y = 4'b0001;\n        2'd1: y = 4'b0010;\n        2'd2: y = 4'b0100;\n        default: y = 4'b1000;\n    endcase",
      },
      {
        title: t('priority if'),
        md: t(
          'Для цепочки `if / else if`, где важен порядок проверок, есть слово `priority`: оно обещает, что первая подошедшая ветка и есть ответ. Смысл тот же, что у `unique case`, но для условий вместо списков значений.',
        ),
      },
    ],
    quiz: {
      question: t('Чем unique case отличается от обычного case?'),
      options: [
        t('Инструмент проверяет: варианты не пересекаются и покрывают всё'),
        t('Он собирается быстрее'),
        t('Ветка default ему не нужна'),
      ],
      answer: 0,
      explain: t(
        'unique — это обещание о вариантах, и инструмент его проверяет. default остаётся: каждой ветке нужно значение.',
      ),
      feedback: {
        1: t('Дело не в скорости: схема та же. Обещание — вот что проверяется.'),
        2: t('Значение нужно на каждом пути, как и раньше. default никуда не делся.'),
      },
    },
    practice: {
      text: t(
        'Допиши дешифратор на unique case: для code = 2 линия y[2] — и только она. При code = 3 гореть не должно ничего.',
      ),
      starter: `// Урок: unique case
module top (
    input logic [1:0] code,
    output logic [3:0] y
);
    always_comb
        unique case (code)
            2'd0: y = 4'b0001;
            2'd1: y = 4'b0010;
            // TODO: вариант для 2
            default: y = 4'b0000;
        endcase
endmodule
`,
      solution: `// Урок: unique case
module top (
    input logic [1:0] code,
    output logic [3:0] y
);
    always_comb
        unique case (code)
            2'd0: y = 4'b0001;
            2'd1: y = 4'b0010;
            2'd2: y = 4'b0100;
            default: y = 4'b0000;
        endcase
endmodule
`,
      output: 'y',
      cases: comb([
        [{ code: '00' }, '0001'],
        [{ code: '01' }, '0010'],
        [{ code: '10' }, '0100'],
        [{ code: '11' }, '0000'],
      ]),
      hints: [
        t("Строка по образцу: 2'd2: y = 4'b0100;"),
        t('Ветка default остаётся: для code = 3 все биты y равны 0.'),
        "2'd2: y = 4'b0100;",
      ],
    },
  },
  {
    id: 'sv-struct',
    chapter: 'sv',
    title: t('Поля вместо номеров бит'),
    minutes: 8,
    theory: [
      {
        title: t('Пакет с именами'),
        md: t(
          '`typedef struct packed` собирает шину из частей, у которых есть имена. Такая запись — это `insn[6:4]` превратившееся в `word.op`: ширины заданы один раз в типе, и по коду видно, что где лежит.',
        ),
        code: 'typedef struct packed {\n    logic [2:0] op;\n    logic [3:0] arg;\n} insn_t;',
      },
      {
        title: t('Собрать и разобрать'),
        md: t(
          'Переменной типа struct присваивают шину целиком: типы совпадают по ширине. Отдельные части читают по имени поля. Записывать поля можно тоже по отдельности — старшие биты останутся на месте.',
        ),
        code: t(
          'insn_t word;\n\nalways_comb begin\n    word = insn;      // шина целиком\n    op  = word.op;    // поле по имени\n    arg = word.arg;\nend',
        ),
      },
    ],
    quiz: {
      question: t('Что такое struct packed?'),
      options: [
        t('Шина, у частей которой есть имена'),
        t('Память из нескольких слов'),
        t('Способ объявить функцию'),
      ],
      answer: 0,
      explain: t(
        'packed значит «в одну шину»: поля лежат в б подряд, и вся структура передаётся как обычный вектор.',
      ),
      feedback: {
        1: t('Память — это массив. Struct описывает одну шину из частей.'),
        2: t('Функцию объявляют словом function. Struct — это про данные.'),
      },
    },
    practice: {
      text: t(
        'Разбери команду через struct: старшие три бита входа insn — это op, младшие четыре — arg. Поля читай по имени.',
      ),
      starter: `// Урок: struct packed
module top (
    input logic [6:0] insn,
    output logic [2:0] op,
    output logic [3:0] arg
);
    typedef struct packed {
        logic [2:0] op;
        logic [3:0] arg;
    } insn_t;

    // TODO: разбери команду через struct:
    // поля op и arg
    assign op = 3'b000;
    assign arg = 4'b0000;
endmodule
`,
      solution: `// Урок: struct packed
module top (
    input logic [6:0] insn,
    output logic [2:0] op,
    output logic [3:0] arg
);
    typedef struct packed {
        logic [2:0] op;
        logic [3:0] arg;
    } insn_t;

    insn_t word;

    always_comb begin
        word = insn;
        op  = word.op;
        arg = word.arg;
    end
endmodule
`,
      output: '{op, arg}',
      cases: comb([
        [{ insn: '0000001' }, '0000001'],
        [{ insn: '1010011' }, '1010011'],
        [{ insn: '0101111' }, '0101111'],
        [{ insn: '1110000' }, '1110000'],
      ]),
      hints: [
        t('Объяви переменную типа insn_t и присвой ей всю шину insn.'),
        t('Поля читаются по имени: word.op и word.arg.'),
        'word = insn; op = word.op; arg = word.arg;',
      ],
    },
  },
  {
    id: 'sv-interface',
    chapter: 'sv',
    title: t('Пучок проводов с именем'),
    minutes: 9,
    theory: [
      {
        title: t('Интерфейс и modport'),
        md: t(
          '`interface` — это набор сигналов, который два модуля передают друг другу одним пучком. Внутри интерфейса сигналы объявляют как обычно, а `modport` говорит, кто из двух сторон что делает: master подаёт `req` и читает `ack`, slave — наоборот.',
        ),
        code: 'interface handshake;\n    logic req;\n    logic ack;\n\n    modport master(\n        output req, input ack\n    );\n    modport slave(\n        input req, output ack\n    );\nendinterface',
      },
      {
        title: t('Как подключают'),
        md: t(
          'Порт модуля объявляют как `handshake.master` — с именем интерфейса и стороны. При подключении в этот порт передают один экземпляр интерфейса, и все его сигналы оказываются у модуля.',
        ),
        code: 'module asker (\n    handshake.master bus,\n    input logic go\n);\n    assign bus.req = go;\nendmodule\n\nmodule top (\n    input logic go,\n    output logic done\n);\n    handshake h();\n    asker u1(.bus(h), .go);\nendmodule',
      },
    ],
    quiz: {
      question: t('Что задаёт modport?'),
      options: [
        t('Кто из двух сторон сигнал подаёт, а кто читает'),
        t('Скорость передачи сигналов'),
        t('Имена экземпляров модулей'),
      ],
      answer: 0,
      explain: t(
        'modport — это взгляд на интерфейс с одной стороны: какие сигналы эта сторона задаёт, а какие только читает.',
      ),
      feedback: {
        1: t('У проводов нет скорости. modport про направления: кто output, кто input.'),
        2: t('Имя экземпляру даёт строка подключения. modport — про стороны интерфейса.'),
      },
    },
    practice: {
      text: t(
        'Доделай рукопожатие: replier отвечает ack = req через свой modport. Проверка читает done — он должен повторять go.',
      ),
      starter: `// Урок: интерфейс с modport
interface handshake;
    logic req;
    logic ack;

    modport master(
        output req, input ack
    );
    modport slave(
        input req, output ack
    );
endinterface

module asker (
    handshake.master bus,
    input logic go
);
    assign bus.req = go;
endmodule

module replier (handshake.slave bus);
    // TODO: ответь на запрос: ack = req
    assign bus.ack = 1'b0;
endmodule

module top (
    input logic go,
    output logic done
);
    handshake h();
    asker u1(.bus(h), .go);
    replier u2(.bus(h));
    assign done = h.ack;
endmodule
`,
      solution: `// Урок: интерфейс с modport
interface handshake;
    logic req;
    logic ack;

    modport master(
        output req, input ack
    );
    modport slave(
        input req, output ack
    );
endinterface

module asker (
    handshake.master bus,
    input logic go
);
    assign bus.req = go;
endmodule

module replier (handshake.slave bus);
    assign bus.ack = bus.req;
endmodule

module top (
    input logic go,
    output logic done
);
    handshake h();
    asker u1(.bus(h), .go);
    replier u2(.bus(h));
    assign done = h.ack;
endmodule
`,
      output: 'done',
      cases: comb([
        [{ go: '0' }, '0'],
        [{ go: '1' }, '1'],
      ]),
      hints: [
        t('Внутри replier сигналы доступны как bus.req и bus.ack.'),
        t('Ответ — непрерывная связь: assign bus.ack = выражение.'),
        'assign bus.ack = bus.req;',
      ],
    },
  },
  {
    id: 'sv-func',
    chapter: 'sv',
    title: t('Функции с return и циклы'),
    minutes: 8,
    theory: [
      {
        title: t('Значение через return'),
        md: t(
          'Функция объявляет тип результата прямо в заголовке и отдаёт его через `return`. Читать такое проще, чем присваивание одноимённой переменной: видно, где функция заканчивается.',
        ),
        code: 'function logic [3:0] bigger(\n    input logic [3:0] a,\n    input logic [3:0] b\n);\n    return a > b ? a : b;\nendfunction',
      },
      {
        title: t('Цикл по битам'),
        md: t(
          '`foreach` перебирает индексы шины. Как и всё в схеме, цикл не работает во времени: он просто размножает свои шаги, и все они существуют одновременно.',
        ),
        code: 'function automatic int ones(\n    input logic [7:0] v\n);\n    ones = 0;\n    foreach (v[i])\n        if (v[i]) ones++;\n    return ones;\nendfunction',
      },
    ],
    quiz: {
      question: t('Чем функция SystemVerilog удобнее функции Verilog-2001?'),
      options: [
        t('Есть return, и тип результата объявлен в заголовке'),
        t('Она считает быстрее'),
        t('Ей не нужны входы'),
      ],
      answer: 0,
      explain: t(
        'Тип результата в заголовке и return делают функцию читаемой; схема из неё выходит та же комбинационная логика.',
      ),
      feedback: {
        1: t('Скорость та же: функция превращается в схему из своих входов.'),
        2: t('Входы остаются входами. Удобство — в записи результата.'),
      },
    },
    practice: {
      text: t(
        'Напиши функцию bigger, возвращающую больший из двух байтов, и используй её для выхода y.',
      ),
      starter: `// Урок: функция с return
module top (
    input logic [7:0] a,
    input logic [7:0] b,
    output logic [7:0] y
);
    // TODO: функция, возвращающая большее
    assign y = 8'd0;
endmodule
`,
      solution: `// Урок: функция с return
module top (
    input logic [7:0] a,
    input logic [7:0] b,
    output logic [7:0] y
);
    function automatic logic [7:0]
        bigger(
            input logic [7:0] x,
            input logic [7:0] z
        );
        return x > z ? x : z;
    endfunction

    assign y = bigger(a, b);
endmodule
`,
      output: 'y',
      cases: comb([
        [{ a: '00000011', b: '00001001' }, '00001001'],
        [{ a: '11001000', b: '00001111' }, '11001000'],
        [{ a: '00000111', b: '00000111' }, '00000111'],
        [{ a: '00000001', b: '00000000' }, '00000001'],
      ]),
      hints: [
        t('Объяви функцию с типом результата logic [7:0] и двумя входами.'),
        t('Больше — это сравнение x > z и выбор через тернарный оператор.'),
        t('return x > z ? x : z; вызов: assign y = bigger(a, b);'),
      ],
    },
  },
  {
    id: 'sv-package',
    chapter: 'sv',
    title: t('Пакет: общие имена'),
    minutes: 8,
    theory: [
      {
        title: t('Имена в одном месте'),
        md: t(
          '`package` — это общая папка имён: типы, перечисления и константы объявляют один раз, а модули берут их оттуда. Так коды команд АЛУ не повторяются в каждом файле и не расходятся: поменяли в пакете — изменилось везде.',
        ),
        code: 'package alu_pkg;\n    typedef enum logic [1:0] {\n        ADD, SUB, AND_OP, OR_OP\n    } op_t;\nendpackage',
      },
      {
        title: t('Как взять имена'),
        md: t(
          'Пакет стоит в файле раньше модуля. Строка `import alu_pkg::*;` внутри модуля открывает все имена пакета; можно назвать одно: `import alu_pkg::ADD;`. Пакет ничего не строит в схеме — это только словарь имён.',
        ),
        code: 'package alu_pkg;\n    typedef enum logic [1:0] {\n        ADD, SUB, AND_OP, OR_OP\n    } op_t;\nendpackage\n\nmodule top (\n    input logic [1:0] sel,\n    output logic hit\n);\n    import alu_pkg::*;\n\n    assign hit = (sel == SUB);\nendmodule',
      },
    ],
    quiz: {
      question: t('Что появится в схеме от строки package alu_pkg; … endpackage?'),
      options: [
        t('Ничего: это только набор общих имён'),
        t('Отдельный блок АЛУ'),
        t('Регистр для кода команды'),
      ],
      answer: 0,
      explain: t(
        'Пакет не описывает оборудование. Схему строит модуль, который использует имена пакета.',
      ),
      feedback: {
        1: t('Блок появляется от модуля. Что описывает пакет — устройство или имена?'),
        2: t('Регистр создаёт always_ff. Пакет только хранит названия и типы.'),
      },
    },
    practice: {
      text: t(
        'Пакет с кодами команд уже написан. Подключи его и сделай АЛУ: ADD — сумма, SUB — разность, AND_OP — «и», иначе «или».',
      ),
      starter: `// Урок: пакет с именами команд
package alu_pkg;
    typedef enum logic [1:0] {
        ADD, SUB, AND_OP, OR_OP
    } op_t;
endpackage

module top (
    input logic [3:0] a,
    input logic [3:0] b,
    input logic [1:0] sel,
    output logic [3:0] y
);
    // TODO: import и case по sel
    assign y = 4'd0;
endmodule
`,
      solution: `// Урок: пакет с именами команд
package alu_pkg;
    typedef enum logic [1:0] {
        ADD, SUB, AND_OP, OR_OP
    } op_t;
endpackage

module top (
    input logic [3:0] a,
    input logic [3:0] b,
    input logic [1:0] sel,
    output logic [3:0] y
);
    import alu_pkg::*;

    always_comb begin
        case (sel)
            ADD:    y = a + b;
            SUB:    y = a - b;
            AND_OP: y = a & b;
            default: y = a | b;
        endcase
    end
endmodule
`,
      output: 'y',
      cases: comb([
        [{ a: '0011', b: '0001', sel: '00' }, '0100'],
        [{ a: '0101', b: '0110', sel: '00' }, '1011'],
        [{ a: '0011', b: '0001', sel: '01' }, '0010'],
        [{ a: '0011', b: '0101', sel: '10' }, '0001'],
        [{ a: '0011', b: '0101', sel: '11' }, '0111'],
      ]),
      hints: [
        t('Первой строкой модуля подключи пакет: import alu_pkg::*;'),
        t('Выбирай операцию через case (sel) с именами ADD, SUB, AND_OP.'),
        'ADD: y = a + b; SUB: y = a - b; AND_OP: y = a & b; default: y = a | b;',
      ],
    },
  },
  {
    id: 'sv-for-loop',
    chapter: 'sv',
    title: t('for внутри always_comb'),
    minutes: 8,
    theory: [
      {
        title: t('Цикл как размноженная схема'),
        md: t(
          'Цикл `for` в `always_comb` не ждёт тактов и ничего не повторяет по времени: синтезатор разворачивает его в набор одинаковых кусков схемы, и все они работают одновременно. Счётчик `int i` существует только на бумаге — в плате его нет.',
        ),
        code: 'always_comb begin\n    n = 0;\n    for (int i = 0; i < 8; i++)\n        n = n + v[i];\nend',
      },
      {
        title: t('Последний выигрывает'),
        md: t(
          'Если в разных шагах цикла присвоить одну переменную, останется последнее присваивание: оно «перекрывает» прежние. На этом строят поиск старшего бита — идём по всем разрядам снизу вверх, и побеждает самый старший единичный.',
        ),
        code: "always_comb begin\n    pos = '0;\n    for (int i = 0; i < 8; i++)\n        if (v[i]) pos = i[2:0];\nend",
      },
    ],
    quiz: {
      question: t('Сколько тактов выполняется for в always_comb?'),
      options: [
        t('Ни одного: схема считает мгновенно, шаги цикла — это параллельные куски'),
        t('Один такт на каждый шаг цикла'),
        t('Столько тактов, сколько раз цикл повторяется'),
      ],
      answer: 0,
      explain: t(
        'always_comb описывает логику без памяти и времени. Цикл лишь коротко записывает одинаковые куски схемы.',
      ),
      feedback: {
        1: t('Такт задаёт always_ff. Есть ли в always_comb хоть один регистр?'),
        2: t('Повторение во времени — это счётчик на регистре, а не цикл в комбинационном блоке.'),
      },
    },
    practice: {
      text: t(
        'Найди номер старшего единичного бита входа v (8 бит) и выдай его на pos. Если единиц нет, pos равен нулю.',
      ),
      starter: `// Урок: старший единичный бит
module top (
    input logic [7:0] v,
    output logic [2:0] pos
);
    always_comb begin
        pos = '0;
        // TODO: цикл for по всем битам v
    end
endmodule
`,
      solution: `// Урок: старший единичный бит
module top (
    input logic [7:0] v,
    output logic [2:0] pos
);
    always_comb begin
        pos = '0;
        for (int i = 0; i < 8; i++)
            if (v[i]) pos = i[2:0];
    end
endmodule
`,
      output: 'pos',
      cases: comb([
        [{ v: '00000000' }, '000'],
        [{ v: '00000001' }, '000'],
        [{ v: '00000110' }, '010'],
        [{ v: '01010000' }, '110'],
        [{ v: '10000001' }, '111'],
        [{ v: '11111111' }, '111'],
      ]),
      hints: [
        t('Цикл пишут так: for (int i = 0; i < 8; i++). Внутри проверь бит v[i].'),
        t('Если бит равен 1, запомни его номер: поздний шаг перекроет ранний.'),
        'for (int i = 0; i < 8; i++) if (v[i]) pos = i[2:0];',
      ],
    },
  },
  {
    id: 'sv-parameter',
    chapter: 'sv',
    title: t('Параметры: один модуль, разные пороги'),
    minutes: 9,
    theory: [
      {
        title: t('Модуль с настройкой'),
        md: t(
          '`parameter` — число, которое задают при установке модуля, а не внутри него. Один и тот же компаратор можно поставить дважды с разными порогами: схема размножается по числу установок, а текст модуля остаётся один. Параметры задают в `#( … )` перед именем порта.',
        ),
        code: 'module over #(\n    parameter int LIMIT = 5\n) (\n    input logic [3:0] v,\n    output logic hit\n);\n    assign hit = (v >= LIMIT);\nendmodule',
      },
      {
        title: t('Как переопределить'),
        md: t(
          'При установке значение называют по имени: `over #(.LIMIT(9)) u (...)`. Без `#( … )` берётся число по умолчанию. Параметр известен при сборке, поэтому в плате он превращается в обычную константу — никакого «параметра» внутри кристалла нет.',
        ),
        code: 'over #(.LIMIT(9)) high_check (\n    .v(v),\n    .hit(high)\n);',
      },
    ],
    quiz: {
      question: t('Где параметр LIMIT становится числом?'),
      options: [
        t('При сборке: в плате остаётся готовая константа'),
        t('Во время работы: плата читает LIMIT из памяти'),
        t('Его меняет кнопка на плате'),
      ],
      answer: 0,
      explain: t(
        'Параметр известен синтезатору заранее, поэтому он подставляется в схему как обычное число.',
      ),
      feedback: {
        1: t(
          'Параметр не хранится в памяти. Откуда синтезатор берёт число — до работы или во время?',
        ),
        2: t('Кнопка меняет вход, а не параметр. Параметр задают в тексте.'),
      },
    },
    practice: {
      text: t(
        'Модуль over уже готов. Поставь его дважды: low с порогом по умолчанию (5) и high с порогом 12. Выходы выдай как {high, low}.',
      ),
      starter: `// Урок: модуль с параметром
module over #(
    parameter int LIMIT = 5
) (
    input logic [3:0] v,
    output logic hit
);
    assign hit = (v >= LIMIT);
endmodule

module top (
    input logic [3:0] v,
    output logic [1:0] level
);
    logic low, high;
    // TODO: поставь over два раза
    assign level = {high, low};
endmodule
`,
      solution: `// Урок: модуль с параметром
module over #(
    parameter int LIMIT = 5
) (
    input logic [3:0] v,
    output logic hit
);
    assign hit = (v >= LIMIT);
endmodule

module top (
    input logic [3:0] v,
    output logic [1:0] level
);
    logic low, high;
    over low_check (.v(v), .hit(low));
    over #(.LIMIT(12)) high_check (
        .v(v), .hit(high)
    );
    assign level = {high, low};
endmodule
`,
      output: 'level',
      cases: comb([
        [{ v: '0100' }, '00'],
        [{ v: '0101' }, '01'],
        [{ v: '1011' }, '01'],
        [{ v: '1100' }, '11'],
        [{ v: '1111' }, '11'],
      ]),
      hints: [
        t('Установка модуля: over имя (.v(v), .hit(выход));'),
        t('Второй раз задай порог: over #(.LIMIT(12)) имя (...);'),
        'over low_check (.v(v), .hit(low)); over #(.LIMIT(12)) high_check (.v(v), .hit(high));',
      ],
    },
  },
  {
    id: 'sv-enum-fsm',
    chapter: 'sv',
    title: t('Автомат на enum: замок с двумя нажатиями'),
    minutes: 10,
    theory: [
      {
        title: t('Два блока: следующее и текущее'),
        md: t(
          'Автомат удобно писать двумя блоками. `always_comb` решает, каким будет следующее состояние (`next`), а `always_ff` на фронте такта кладёт его в `state`. Имена состояний задаёт `typedef enum`, поэтому в `case` читаются слова, а не числа.',
        ),
        code: 'typedef enum logic [1:0] {\n    LOCKED, HALF, OPEN\n} state_t;\nstate_t state, next;\n\nalways_comb begin\n    next = state;\n    unique case (state)\n        LOCKED: if (btn) next = HALF;\n        HALF:   if (btn) next = OPEN;\n        OPEN:   if (btn) next = LOCKED;\n        default: next = LOCKED;\n    endcase\nend',
      },
      {
        title: t('Сначала next = state'),
        md: t(
          'Первая строка `next = state;` — значение по умолчанию: без нажатия автомат стоит на месте. Без неё в `always_comb` появились бы ветки без присваивания, и синтезатор поставил бы защёлку. Регистр с общим сбросом остаётся в одном маленьком `always_ff`.',
        ),
        code: 'always_ff @(posedge clk) begin\n    if (reset) state <= LOCKED;\n    else       state <= next;\nend\n\nassign led = (state == OPEN);',
      },
    ],
    quiz: {
      question: t('Зачем в always_comb первой строкой писать next = state?'),
      options: [
        t('Чтобы без нажатия автомат оставался на месте и не появилась защёлка'),
        t('Чтобы автомат сбрасывался в начальное состояние'),
        t('Чтобы состояние менялось на каждом такте'),
      ],
      answer: 0,
      explain: t(
        'Значение по умолчанию закрывает все ветки case. Тогда next определён всегда и защёлка не нужна.',
      ),
      feedback: {
        1: t('Сброс стоит в always_ff с reset. Что делает next = state — меняет или удерживает?'),
        2: t(
          'Смена состояния происходит только по нажатию. Строка next = state её как раз не вызывает.',
        ),
      },
    },
    practice: {
      text: t(
        'Замок открывается двумя нажатиями кнопки: LOCKED → HALF → OPEN. Третье нажатие закрывает его снова. led горит, пока замок OPEN. Допиши переходы.',
      ),
      starter: `// Урок: замок с двумя нажатиями
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic [1:0] {
        LOCKED, HALF, OPEN
    } state_t;
    state_t state, next;

    always_comb begin
        next = state;
        // TODO: переходы по нажатию btn
    end

    always_ff @(posedge clk) begin
        if (reset) state <= LOCKED;
        else       state <= next;
    end

    assign led = (state == OPEN);
endmodule
`,
      solution: `// Урок: замок с двумя нажатиями
module top (
    input logic clk,
    input logic reset,
    input logic btn,
    output logic led
);
    typedef enum logic [1:0] {
        LOCKED, HALF, OPEN
    } state_t;
    state_t state, next;

    always_comb begin
        next = state;
        unique case (state)
            LOCKED: if (btn) next = HALF;
            HALF: if (btn) next = OPEN;
            OPEN: if (btn) next = LOCKED;
            default: next = LOCKED;
        endcase
    end

    always_ff @(posedge clk) begin
        if (reset) state <= LOCKED;
        else       state <= next;
    end

    assign led = (state == OPEN);
endmodule
`,
      output: 'led',
      config: {
        clock: 'clk',
        reset: 'reset',
        resetCycles: 1,
        periodNs: 10,
        cycles: 14,
        inputs: { btn: '0' },
        stimuli: [
          { cycle: 3, inputs: { btn: '1' } },
          { cycle: 4, inputs: { btn: '0' } },
          { cycle: 6, inputs: { btn: '1' } },
          { cycle: 7, inputs: { btn: '0' } },
          { cycle: 10, inputs: { btn: '1' } },
          { cycle: 11, inputs: { btn: '0' } },
        ],
      },
      cases: [
        { title: t('После сброса замок закрыт'), cycle: 2, inputs: {}, expected: '0' },
        { title: t('Одно нажатие: ещё закрыт'), cycle: 5, inputs: {}, expected: '0' },
        { title: t('Второе нажатие: открыт'), cycle: 8, inputs: {}, expected: '1' },
        { title: t('Без нажатия остаётся открытым'), cycle: 9, inputs: {}, expected: '1' },
        { title: t('Третье нажатие: закрыт'), cycle: 12, inputs: {}, expected: '0' },
      ],
      hints: [
        t('В каждой ветке case проверь btn и задай next для следующего состояния.'),
        t('LOCKED идёт в HALF, HALF — в OPEN, OPEN возвращается в LOCKED.'),
        'LOCKED: if (btn) next = HALF; HALF: if (btn) next = OPEN; OPEN: if (btn) next = LOCKED;',
      ],
    },
  },
  {
    id: 'sv-assert',
    chapter: 'sv',
    title: t('Утверждения: проверка вместо глаз'),
    minutes: 8,
    theory: [
      {
        title: t('Что утверждение говорит о схеме'),
        md: t(
          '`assert` — это строка, которая должна быть истинной всегда. Её пишут в испытательном стенде, а не в плате: синтезатор её не строит. Вместо того чтобы смотреть на волны, стенд сам кричит, когда правило нарушено.',
        ),
        code: t(
          '// стенд, не плата\nalways @(posedge clk)\n    assert (!(red && green))\n        else $error("оба сразу");',
        ),
      },
      {
        title: t('То же правило в схеме'),
        md: t(
          'Правило можно записать и обычной логикой — выходом `bad`, который равен 1, когда правило нарушено. Такой «сторож» строится в плате и годится для светодиода тревоги. Хорошее правило короткое: «никогда оба сразу», «после запроса всегда ответ».',
        ),
        code: 'assign bad = red && green;',
      },
    ],
    quiz: {
      question: t('Строит ли синтезатор строку assert из испытательного стенда?'),
      options: [
        t('Нет: она только проверяет симуляцию и не попадает в плату'),
        t('Да: она становится светодиодом тревоги'),
        t('Да, но только если есть clk'),
      ],
      answer: 0,
      explain: t(
        'assert — инструмент проверки. Чтобы получить тревогу на плате, правило пишут обычной логикой.',
      ),
      feedback: {
        1: t('Светодиод тревоги нужно описать логикой самому. Что строит синтезатор из assert?'),
        2: t('Наличие clk не делает утверждение схемой. Это проверка для симуляции.'),
      },
    },
    practice: {
      text: t(
        'Светофор не должен включать зелёный вместе с красным или жёлтым. Сделай сторожа: bad равен 1, когда зелёный горит вместе с любым другим цветом.',
      ),
      starter: `// Урок: сторож правила светофора
module top (
    input logic red,
    input logic yellow,
    input logic green,
    output logic bad
);
    // TODO: bad = 1 при нарушении
    assign bad = 1'b0;
endmodule
`,
      solution: `// Урок: сторож правила светофора
module top (
    input logic red,
    input logic yellow,
    input logic green,
    output logic bad
);
    assign bad = green & (red | yellow);
endmodule
`,
      output: 'bad',
      cases: comb([
        [{ red: '1', yellow: '0', green: '0' }, '0'],
        [{ red: '0', yellow: '1', green: '0' }, '0'],
        [{ red: '0', yellow: '0', green: '1' }, '0'],
        [{ red: '1', yellow: '0', green: '1' }, '1'],
        [{ red: '0', yellow: '1', green: '1' }, '1'],
        [{ red: '1', yellow: '1', green: '1' }, '1'],
      ]),
      hints: [
        t('Нарушение — это зелёный вместе с красным или жёлтым.'),
        t('Сначала собери «красный или жёлтый», потом добавь «и зелёный».'),
        'assign bad = green & (red | yellow);',
      ],
    },
  },
  {
    id: 'sv-from-schematic',
    chapter: 'sv',
    title: t('Из схемы в код: правим вручную'),
    minutes: 9,
    theory: [
      {
        title: t('Схема уже записана кодом'),
        md: t(
          'Всё, что ты нарисовал в конструкторе, Логра записывает текстом: каждый блок становится строкой `assign`, а провод между блоками — именем. Этот текст можно открыть на вкладке «Код» и править руками; схема и код описывают одно устройство, поэтому правка в коде меняет и схему.',
        ),
        code: 'assign t1 = ~(a & b);\nassign t2 = a | b;\nassign t3 = t1 & t2;\nassign y = t3;',
      },
      {
        title: t('Правка вместо перерисовки'),
        md: t(
          'Чтобы добавить вход, не нужно рисовать заново: достаточно дописать операцию в нужной строке. Цепочка из трёх блоков выше — это «исключающее ИЛИ» двух входов. Чтобы получить нечётность трёх входов, берут её результат и снова складывают по модулю 2 с третьим входом знаком `^`.',
        ),
        code: 'assign y = t3 ^ c;',
      },
    ],
    quiz: {
      question: t('Что произойдёт со схемой, если вручную поменять строку assign в коде?'),
      options: [
        t('Схема изменится: код и схема описывают одно и то же устройство'),
        t('Ничего: схема хранится отдельно от кода'),
        t('Проект перестанет собираться'),
      ],
      answer: 0,
      explain: t(
        'Код — это запись схемы словами. Новая строка даёт новое устройство, и синтезатор строит его заново.',
      ),
      feedback: {
        1: t('Схема строится из кода. Откуда синтезатор берёт описание устройства?'),
        2: t('Правильная строка собирается как обычно. Ломает проект только ошибка в синтаксисе.'),
      },
    },
    practice: {
      text: t(
        'Ниже схема из двух входов, записанная кодом: это «исключающее ИЛИ» a и b. Добавь вход c так, чтобы y был 1 при нечётном числе единиц среди a, b, c.',
      ),
      starter: `// Урок: правка кода из схемы
module top (
    input logic a,
    input logic b,
    input logic c,
    output logic y
);
    // так Логра записала схему
    logic t1, t2, t3;
    assign t1 = ~(a & b);
    assign t2 = a | b;
    assign t3 = t1 & t2;
    // TODO: учти вход c
    assign y = t3;
endmodule
`,
      solution: `// Урок: правка кода из схемы
module top (
    input logic a,
    input logic b,
    input logic c,
    output logic y
);
    // так Логра записала схему
    logic t1, t2, t3;
    assign t1 = ~(a & b);
    assign t2 = a | b;
    assign t3 = t1 & t2;
    // вход c учтён
    assign y = t3 ^ c;
endmodule
`,
      output: 'y',
      cases: comb([
        [{ a: '0', b: '0', c: '0' }, '0'],
        [{ a: '1', b: '0', c: '0' }, '1'],
        [{ a: '1', b: '1', c: '0' }, '0'],
        [{ a: '0', b: '0', c: '1' }, '1'],
        [{ a: '1', b: '0', c: '1' }, '0'],
        [{ a: '1', b: '1', c: '1' }, '1'],
      ]),
      hints: [
        t('Цепочка t1, t2, t3 уже даёт нечётность a и b. Её не нужно переписывать.'),
        t('Результат t3 нужно ещё раз сложить по модулю 2 с входом c.'),
        'assign y = t3 ^ c;',
      ],
    },
  },
];
