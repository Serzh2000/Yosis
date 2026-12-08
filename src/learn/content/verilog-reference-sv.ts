// The reference of the Verilog book as it reads in SystemVerilog: the pages that speak of the
// language take a twin, and one page tells what SystemVerilog adds. The pages of the board and of
// the file of pin assignments are the same in both languages and are not mentioned here.
import type { PageDef, PageTwin } from './schema';
import { t } from '../../lib/i18n';

/** By the id of a page of `verilog-reference.ts`. */
export const referenceTwins: Record<string, PageTwin> = {
  'ref-verilog': {
    title: t('Шпаргалка по SystemVerilog'),
    blocks: {
      1: {
        kind: 'text',
        md: t(
          '**Тип сигнала.** `logic` — и соединение, и переменная: где что, инструмент видит по коду. Явный `wire` нужен редко — например, шине с несколькими источниками.\n\n' +
            "**Числа.** `4'b1010` — четыре бита, `6'd42` — сорок два в шести битах, `8'hFF` — шестнадцатеричное, `'0` и `'1` — все нули и все единицы.\n\n" +
            '**Шина.** `{a, b}` склеивает биты, `{4{a}}` повторяет бит четыре раза, `bus[3:1]` выбирает три бита.',
        ),
      },
    },
  },
  'ref-always': {
    title: t('Блоки always: три назначения'),
    blocks: {
      1: {
        kind: 'text',
        md: t(
          'Блок называет назначение: `always_comb` — логика без памяти (внутри пишут `=`), `always_ff` — регистры (внутри пишут `<=`), `always_latch` — явная защёлка. В `case` нужен `default`, а в `if` — `else` или значение до `if`, иначе обещание `always_comb` нарушено: инструмент не даст собрать схему со спрятанной памятью.',
        ),
      },
    },
  },
  'ref-mistakes': {
    blocks: {
      0: {
        kind: 'text',
        md: t(
          '- **Забыл объявить сигнал.** Фронтенд пишет про неизвестный идентификатор. Объяви `logic` рядом с остальными.\n' +
            '- **Ширины не совпадают.** Выход на четыре бита, а на входе один бит: лишние биты получат нули, и схема сделает не то. Проверь ширину шин.\n' +
            '- **Нарушено обещание always_comb.** На каком-то пути выход не получает значения — получилась защёлка. Дай значение по умолчанию или напиши `always_latch`, если защёлка нужна нарочно.\n' +
            '- **Два источника на один сигнал.** В одну переменную `logic` пишут из двух блоков. Оставь один.\n' +
            '- **В симуляции работает, на плате нет.** Проверь назначение выводов: без него сигнал никуда не уходит.\n' +
            '- **Светодиод как будто не мигает.** Такт 27 МГц слишком быстрый: нужен делитель частоты.\n' +
            '- **Кнопка срабатывает несколько раз.** Дребезг контактов: нужен счётчик стабильности или синхронизатор.',
        ),
      },
    },
  },
};

/** Pages of the reference that both languages have. */
export const referencePages: PageDef[] = [
  {
    id: 'ref-sv',
    title: t('SystemVerilog: второй язык'),
    // The page speaks about both languages; the rule of the SystemVerilog form leaves it as it is.
    svComplete: true,
    blocks: [
      {
        kind: 'text',
        md: t(
          'Verilog-2001 — часть большего языка, SystemVerilog. Плата принимает оба: в Gowin EIDE включите Project → Configuration → Synthesize → Verilog Language → System Verilog 2017 (в Tcl это `set_option -verilog_std sysv2017`). Студия тоже читает оба: файл `.v` — как Verilog, файл `.sv` — как SystemVerilog, полным фронтендом. В учебнике язык переключается кнопкой Verilog | SystemVerilog.',
        ),
      },
      {
        kind: 'text',
        md: t(
          '- **`logic`** — один тип вместо `wire` и `reg`.\n' +
            "- **`'0` и `'1`** — литералы без ширины: все нули, все единицы.\n" +
            '- **`always_comb`, `always_ff`, `always_latch`** — блок по назначению, и обещание проверяется при сборке.\n' +
            '- **`typedef enum`** — состояния автомата с именами.\n' +
            '- **`unique case` и `priority if`** — обещание, что варианты не пересекаются.\n' +
            '- **`struct packed`** — шина с полями по именам.\n' +
            '- **Функции с `return` и `foreach`** — вычисление и цикл по битам.\n' +
            '- **`interface` с `modport`** — пучок проводов между модулями.',
        ),
      },
      {
        kind: 'code',
        language: 'verilog',
        code: t(
          '// состояния с именами вместо кодов\n' +
            'typedef enum logic [1:0] {\n' +
            '    RED, GREEN, YELLOW\n' +
            '} state_t;\n' +
            '\n' +
            'state_t state, next;\n' +
            '\n' +
            'always_comb begin\n' +
            '    unique case (state)\n' +
            '        RED:    next = GREEN;\n' +
            '        GREEN:  next = YELLOW;\n' +
            '        default: next = RED;\n' +
            '    endcase\n' +
            'end',
        ),
      },
      {
        kind: 'text',
        md: t(
          'Чего студия пока не читает в файлах `.sv`: `do…while` (обычный `while` работает), методы значений enum (`.next()`, `.name()`), `bind` и параллельные `assert`. Классы и `assert` — инструменты проверки, а не схем: для схемы они и не нужны. Всё из списка выше собирается и в студии, и настоящим GowinSynthesis.',
        ),
      },
    ],
  },
];
