import {
  clockPin,
  ledPins,
  learningExample,
  resetPin,
  type ExampleCategory,
  type ExamplePin,
} from './example-kit';
import { t } from './i18n';

// The same devices as the Verilog examples next door, written the SystemVerilog way: `logic`
// everywhere, `always_comb` and `always_ff` instead of `always @`, and named states of an enum.
// Everything here is read both by the studio and by Gowin EIDE with SystemVerilog switched on.

/** An example whose source lives in top.sv, which the server reads as SystemVerilog. */
function svExample(
  id: string,
  title: string,
  description: string,
  source: string,
  pins: ExamplePin[],
  category: ExampleCategory = 'logic',
) {
  return learningExample(id, title, description, source, pins, category, 'top.sv');
}

const enable: ExamplePin = ['enable', 87, 'Кнопка S2: разрешает счёт, пока нажата.'];

export const svExamples = [
  svExample(
    'sv-button',
    t('Кнопка → LED на SystemVerilog'),
    t('Та же связь входа с выходом, записанная на SystemVerilog.'),
    `// SystemVerilog: вход и выход объявлены через logic, а связь та же, что на Verilog.
// Пока кнопка отпущена, LED0 светится; нажатие гасит его. Памяти и такта нет.
// Кнопка даёт 1 при нажатии, а LED светится при 0.
// В виртуальной плате выберите полярность LED «Активный 0».
module top (
    input  logic button,
    output logic led_n
);
    assign led_n = ~button;
endmodule
`,
    [
      ['button', 87, 'Кнопка S2: нажата = 1, отпущена = 0.'],
      ['led_n', 15, 'LED0: 0 включает свет, 1 выключает.'],
    ],
  ),
  svExample(
    'sv-counter',
    t('Счётчик на SystemVerilog'),
    t('Регистр в always_ff: счёт растёт, пока нажата кнопка.'),
    `// Четырёхбитный счётчик на SystemVerilog. Регистр описан в always_ff; то, чему блок не
// присваивает, хранит прежнее значение само — отдельная ветка для паузы не нужна.
// enable = 1 (кнопка нажата): счёт растёт. Отпущена — стоит. reset = 1 обнуляет счётчик.
// Делитель замедляет счёт: одно деление — четыре миллиона тактов генератора.
module top (
    input  logic clk,
    input  logic reset,
    input  logic enable,
    output logic [5:0] led_n
);
    logic [22:0] divider;
    logic [3:0]  count;

    always_ff @(posedge clk) begin
        if (reset) begin
            divider <= '0;
            count   <= '0;
        end else if (divider == 23'd4_999_999) begin
            divider <= '0;
            if (enable) count <= count + 4'd1;
        end else begin
            divider <= divider + 23'd1;
        end
    end

    // Инвертор: LED платы включаются нулём.
    assign led_n = {2'b11, ~count};
endmodule
`,
    [clockPin, resetPin, enable, ...ledPins()],
    'memory',
  ),
  svExample(
    'sv-traffic',
    t('Светофор на SystemVerilog'),
    t('Три состояния названы в enum, переходы — в двух блоках always.'),
    `// Учебный светофор на SystemVerilog: состояния названы, а не закодированы числами.
// state_t — тип из трёх значений; unique case говорит, что варианты не пересекаются.
// Первый always_comb решает, какое состояние будет следующим; always_ff его запоминает.
// reset = 1 возвращает светофор в красный. Делитель растягивает такт до заметного глазу.
module top (
    input  logic clk,
    input  logic reset,
    output logic [5:0] led_n
);
    typedef enum logic [1:0] { RED, GREEN, YELLOW } state_t;
    state_t state, next;
    logic [22:0] divider;

    always_comb begin
        unique case (state)
            RED:    next = GREEN;
            GREEN:  next = YELLOW;
            default: next = RED;
        endcase
    end

    always_ff @(posedge clk) begin
        if (reset) begin
            state   <= RED;
            divider <= '0;
        end else if (divider == 23'd4_999_999) begin
            state   <= next;
            divider <= '0;
        end else begin
            divider <= divider + 23'd1;
        end
    end

    always_comb begin
        led_n = '1;
        unique case (state)
            RED:    led_n[0] = 1'b0;
            GREEN:  led_n[1] = 1'b0;
            default: led_n[2] = 1'b0;
        endcase
    end
endmodule
`,
    [clockPin, resetPin, ...ledPins()],
    'systems',
  ),
];
