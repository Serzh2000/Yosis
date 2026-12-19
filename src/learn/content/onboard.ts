// The «on the board» step of a lesson: the same few lines of the lesson, now with real buttons and
// LEDs. The learner picks the pins (what Gowin's Chip Planner does), takes the project to the
// studio and loads it. What should be seen is worked out from the code and the board, so the
// surprises of the hardware (an LED lights on 0) are told honestly for either board.
import { boards, tangIoType } from '../../../shared/boards';
import type { Project } from '../../../shared/types';
import { t } from '../../lib/i18n';
import type { BookDef } from './schema';

export type OnBoardId = 'tangnano20k' | 'tangnano9k';
export const onBoardIds: OnBoardId[] = ['tangnano20k', 'tangnano9k'];

export interface OnBoardSpec {
  /** What the learner is about to see and why it matters, one or two sentences. */
  intro: string;
  /** Buttons the module reads, by port name. */
  inputs: string[];
  /** The body of `assign led = …;`. */
  expression: string;
  /** The same expression as a function of the levels on the input pins. */
  level: (inputs: number[]) => number;
  /** Said after the learner has looked at the board: why it behaved so. */
  why: string;
  /** What to try next, in the studio. */
  next: string;
}

export const onBoardSpecs: Record<string, OnBoardSpec> = {
  'v-assign': {
    intro: t('Соединим кнопку со светодиодом одним проводом. Как думаешь, что будет на плате?'),
    inputs: ['s1'],
    expression: 's1',
    level: ([s1]) => s1!,
    why: t(
      'Светодиод на плате горит, когда на его выводе 0. Провод честно передаёт уровень кнопки, а светодиод понимает его «наоборот», если нажатая кнопка даёт 1.',
    ),
    next: t(
      'Сделай так, чтобы светодиод горел только при нажатой кнопке. Понадобится инвертор `~`.',
    ),
  },
  'v-operators': {
    intro: t('Две кнопки и элемент И. Светодиод должен загореться, когда нажаты обе? Проверим.'),
    inputs: ['s1', 's2'],
    expression: 's1 & s2',
    level: ([s1, s2]) => s1! & s2!,
    why: t(
      'Плата ничего не знает про «горит» и «не горит»: есть только уровни на выводах. Чтобы 1 в твоей логике зажигала светодиод, перед выводом нужен инвертор.',
    ),
    next: t('Допиши инвертор так, чтобы светодиод горел ровно тогда, когда нажаты обе кнопки.'),
  },
  'nor-gate': {
    intro: t('ИЛИ-НЕ на двух кнопках. Инверсий здесь окажется две: в элементе и в светодиоде.'),
    inputs: ['s1', 's2'],
    expression: '~(s1 | s2)',
    level: ([s1, s2]) => (s1! | s2!) ^ 1,
    why: t(
      'Инверсия в элементе и инверсия светодиода отменяют друг друга: на глаз получается обычное ИЛИ.',
    ),
    next: t('Убери `~` из кода и посмотри, что изменится на плате.'),
  },
};

/** What the LED does for every way of holding the buttons. */
export function onBoardTable(spec: OnBoardSpec, board: OnBoardId) {
  const activeLow = boards[board].buttonsActiveLow;
  return Array.from({ length: 1 << spec.inputs.length }, (_, row) => {
    const pressed = spec.inputs.map((_, at) => Boolean(row & (1 << at)));
    const levels = pressed.map((down) => Number(down !== activeLow));
    // The LEDs of both boards light on 0.
    return { pressed, lit: spec.level(levels) === 0 };
  });
}

export const onBoardPorts = (spec: OnBoardSpec) => [...spec.inputs, 'led'];

export interface PinChoice {
  pin: string;
  kind: 'button' | 'led';
  label: string;
}
export function onBoardPins(board: OnBoardId): PinChoice[] {
  const { buttons, leds } = boards[board];
  return [
    ...buttons.map((pin, at) => ({
      pin,
      kind: 'button' as const,
      label: t('{pin} — кнопка S{n}', { pin, n: at + 1 }),
    })),
    ...leds.map((pin, at) => ({
      pin,
      kind: 'led' as const,
      label: t('{pin} — светодиод LED{n}', { pin, n: at }),
    })),
  ];
}

/** What is wrong with the chosen pins, or nothing when the project can be built. */
export function onBoardProblem(
  spec: OnBoardSpec,
  board: OnBoardId,
  chosen: Record<string, string>,
): string | null {
  const pins = onBoardPins(board);
  const used = new Set<string>();
  for (const port of onBoardPorts(spec)) {
    const pin = pins.find((item) => item.pin === chosen[port]);
    if (!pin) return t('Выбери вывод для {port}.', { port });
    if (port === 'led' && pin.kind !== 'led')
      return t('{port} — это выход: ему нужен вывод светодиода.', { port });
    if (port !== 'led' && pin.kind !== 'button')
      return t('{port} — это вход: ему нужен вывод кнопки.', { port });
    if (used.has(pin.pin)) return t('Один вывод нельзя отдать двум сигналам.');
    used.add(pin.pin);
  }
  return null;
}

export function onBoardCode(spec: OnBoardSpec): string {
  const ports = [...spec.inputs.map((name) => `input wire ${name}`), 'output wire led'];
  return `module top (\n    ${ports.join(',\n    ')}\n);\n    assign led = ${spec.expression};\nendmodule\n`;
}

/** A `.cst` for the signals of a project: what Gowin's Chip Planner writes. */
export function boardConstraints(
  board: OnBoardId,
  pins: { signal: string; pin: string; pull?: 'UP' | 'DOWN' }[],
): string {
  return pins
    .map(
      ({ signal, pin, pull }) =>
        `IO_LOC "${signal}" ${pin};\nIO_PORT "${signal}" IO_TYPE=${tangIoType(board, pin)}${pull ? ` PULL_MODE=${pull}` : ''};\n`,
    )
    .join('');
}

/** The pin file of the learner's own choice. */
export function onBoardConstraints(
  spec: OnBoardSpec,
  board: OnBoardId,
  chosen: Record<string, string>,
): string {
  const pull = boards[board].buttonsActiveLow ? 'UP' : 'DOWN';
  return boardConstraints(
    board,
    onBoardPorts(spec).map((port) => ({
      signal: port,
      pin: chosen[port] ?? '',
      ...(port === 'led' ? {} : { pull: pull as 'UP' | 'DOWN' }),
    })),
  );
}

export function onBoardProject(
  spec: OnBoardSpec,
  board: OnBoardId,
  chosen: Record<string, string>,
  name: string,
): Project {
  return {
    name,
    top: 'top',
    board,
    files: [
      { name: 'top.v', content: onBoardCode(spec) },
      { name: 'board.cst', content: onBoardConstraints(spec, board, chosen) },
    ],
  };
}

/** Puts the step at the end of the last page of each lesson that has one. */
export function withOnBoard(book: BookDef): BookDef {
  return {
    ...book,
    chapters: book.chapters.map((chapter) => ({
      ...chapter,
      lessons: chapter.lessons.map((lesson) => {
        if (!Object.hasOwn(onBoardSpecs, lesson.id)) return lesson;
        const last = lesson.pages.length - 1;
        return {
          ...lesson,
          pages: lesson.pages.map((page, at) =>
            at === last
              ? {
                  ...page,
                  blocks: [
                    ...page.blocks,
                    { kind: 'onboard' as const, lessonId: lesson.id, title: lesson.title },
                  ],
                }
              : page,
          ),
        };
      }),
    })),
  };
}
