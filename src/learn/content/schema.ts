import type { Project, SimulationConfig } from '../../../shared/types';
import type { Connections } from '../../components/lab/reference/bridge';
import type { LessonCase } from '../../lib/lessons';
import type { LabLayout } from '../../lib/lab/runtime';

/**
 * Two ways to design a device, so two kinds of book: lessons that write Verilog, and lessons that
 * draw the circuit from blocks (the schematic editor). Both end the same way: the design is run in
 * the simulator, parts are put on the bench and wired to the board, and the bitstream is built.
 */
export type LearnMode = 'verilog' | 'schematic';

export interface BookDef {
  /** 'verilog', 'schematic', … */
  id: string;
  title: string;
  mode: LearnMode;
  /** One line under the title on the shelf. */
  summary: string;
  /** false: a grey spine marked «скоро» that does not open. */
  available: boolean;
  spine: { color: string };
  chapters: ChapterDef[];
  /** The reference at the end of the book. */
  reference: PageDef[];
  /** What is called differently when the book is read in SystemVerilog. */
  sv?: { title?: string; summary?: string };
}
export interface ChapterDef {
  id: string;
  title: string;
  lessons: LessonDef[];
  /** The title in SystemVerilog. */
  sv?: { title?: string };
  /** A chapter that exists only in SystemVerilog: the reader leaves it out in Verilog. */
  svOnly?: true;
}
export interface LessonDef {
  id: string;
  title: string;
  /** Minutes the lesson takes, for the contents. */
  minutes?: number;
  pages: PageDef[];
  /** The title in SystemVerilog. */
  sv?: { title?: string };
}
export interface PageDef {
  /** Stable and unique within the book; addresses use it, never a page number. */
  id: string;
  title?: string;
  blocks: Block[];
  /** At most one task per page. */
  task?: TaskDef;
  /** The page in SystemVerilog: what is not derived from the Verilog text by rule. */
  sv?: PageTwin;
  /**
   * The page is already written for SystemVerilog — it compares the languages or exists only in
   * it. The rule of `src/lib/systemverilog.ts` leaves such a page as it is.
   */
  svComplete?: true;
}

/**
 * The SystemVerilog form of a block. A page without a twin is shown converted
 * (`src/lib/systemverilog.ts`): `logic` for `reg` and `wire`, `always_ff` and `always_comb` for
 * `always @`. What is said in words about `reg`, `wire` or `always`, an automaton worth an
 * `enum`, a latch — is written as a twin, of the same kind as the block it replaces.
 */
export type BlockTwin =
  | { kind: 'text'; md: string }
  | { kind: 'code'; code: string }
  | {
      kind: 'quiz';
      question?: string;
      /** All the options, as many as in Verilog, in the same order: the answer stays. */
      options: string[];
      explain?: string;
      feedback?: Record<number, string>;
    };
export interface PageTwin {
  title?: string;
  /** By the index of the block in the page. */
  blocks?: Record<number, BlockTwin>;
  /** What the task says. */
  text?: string;
  /** The practice in a file `top.sv`, judged by the same checks. */
  exercise?: Exercise;
  hints?: string[];
}
export type Block =
  /** Limited markdown: paragraphs, **bold**, `code`, lists. */
  | { kind: 'text'; md: string }
  | { kind: 'image'; src: string; alt: string; caption?: string }
  | {
      kind: 'code';
      code: string;
      language?: 'verilog' | 'text';
      caption?: string;
      /** A button puts this code into the learner's editor. */
      insertable?: boolean;
      /** The page whose task must be done before this listing opens: a worked answer. */
      unlockedBy?: string;
    }
  | {
      kind: 'quiz';
      question: string;
      options: string[];
      answer: number;
      explain: string;
      /** A clue for a wrong option: it leads to the reasoning without naming the right answer. */
      feedback?: Record<number, string>;
    }
  /** Parts of the bench that this page offers in the tray. */
  | { kind: 'parts'; items: { def: string; count: number }[] }
  /** The lesson's few lines tried on a real board (`content/onboard.ts`). */
  | { kind: 'onboard'; lessonId: string; title: string };

/** What the bench is in: the layout of the table and the wires that join its parts. */
export interface BenchState {
  layout: LabLayout;
  connections: Connections;
}
export interface ChecklistItem {
  text: string;
  until: (state: BenchState) => boolean;
}
/**
 * What a design is judged by: the simulator runs it, and its output port is compared with the
 * cases. The project is the starter the learner begins from: Verilog, or a .ysch schematic.
 */
export interface Exercise {
  project: Project;
  config: SimulationConfig;
  cases: LessonCase[];
  /** The output port of the top module that the cases are about. */
  output: string;
}
/** A circuit is judged the same way as a program. */
export type CircuitExercise = Exercise;
export type TaskDef =
  /** Counted when the quiz block of the same page is answered correctly. */
  | { kind: 'quiz'; text: string }
  /** The learner's circuit, drawn in the schematic editor, runs against the checks of its exercise. */
  | { kind: 'circuit'; text: string; exercise: CircuitExercise; hints?: string[] }
  /** The learner's Verilog runs against the checks of a lesson of the course (lessons.ts). */
  | { kind: 'sim'; text: string; lessonId?: string; exercise?: Exercise; hints?: string[] }
  /** The bench is judged by what stands on it; with a checklist every item must hold at once. */
  | {
      kind: 'build';
      text: string;
      until: (state: BenchState) => boolean;
      checklist?: ChecklistItem[];
    };

/** Pages of a book in reading order, with where each one sits. */
export interface FlatPage {
  page: PageDef;
  chapter: ChapterDef | null;
  lesson: LessonDef | null;
}
export function flattenBook(book: BookDef): FlatPage[] {
  const pages: FlatPage[] = [];
  for (const chapter of book.chapters)
    for (const lesson of chapter.lessons)
      for (const page of lesson.pages) pages.push({ page, chapter, lesson });
  for (const page of book.reference) pages.push({ page, chapter: null, lesson: null });
  return pages;
}
