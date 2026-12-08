// One text of a book, two languages. This is the book as the learner reads it: in Verilog it is
// the book as written, without the chapters that only SystemVerilog has; in SystemVerilog every
// page takes its twin where there is one and is converted by rule where there is none.
import type { Hdl } from '../../lib/hdl';
import {
  proseInSystemVerilog,
  projectInSystemVerilog,
  toSystemVerilog,
} from '../../lib/systemverilog';
import type {
  Block,
  BlockTwin,
  BookDef,
  ChapterDef,
  Exercise,
  LessonDef,
  PageDef,
  TaskDef,
} from './schema';

const converted = new Map<string, string>();
function listing(code: string): string {
  let done = converted.get(code);
  if (done === undefined) converted.set(code, (done = toSystemVerilog(code)));
  return done;
}

const words = (text: string) => {
  const done = proseInSystemVerilog(text);
  return done === text ? undefined : done;
};

/** The twin without the fields it does not bring. */
const defined = (twin: object) =>
  Object.fromEntries(Object.entries(twin).filter(([, value]) => value !== undefined));

export function blockInHdl(block: Block, own: BlockTwin | undefined): Block {
  if (own?.kind === 'quiz') {
    // The rule first and the twin over it: a field the twin leaves out is converted like the rest.
    const base = blockInHdl(block, undefined);
    const { options, ...fields } = own;
    return { ...base, ...defined(fields), ...(options?.length ? { options } : {}) };
  }
  if (own) return { ...block, ...own } as Block;
  switch (block.kind) {
    case 'text': {
      const md = words(block.md);
      return md === undefined ? block : { ...block, md };
    }
    case 'code':
      return block.language === 'verilog' ? { ...block, code: listing(block.code) } : block;
    case 'quiz': {
      const quiz = { ...block };
      const question = words(block.question);
      if (question !== undefined) quiz.question = question;
      quiz.options = block.options.map((option) => words(option) ?? option);
      const explain = words(block.explain);
      if (explain !== undefined) quiz.explain = explain;
      if (block.feedback)
        quiz.feedback = Object.fromEntries(
          Object.entries(block.feedback).map(([at, text]) => [at, words(text) ?? text]),
        );
      return quiz;
    }
    default:
      return block;
  }
}

/** A practice written in a file `.v` becomes the same practice in a file `.sv`. */
function exerciseInHdl(exercise: Exercise): Exercise {
  return { ...exercise, project: projectInSystemVerilog(exercise.project) };
}

function taskInHdl(task: TaskDef, own: PageDef['sv']): TaskDef {
  const hintsOf = (hints: string[] | undefined) => hints?.map((hint) => words(hint) ?? hint);
  const text = words(task.text) ?? task.text;
  switch (task.kind) {
    case 'quiz':
      return { ...task, text };
    case 'sim':
      return {
        kind: 'sim',
        lessonId: task.lessonId,
        text: own?.text ?? text,
        exercise: own?.exercise ?? (task.exercise ? exerciseInHdl(task.exercise) : undefined),
        hints: own?.hints ?? hintsOf(task.hints),
      };
    case 'circuit':
      return { ...task, text, hints: hintsOf(task.hints) };
    case 'build':
      return {
        ...task,
        text,
        checklist: task.checklist?.map((item) => {
          const said = words(item.text);
          return said === undefined ? item : { ...item, text: said };
        }),
      };
  }
}

/** The page as the learner reads it; the same page, with the same id, in both languages. */
export function pageInHdl(page: PageDef, hdl: Hdl): PageDef {
  if (hdl === 'verilog' || page.svComplete) return page;
  const own = page.sv;
  const blocks = page.blocks.map((block, at) => blockInHdl(block, own?.blocks?.[at]));
  const task = page.task ? taskInHdl(page.task, own) : undefined;
  const title = own?.title ?? page.title;
  return { ...page, title, blocks, task };
}

export function lessonInHdl(lesson: LessonDef, hdl: Hdl): LessonDef {
  if (hdl === 'verilog') return lesson;
  return {
    ...lesson,
    title: lesson.sv?.title ?? lesson.title,
    pages: lesson.pages.map((page) => pageInHdl(page, hdl)),
  };
}

/** The chapter in the language; one that exists only in the other language is not there. */
export function chapterInHdl(chapter: ChapterDef, hdl: Hdl): ChapterDef | null {
  if (hdl === 'verilog') return chapter.svOnly ? null : chapter;
  // A chapter written for SystemVerilog alone needs no conversion.
  if (chapter.svOnly) return chapter;
  return {
    ...chapter,
    title: chapter.sv?.title ?? chapter.title,
    lessons: chapter.lessons.map((lesson) => lessonInHdl(lesson, hdl)),
  };
}

export function bookInHdl(book: BookDef, hdl: Hdl): BookDef {
  const chapters = book.chapters.flatMap((chapter) => chapterInHdl(chapter, hdl) ?? []);
  if (hdl === 'verilog')
    return chapters.length === book.chapters.length ? book : { ...book, chapters };
  return {
    ...book,
    title: book.sv?.title ?? book.title,
    summary: book.sv?.summary ?? book.summary,
    chapters,
    reference: book.reference.map((page) => pageInHdl(page, hdl)),
  };
}
