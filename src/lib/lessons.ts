import { t } from './i18n';
import type { Project, SimulationConfig } from '../../shared/types';
import type { VcdTrace } from './vcd';
import { topSignal } from './virtual-board';
import { valueAt } from './waveform';

export interface LessonCase {
  title: string;
  cycle: number;
  timeNs?: number;
  inputs: Record<string, string>;
  expected: string;
}
export interface Lesson {
  id: string;
  number: string;
  title: string;
  description: string;
  concept: string;
  minutes: number;
  level: string;
  question: string;
  choices: string[];
  answer: number;
  explanation: string;
  objective: string;
  hint: string;
  output: string;
  cases: LessonCase[];
  project: Project;
  config: SimulationConfig;
}
export interface LessonVerdict {
  title: string;
  inputs: Record<string, string>;
  expected: string;
  actual: string;
  passed: boolean;
}

const baseConfig: SimulationConfig = {
  clock: null,
  reset: null,
  resetActiveLow: false,
  resetCycles: 0,
  cycles: 10,
  periodNs: 10,
  inputs: {},
};
function project(name: string, content: string): Project {
  return { name, top: 'top', board: 'tangnano20k', files: [{ name: 'top.v', content }] };
}
export function combinationalCases(
  inputs: Record<string, string>[],
  expected: string[],
): LessonCase[] {
  return inputs.map((values, cycle) => ({
    title: t('Случай {n}', { n: cycle + 1 }),
    cycle,
    inputs: values,
    expected: expected[cycle],
  }));
}
export function config(cases: LessonCase[]): SimulationConfig {
  return {
    ...baseConfig,
    cycles: cases.length + 1,
    inputs: cases[0]?.inputs ?? {},
    stimuli: cases.map((item) => ({ cycle: item.cycle, inputs: item.inputs })),
  };
}
const notCases = combinationalCases([{ a: '0' }, { a: '1' }], ['1', '0']);
const andCases = combinationalCases(
  [
    { a: '0', b: '0' },
    { a: '0', b: '1' },
    { a: '1', b: '0' },
    { a: '1', b: '1' },
  ],
  ['0', '0', '0', '1'],
);
const muxInputs = Array.from({ length: 8 }, (_, value) => ({
  a: String(value & 1),
  b: String((value >> 1) & 1),
  select: String((value >> 2) & 1),
}));
const muxCases = combinationalCases(
  muxInputs,
  muxInputs.map((input) => (input.select === '1' ? input.b : input.a)),
);
const counterCases: LessonCase[] = [
  { title: t('Сброс · такт 0'), cycle: 0, inputs: { reset: '1', enable: '1' }, expected: '0000' },
  { title: t('Сброс · такт 1'), cycle: 1, inputs: { reset: '1', enable: '1' }, expected: '0000' },
  { title: t('Первый шаг'), cycle: 2, inputs: { reset: '0', enable: '1' }, expected: '0001' },
  { title: t('Второй шаг'), cycle: 3, inputs: { reset: '0', enable: '1' }, expected: '0010' },
  { title: t('Пауза'), cycle: 4, inputs: { reset: '0', enable: '0' }, expected: '0010' },
  {
    title: t('Ещё один такт паузы'),
    cycle: 5,
    inputs: { reset: '0', enable: '0' },
    expected: '0010',
  },
  { title: t('Продолжение'), cycle: 6, inputs: { reset: '0', enable: '1' }, expected: '0011' },
  { title: t('Следующий шаг'), cycle: 7, inputs: { reset: '0', enable: '1' }, expected: '0100' },
];

