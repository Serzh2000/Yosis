// The Verilog book is the existing guided course of Logra, told in the form of a textbook: every
// step becomes a page, a quiz step brings its quiz, a practice step brings the checks of its
// lesson. Nothing of the course is copied: the book is built from `guidedLessons`, so a lesson
// edited there changes here too. The same pages in SystemVerilog are built the same way, from
// the twins of the course and the rule of `src/lib/systemverilog.ts`.
import {
  courseLevels,
  guidedLessons,
  type CourseQuiz,
  type CourseStep,
  type GuidedLesson,
} from '../../lib/learning-course';
import { guidedLessonInHdl, levelTwins } from '../../lib/learning-course-sv';
import { authoredVerilogChapters } from './authored';
import { svChapter, svSpecs } from './authored/verilog-sv';
import { localizedListing, verilogExercise, verilogLesson } from './authored/build';
import { verilogReference } from './verilog-reference';
import { referencePages, referenceTwins } from './verilog-reference-sv';
import type { Block, BlockTwin, BookDef, Exercise, LessonDef, PageDef, PageTwin } from './schema';
import type { VerilogLessonSpec } from './authored/types';
import { t } from '../../lib/i18n';

/** Ids of pages are letters, digits, hyphens; a step id from the course already is. */
const pageId = (lesson: GuidedLesson, step: CourseStep) =>
  `${lesson.id}-${step.id}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .slice(0, 100);

function quizBlock(quiz: CourseQuiz): Block {
  const answer = Math.max(
    0,
    quiz.options.findIndex((option) => option.id === quiz.correctOptionId),
  );
  return {
    kind: 'quiz',
    question: quiz.question,
    options: quiz.options.map((option) => option.label),
    answer,
    explain: quiz.options[answer]?.feedback ?? '',
    // What a wrong choice leads to, written for that choice.
    feedback: Object.fromEntries(
      quiz.options.flatMap((option, index) =>
        index !== answer && option.feedback ? [[index, option.feedback]] : [],
      ),
    ),
  };
}

/** The same quiz in SystemVerilog: the same questions with other words, the same answer. */
function quizTwin(quiz: CourseQuiz): BlockTwin {
  const answer = Math.max(
    0,
    quiz.options.findIndex((option) => option.id === quiz.correctOptionId),
  );
  return {
    kind: 'quiz',
    question: quiz.question,
    options: quiz.options.map((option) => option.label),
    explain: quiz.options[answer]?.feedback ?? '',
    feedback: Object.fromEntries(
      quiz.options.flatMap((option, index) =>
        index !== answer && option.feedback ? [[index, option.feedback]] : [],
      ),
    ),
  };
}

/** The checks of a practice in the project of the chosen language. */
const exerciseOf = (lesson: GuidedLesson): Exercise | undefined => {
  const exercise = guidedLessonInHdl(lesson, 'systemverilog').exercise;
  return exercise
    ? {
        project: exercise.project,
        config: exercise.config,
        cases: exercise.cases,
        output: exercise.output,
      }
    : undefined;
};

/** `svStep` is the step as it reads in SystemVerilog; the twin of the page is what differs from it. */
function pageOf(lesson: GuidedLesson, step: CourseStep, svStep: CourseStep): PageDef {
  const blocks: Block[] = [{ kind: 'text', md: step.text }];
  const twin: PageTwin = {};
  if (svStep.title !== step.title) twin.title = svStep.title;
  if (svStep.text !== step.text) {
    twin.text = svStep.text;
    twin.blocks = { 0: { kind: 'text', md: svStep.text } };
  }
  if (step.code) {
    blocks.push({ kind: 'code', code: step.code, language: 'verilog', insertable: true });
    if (svStep.code !== step.code)
      twin.blocks = { ...twin.blocks, 1: { kind: 'code', code: svStep.code! } };
  }
  const page: PageDef = { id: pageId(lesson, step), title: step.title, blocks };
  if (step.kind === 'quiz' && step.quiz) {
    blocks.push(quizBlock(step.quiz));
    page.task = { kind: 'quiz', text: t('Выбери верный ответ.') };
    if (JSON.stringify(svStep.quiz) !== JSON.stringify(step.quiz))
      twin.blocks = { ...twin.blocks, [blocks.length - 1]: quizTwin(svStep.quiz!) };
  } else if (step.kind === 'practice' && lesson.exercise) {
    page.task = { kind: 'sim', text: step.text, lessonId: lesson.id };
    twin.exercise = exerciseOf(lesson);
  }
  if (Object.keys(twin).length) page.sv = twin;
  return page;
}

const lessonOf = (lesson: GuidedLesson): LessonDef => {
  const sv = guidedLessonInHdl(lesson, 'systemverilog');
  return {
    id: lesson.id,
    title: lesson.title,
    minutes: lesson.minutes,
    pages: lesson.steps.map((step, at) => pageOf(lesson, step, sv.steps[at])),
    sv: sv.title === lesson.title ? undefined : { title: sv.title },
  };
};

/**
 * A lesson of the SystemVerilog-only chapter: its pages are already written for SystemVerilog,
 * and its practice is a file `top.sv` from the start. The rule of the language leaves them as
 * they are, so `svComplete` stands on every page.
 */
const svOnlyLesson = (spec: VerilogLessonSpec): LessonDef => {
  const lesson = verilogLesson(spec);
  const exercise: Exercise = verilogExercise(
    spec,
    localizedListing(spec.practice.starter),
    'systemverilog',
  );
  return {
    ...lesson,
    pages: lesson.pages.map((page) => {
      const sv: PageTwin = { exercise };
      return {
        ...page,
        svComplete: true,
        ...(page.task?.kind === 'sim' ? { task: { ...page.task, exercise } } : {}),
        ...(page.task ? { sv } : {}),
      };
    }),
  };
};

export const verilogBook: BookDef = {
  id: 'verilog',
  title: t('Verilog и плата'),
  mode: 'verilog',
  summary: t(
    'От бита и логического элемента до автоматов и счётчиков: пишешь модуль и проверяешь его.',
  ),
  available: true,
  spine: { color: '#e0a82e' },
  chapters: [
    ...courseLevels
      .map((level) => ({
        id: level.id,
        title: level.title,
        // The chapter that teaches the language from scratch is named after the language.
        ...(levelTwins[level.id] ? { sv: { title: levelTwins[level.id] } } : {}),
        lessons: guidedLessons.filter((lesson) => lesson.levelId === level.id).map(lessonOf),
      }))
      .filter((chapter) => chapter.lessons.length > 0),
    ...authoredVerilogChapters(),
    // The chapter of what SystemVerilog adds: it exists only in the SystemVerilog book.
    {
      id: svChapter.id,
      title: svChapter.title,
      lessons: svSpecs.map((spec) => svOnlyLesson(spec)),
      svOnly: true,
    },
  ],
  reference: (() => {
    const pages = verilogReference.map((page) =>
      referenceTwins[page.id] ? { ...page, sv: referenceTwins[page.id] } : page,
    );
    // The page about the second language stands before the closing page, in both languages.
    const next = pages.findIndex((page) => page.id === 'ref-next');
    return [...pages.slice(0, next), ...referencePages, ...pages.slice(next)];
  })(),
  sv: {
    title: t('SystemVerilog и плата'),
    summary: t(
      'От бита и логического элемента до автоматов на enum: пишешь модуль на SystemVerilog и проверяешь его.',
    ),
  },
};
