// The SystemVerilog form of the guided course. What a rule derives (`logic`, `always_ff`,
// `always_comb`, the name of the language) is not written here: this file holds the steps whose
// meaning changes — the texts that explain `reg`, `wire` or `always @`, the practices whose
// starter is written the SystemVerilog way, the automaton that gets an `enum`.
import { proseInSystemVerilog, toSystemVerilog } from './systemverilog';
import type { Hdl } from './hdl';
import type { Lesson } from './lessons';
import {
  courseLevels,
  type CourseLevel,
  type CourseQuiz,
  type CourseStep,
  type GuidedLesson,
} from './learning-course';
import { t } from './i18n';

/** A step as it is written in SystemVerilog; what is left out is taken from the Verilog step. */
export interface StepTwin {
  title?: string;
  text?: string;
  /** The listing of the step. */
  code?: string;
  /** The question and its options, in the order of the Verilog ones: the answer stays. */
  quiz?: { question?: string; options?: string[]; feedback?: string[] };
}

/** What of the lesson's own exercise is said differently in SystemVerilog. */
export interface ExerciseTwin {
  title?: string;
  description?: string;
  /** The line under the diagram: what to name in the code. */
  concept?: string;
  question?: string;
  choices?: string[];
  explanation?: string;
  objective?: string;
  hint?: string;
  /** The starter of the practice: a whole file, with the same ports and the same TODOs. */
  source?: string;
}

export interface GuidedTwin {
  title?: string;
  summary?: string;
  /** By the id of the step. */
  steps?: Record<string, StepTwin>;
  exercise?: ExerciseTwin;
  hints?: string[];
}

/** The levels whose name names the language, by id: what they are called in SystemVerilog. */
export const levelTwins: Record<string, string> = {
  verilog0: t('Б. SystemVerilog с нуля'),
};

/** What is said differently in the guided course, by the id of the lesson. */
export const guidedTwins: Record<string, GuidedTwin> = {
  'v-module': {
    steps: {
      what: {
        text: t(
          'Схему на SystemVerilog описывают по частям. Каждая часть — модуль: коробка с входами слева и выходами справа. SystemVerilog — это язык, на котором описывают цифровые схемы. Это не программа, которая выполняется по строчкам, а описание деталей и соединений, скорее чертёж.',
        ),
      },
    },
  },
  'v-always': {
    summary: t('always_ff @(posedge clk), logic и стрелка <=.'),
    exercise: { concept: t('always_ff @(posedge clk) · logic · <=') },
    steps: {
      reg: {
        text: t(
          'Ячейку, которая запоминает бит, описывают так: `logic q;` объявляет переменную, которая хранит значение, а `always_ff @(posedge clk)` говорит, что внутри — действия по положительному фронту. Знак <= читается «запомни». Такую ячейку называют триггером; несколько триггеров рядом — регистр.',
        ),
      },
    },
  },
  'v-case': {
    exercise: { concept: t('always_comb · case · default') },
    steps: {
      case: {
        text: t(
          'Блок `always_comb` описывает схему без памяти: он выполняется заново при любом изменении входов. Внутри пользуются знаком =. Такая схема называется комбинационной: выход зависит только от входов прямо сейчас. Дешифратор, превращающий число в «включи одну линию», удобно записывать через case.',
        ),
      },
    },
  },
  'v-errors': {
    steps: {
      // The messages of the simulator are quotes: they stay as the tool prints them.
      unknown: {
        code: "assign y = ~b;\n\nerror: Unable to bind wire/reg/memory\n       `b' in `top'",
      },
      wire: {
        text: t(
          "Внутри тактового блока пишут в переменные (`logic`). Если сигнал объявлен как провод `wire`, писать в него из блока нельзя: у провода может быть только один непрерывный источник. Симулятор пишет: `error: 'y' is not a valid l-value for a procedural assignment` — «в y нельзя присваивать внутри блока». Исправление: объяви выход как `output logic`.",
        ),
        code: "always_ff @(posedge clk) y <= a;\n\nerror: 'y' is not a valid l-value for a\n       procedural assignment.\n       'y' is declared here as a wire.",
      },
    },
  },
  ports: {
    summary: t('module, input, output, logic и assign.'),
    hints: [
      t('Посмотри имена входа и выхода в скобках после top.'),
      t('logic — объявление сигнала. assign led_n = выражение; задаёт его источник.'),
      t('Замените константу: assign led_n = button;'),
    ],
    steps: {
      'port-quiz': {
        quiz: {
          question: t(
            'В module top(input logic a, output logic y) какой сигнал получает блок извне?',
          ),
          options: ['a', 'y', 'logic'],
          feedback: [
            t('Верно: input a — вход блока.'),
            t('y объявлен как output: блок выдаёт этот сигнал наружу.'),
            t('logic — тип сигнала, а не имя.'),
          ],
        },
      },
    },
    exercise: {
      question: t('Что объявляет `input logic button`?'),
      explanation: t('input задаёт направление порта; logic задаёт тип сигнала.'),
    },
  },
  decoder: {
    exercise: { concept: t('case · always_comb · полное присваивание') },
    steps: {
      case: {
        text: t(
          'case сравнивает code с перечисленными значениями. Блок `always_comb` пересчитывает выход при изменении любого используемого входа. Внутри него используем =. Выход объявлен как `output logic`, потому что в него пишет always_comb; фронтового регистра здесь не возникает.',
        ),
      },
    },
  },
  register: {
    steps: {
      edge: {
        text: t(
          'Регистр хранит значение между тактами. Блок `always_ff @(posedge clk)` описывает изменение на переходе clk из 0 в 1. Переменная q объявлена как logic, и именно фронтовый блок в этом примере создаёт память. Само по себе слово logic память не гарантирует: присваивание из always_comb дало бы схему без памяти.',
        ),
      },
    },
  },
  'traffic-fsm': {
    steps: {
      state: {
        text: t(
          'Автомат состояний (FSM) хранит состояние и выбирает следующее. У светофора три фазы: RED, GREEN, YELLOW. Тип состояний задаёт `typedef enum` — перечисление с этими именами, и в коде остаются имена, а не числа. Переменная state — память фазы.',
        ),
        code: 'typedef enum logic [1:0] {\n    RED, GREEN, YELLOW\n} state_t;\nstate_t state;',
      },
      'fsm-quiz': {
        quiz: {
          options: [t('state — текущая фаза'), t('Тип state_t'), t('Каждая строка assign')],
          feedback: [
            t('Верно. По сохранённой фазе выбирается следующий переход.'),
            t(
              'Тип задаёт имена состояний, сам он не хранит значение. Память — переменная состояния.',
            ),
            t('Непрерывное присваивание не хранит историю. Здесь память нужна для состояния.'),
          ],
        },
      },
    },
    exercise: {
      source: `// Учебный светофор: один переход на один такт симуляции.
// Это логические лампы; прямое подключение к активным низким LED потребует инвертора.
module top (
    input logic clk,
    input logic reset,
    input logic enable,
    output logic [2:0] lights
);
    typedef enum logic [1:0] {
        RED, GREEN, YELLOW
    } state_t;
    state_t state;
    always_ff @(posedge clk) begin
        if (reset) state <= RED;
        else if (enable) begin
            case (state)
                RED: state <= GREEN;
                GREEN: state <= GREEN; // TODO: какой цвет следующий?
                YELLOW: state <= RED;
                default: state <= RED;
            endcase
        end
    end
    always_comb begin
        case (state)
            RED: lights = 3'b001;
            GREEN: lights = 3'b100;
            YELLOW: lights = 3'b010;
            default: lights = 3'b001;
        endcase
    end
endmodule
`,
    },
  },
};