export const lessons: Lesson[] = [
  {
    id: 'not',
    number: '01',
    title: t('Наоборот'),
    description: t('Один переключатель, один светодиод. Заставьте их работать противоположно.'),
    concept: t('НЕ · инвертор'),
    minutes: 5,
    level: t('Первый шаг'),
    question: t('Переключатель a поднят: a = 1. Чему равен выход инвертора?'),
    choices: ['y = 0', 'y = 1', t('Зависит от тактового сигнала')],
    answer: 0,
    explanation: t('Инвертор меняет уровень на противоположный: 0 превращается в 1, а 1 — в 0.'),
    objective: t(
      'Опишите устройство, у которого y = 1 при a = 0 и y = 0 при a = 1. Замените выражение справа от assign.',
    ),
    hint: t(
      'В Verilog побитовое НЕ обозначается символом ~. Запись assign непрерывно связывает выход с выражением.',
    ),
    output: 'y',
    cases: notCases,
    config: config(notCases),
    project: project(
      'school-01-not',
      `// ${t('Задание 01: инвертор')}\n// ${t("Замените 1'b0 на выражение для противоположного уровня.")}\nmodule top (\n    input wire a,\n    output wire y\n);\n    assign y = 1'b0; // TODO\nendmodule\n`,
    ),
  },
  {
    id: 'and',
    number: '02',
    title: t('Два условия'),
    description: t('Свет горит, только когда включены оба переключателя.'),
    concept: t('И · таблица истинности'),
    minutes: 7,
    level: t('Логические элементы'),
    question: t('У элемента И входы a = 1 и b = 0. Загорится ли светодиод?'),
    choices: [t('Нет, y = 0'), t('Да, y = 1'), t('Светодиод будет мигать')],
    answer: 0,
    explanation: t(
      'Для И нужны оба условия одновременно. Если хотя бы один вход равен 0, выход тоже равен 0.',
    ),
    objective: t(
      'Светодиод y должен гореть только при a = 1 и b = 1. Проверьте все четыре сочетания входов.',
    ),
    hint: t(
      'Побитовое И в Verilog — &. Два входа по одному биту дают четыре строки таблицы истинности.',
    ),
    output: 'y',
    cases: andCases,
    config: config(andCases),
    project: project(
      'school-02-and',
      `// ${t('Задание 02: светодиод горит при двух включённых входах')}\nmodule top (\n    input wire a,\n    input wire b,\n    output wire y\n);\n    assign y = 1'b0; // ${t('TODO: объедините a и b')}\nendmodule\n`,
    ),
  },
  {
    id: 'mux',
    number: '03',
    title: t('Выбери сигнал'),
    description: t('Один управляющий вход выбирает, какой переключатель связан со светодиодом.'),
    concept: t('MUX · выбор данных'),
    minutes: 10,
    level: t('Комбинационная схема'),
    question: t('select = 1, a = 0, b = 1. Какой уровень должен попасть на y?'),
    choices: [
      t('1, потому что выбран b'),
      t('0, потому что выбран a'),
      t('0, потому что a и b различаются'),
    ],
    answer: 0,
    explanation: t('Управляющий вход select выбирает источник: при 0 берём a, при 1 берём b.'),
    objective: t(
      'При select = 0 выход y повторяет a. При select = 1 выход y повторяет b. Пройдите все восемь сочетаний.',
    ),
    hint: t(
      'Условное выражение выглядит так: условие ? значение_если_1 : значение_если_0. В RTL появится мультиплексор.',
    ),
    output: 'y',
    cases: muxCases,
    config: config(muxCases),
    project: project(
      'school-03-mux',
      `// ${t('Задание 03: select выбирает a или b')}\nmodule top (\n    input wire a,\n    input wire b,\n    input wire select,\n    output wire y\n);\n    assign y = 1'b0; // TODO\nendmodule\n`,
    ),
  },
  {
    id: 'counter',
    number: '04',
    title: t('Считай такты'),
    description: t('Добавьте память: счётчик с паузой и синхронным сбросом.'),
    concept: t('Регистр · фронт clock'),
    minutes: 15,
    level: t('Последовательная схема'),
    question: t('enable = 0, reset = 0. Что произойдёт со счётчиком на следующем фронте clk?'),
    choices: [t('Он сохранит значение'), t('Он увеличится на один'), t('Он сбросится в ноль')],
    answer: 0,
    explanation: t(
      'Регистр хранит прошлое значение. Когда enable равен 0, нового присваивания нет, и счётчик остаётся прежним.',
    ),
    objective: t(
      'На положительном фронте clk: reset сбрасывает count в 0; иначе enable разрешает прибавить 1. При enable = 0 сохраняйте count. Сброс важнее разрешения.',
    ),
    hint: t(
      "Для регистра используйте always @(posedge clk) и неблокирующее присваивание <=. Прибавление единицы: count + 4'd1.",
    ),
    output: 'count',
    cases: counterCases,
    config: {
      ...baseConfig,
      clock: 'clk',
      reset: 'reset',
      resetCycles: 2,
      cycles: 9,
      inputs: { enable: '1' },
      stimuli: [
        { cycle: 4, inputs: { enable: '0' } },
        { cycle: 6, inputs: { enable: '1' } },
      ],
    },
    project: project(
      'school-04-counter',
      `// ${t('Задание 04: счётчик с паузой')}\nmodule top (\n    input wire clk,\n    input wire reset,\n    input wire enable,\n    output reg [3:0] count\n);\n    always @(posedge clk) begin\n        if (reset)\n            count <= 4'd0;\n        else if (enable)\n            count <= count; // ${t('TODO: прибавьте единицу')}\n    end\nendmodule\n`,
    ),
  },
];

/**
 * The output ports a lesson compares, the most significant bit first: a name alone,
 * or several in braces, as `{valid, data}`.
 */
export function lessonOutputs(output: string): string[] {
  return output.startsWith('{')
    ? output
        .slice(1, -1)
        .split(',')
        .map((name) => name.trim())
    : [output];
}

/** Sample at an explicit time when given, or after the positive edge of the specified cycle. */
export function checkLessonTrace(
  lesson: Pick<Lesson, 'output' | 'cases' | 'config'>,
  trace: VcdTrace,
  ports: Record<string, import('../../shared/types').YosysPort>,
): LessonVerdict[] {
  const parts = lessonOutputs(lesson.output).map((name) => {
    const port = Object.hasOwn(ports, name) ? ports[name] : undefined;
    return { port, signal: port?.direction === 'output' ? topSignal(trace, name) : undefined };
  });
  const whole = parts.every(
    ({ port, signal }) => port && signal && port.bits.length === signal.width,
  );
  const width = parts.reduce((sum, { signal }) => sum + (signal?.width ?? 0), 0);
  return lesson.cases.map((item) => {
    const timeNs = item.timeNs ?? (item.cycle + 0.75) * lesson.config.periodNs;
    const sample = (timeNs * 1e6) / trace.timescaleFs;
    const inRange = sample <= trace.endTime;
    const actual =
      whole && inRange
        ? parts.map(({ signal }) => valueAt(signal!, sample)).join('')
        : t('нет сигнала');
    const expected = whole ? item.expected.padStart(width, '0') : item.expected;
    return {
      title: item.title,
      inputs: item.inputs,
      expected: item.expected,
      actual,
      passed: !!whole && width === item.expected.length && actual === expected,
    };
  });
}
