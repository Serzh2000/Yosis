// The authored lessons of both books. Each file below belongs to one author (a person or a
// session) and holds a list of descriptions; this file only gathers them. Add a file here, never
// edit another author's.
import type { ChapterDef, LessonDef } from '../schema';
import { benchLesson, schematicLesson, verilogLesson, type ChapterInfo } from './build';
import type { BenchLessonSpec, SchematicLessonSpec, VerilogLessonSpec } from './types';
import { specs as benchSchematic } from './bench-schematic';
import { specs as benchVerilog } from './bench-verilog';
import { specs as schematicA } from './schematic-a';
import { specs as schematicB } from './schematic-b';
import { specs as schematicC } from './schematic-c';
import { specs as schematicD } from './schematic-d';
import { specs as schematicE } from './schematic-e';
import { specs as schematicF } from './schematic-f';
import { specs as schematicG } from './schematic-g';
import { specs as schematicH } from './schematic-h';
import { specs as schematicI } from './schematic-i';
import { specs as schematicJ } from './schematic-j';
import { specs as schematicK } from './schematic-k';
import { specs as verilogA } from './verilog-a';
import { specs as verilogB } from './verilog-b';
import { specs as verilogC } from './verilog-c';
import { specs as verilogD } from './verilog-d';
import { specs as verilogE } from './verilog-e';
import { specs as verilogF } from './verilog-f';
import { specs as verilogG } from './verilog-g';
import { specs as verilogH } from './verilog-h';
import { specs as verilogI } from './verilog-i';
import { specs as verilogJ } from './verilog-j';
import { specs as verilogK } from './verilog-k';
import { specs as verilogL } from './verilog-l';
import { specs as verilogM } from './verilog-m';
import { specs as verilogN } from './verilog-n';
import { svTwins } from './verilog-sv';
import { t } from '../../../lib/i18n';

/**
 * Chapters the authored lessons of the Verilog book go into, in reading order. They come after the
 * chapters of the guided course that the book already has.
 */
export const verilogChapters: ChapterInfo[] = [
  { id: 'comb', title: t('Ж. Комбинационная логика') },
  { id: 'arith', title: t('З. Арифметика и сравнение') },
  { id: 'seq', title: t('И. Память и такт') },
  { id: 'counters', title: t('К. Счётчики, частоты и импульсы') },
  { id: 'fsm', title: t('Л. Конечные автоматы') },
  { id: 'structure', title: t('М. Модули, параметры, массивы') },
  { id: 'board', title: t('Н. Плата: кнопки, светодиоды, выводы') },
  { id: 'fpga', title: t('О. Внутри ПЛИС') },
  { id: 'robust', title: t('П. Устойчивые схемы') },
  { id: 'io', title: t('Р. Разговор с внешним миром') },
  { id: 'to-board', title: t('С. От кода к плате') },
  { id: 'projects', title: t('Т. Небольшие проекты') },
  { id: 'real', title: t('У. Настоящая плата: детали на разъёмах') },
];

/** The same for the schematic book. `blocks` and `bench` also hold lessons written by hand. */
export const schematicChapters: ChapterInfo[] = [
  { id: 'blocks', title: t('Первые схемы') },
  { id: 'gates', title: t('Логические элементы') },
  { id: 'mux', title: t('Выбор и распределение') },
  { id: 'arith', title: t('Арифметика') },
  { id: 'compare', title: t('Сравнение и коды') },
  { id: 'flops', title: t('Триггеры и регистры') },
  { id: 'code', title: t('Схема и код') },
  { id: 'counters', title: t('Счётчики и делители') },
  { id: 'shift', title: t('Сдвиговые регистры') },
  { id: 'fsm', title: t('Автоматы') },
  { id: 'display', title: t('Индикаторы') },
  { id: 'bench', title: t('Подключаем к плате') },
  { id: 'projects', title: t('Проекты') },
];

export const verilogSpecs: VerilogLessonSpec[] = [
  ...verilogA,
  ...verilogB,
  ...verilogC,
  ...verilogD,
  ...verilogE,
  ...verilogF,
  ...verilogG,
  ...verilogH,
  ...verilogI,
  ...verilogJ,
  ...verilogK,
  ...verilogL,
  ...verilogM,
  ...verilogN,
];
export const schematicSpecs: SchematicLessonSpec[] = [
  ...schematicA,
  ...schematicB,
  ...schematicC,
  ...schematicD,
  ...schematicE,
  ...schematicF,
  ...schematicG,
  ...schematicH,
  ...schematicI,
  ...schematicJ,
  ...schematicK,
];
export const verilogBenchSpecs: BenchLessonSpec[] = benchVerilog;
export const schematicBenchSpecs: BenchLessonSpec[] = benchSchematic;

interface Entry {
  chapter: string;
  lesson: LessonDef;
}

/** Chapters of a book from its descriptions; a chapter keeps its lessons in the order they were written. */
function chaptersFrom(chapters: ChapterInfo[], entries: Entry[]): ChapterDef[] {
  return chapters
    .map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      lessons: entries.filter((entry) => entry.chapter === chapter.id).map((e) => e.lesson),
    }))
    .filter((chapter) => chapter.lessons.length > 0);
}

/** A bench lesson that names `before` moves to stand in front of that lesson. */
function placeBenchLessons(entries: Entry[], benches: BenchLessonSpec[]): Entry[] {
  const placed = [...entries];
  for (const spec of benches) {
    if (!spec.before) continue;
    const from = placed.findIndex((entry) => entry.lesson.id === spec.id);
    const [moved] = placed.splice(from, 1);
    const to = placed.findIndex((entry) => entry.lesson.id === spec.before);
    placed.splice(to < 0 ? placed.length : to, 0, moved!);
  }
  return placed;
}

export const authoredVerilogChapters = (): ChapterDef[] =>
  chaptersFrom(
    verilogChapters,
    placeBenchLessons(
      [
        ...verilogSpecs.map((spec) => ({
          chapter: spec.chapter,
          lesson: verilogLesson(spec, svTwins[spec.id]),
        })),
        ...verilogBenchSpecs.map((spec) => ({ chapter: spec.chapter, lesson: benchLesson(spec) })),
      ],
      verilogBenchSpecs,
    ),
  );

export const authoredSchematicChapters = (): ChapterDef[] =>
  chaptersFrom(schematicChapters, [
    ...schematicSpecs.map((spec) => ({ chapter: spec.chapter, lesson: schematicLesson(spec) })),
    ...schematicBenchSpecs.map((spec) => ({ chapter: spec.chapter, lesson: benchLesson(spec) })),
  ]);