const words = (text: string) => proseInSystemVerilog(text);

function quizInHdl(quiz: CourseQuiz, twin: StepTwin['quiz']): CourseQuiz {
  return {
    question: twin?.question ?? words(quiz.question),
    options: quiz.options.map((option, at) => ({
      ...option,
      label: twin?.options?.[at] ?? words(option.label),
      feedback: twin?.feedback?.[at] ?? words(option.feedback),
    })),
    correctOptionId: quiz.correctOptionId,
  };
}

/** The step in the language: its twin where it has one, the rule everywhere else. */
export function stepInHdl(step: CourseStep, twin: StepTwin | undefined, hdl: Hdl): CourseStep {
  if (hdl === 'verilog') return step;
  return {
    ...step,
    title: twin?.title ?? step.title,
    text: twin?.text ?? words(step.text),
    code: step.code === undefined ? undefined : (twin?.code ?? toSystemVerilog(step.code)),
    quiz: step.quiz ? quizInHdl(step.quiz, twin?.quiz) : undefined,
  };
}

/** The exercise of a lesson in the language: the same checks, a file `top.sv`. */
export function lessonInHdl(exercise: Lesson, hdl: Hdl, twin?: ExerciseTwin): Lesson {
  if (hdl === 'verilog') return exercise;
  const [top, ...rest] = exercise.project.files;
  return {
    ...exercise,
    title: twin?.title ?? words(exercise.title),
    description: twin?.description ?? words(exercise.description),
    concept: twin?.concept ?? words(exercise.concept),
    question: twin?.question ?? words(exercise.question),
    choices: twin?.choices ?? exercise.choices.map(words),
    explanation: twin?.explanation ?? words(exercise.explanation),
    objective: twin?.objective ?? words(exercise.objective),
    hint: twin?.hint ?? words(exercise.hint),
    cases: exercise.cases.map((item) => ({ ...item, title: words(item.title) })),
    project: {
      ...exercise.project,
      files: [
        { ...top, name: 'top.sv', content: twin?.source ?? toSystemVerilog(top.content) },
        ...rest,
      ],
    },
  };
}

export function guidedLessonInHdl(lesson: GuidedLesson, hdl: Hdl): GuidedLesson {
  if (hdl === 'verilog') return lesson;
  const own = guidedTwins[lesson.id];
  return {
    ...lesson,
    title: own?.title ?? lesson.title,
    summary: own?.summary ?? words(lesson.summary),
    steps: lesson.steps.map((step) => stepInHdl(step, own?.steps?.[step.id], hdl)),
    exercise: lesson.exercise ? lessonInHdl(lesson.exercise, hdl, own?.exercise) : null,
    hints: own?.hints ?? lesson.hints.map(words),
  };
}

/** The levels of the course as they are called in the language. */
export function courseLevelsInHdl(hdl: Hdl): CourseLevel[] {
  if (hdl === 'verilog') return courseLevels;
  return courseLevels.map((level) => ({
    ...level,
    title: levelTwins[level.id] ?? words(level.title),
    description: words(level.description),
  }));
}
