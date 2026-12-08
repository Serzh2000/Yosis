// Turns the descriptions of lessons into the pages of a book. Pure: no React, no network.
import type { SimulationConfig } from '../../../../shared/types';
import {
  emptyCircuit,
  newCircuitNode,
  newLibraryNode,
  type CircuitDocument,
} from '../../../../shared/schematic';
import { topFile, type Hdl } from '../../../lib/hdl';
import { toSystemVerilog } from '../../../lib/systemverilog';
import type {
  BenchState,
  Block,
  BlockTwin,
  ChapterDef,
  Exercise,
  LessonDef,
  PageDef,
} from '../schema';
import type {
  BenchLessonSpec,
  LessonBase,
  SchematicLessonSpec,
  VerilogLessonSpec,
  VerilogTwin,
} from './types';
import { t } from '../../../lib/i18n';
import { partById, resolvePart } from '../../../lib/lab/catalog';
import { partPower } from '../../../lib/lab/supply';

const baseConfig: SimulationConfig = {
  clock: null,
  reset: null,
  resetActiveLow: false,
  resetCycles: 0,
  cycles: 10,
  periodNs: 10,
  inputs: {},
};

/** The simulator's setup for a set of cases; what the author names in `config` wins. */
export function simulationConfig(
  cases: VerilogLessonSpec['practice']['cases'],
  over: Partial<SimulationConfig> = {},
): SimulationConfig {
  const last = cases.reduce((most, item) => Math.max(most, item.cycle), 0);
  return {
    ...baseConfig,
    cycles: last + 2,
    inputs: cases[0]?.inputs ?? {},
    stimuli: cases.map((item) => ({ cycle: item.cycle, inputs: item.inputs })),
    ...over,
  };
}

/* The pages of a lesson: its explanations, its quiz, its practice. */

/** The SystemVerilog twin of a page of theory: what the twin brings, and nothing else. */
function theoryTwin(own: NonNullable<VerilogTwin['theory']>[number]): PageDef['sv'] {
  const blocks: Record<number, BlockTwin> = {};
  if (own?.md) blocks[0] = { kind: 'text', md: own.md };
  if (own?.code) blocks[1] = { kind: 'code', code: own.code };
  return Object.keys(blocks).length ? { blocks } : undefined;
}

/** The SystemVerilog twin of a quiz: the fields it brings; the rest is converted by rule. */
function quizTwin(own: VerilogTwin['quiz']): BlockTwin | undefined {
  if (!own || !(own.question || own.options || own.explain || own.feedback)) return undefined;
  return { kind: 'quiz', options: own.options ?? [], ...own };
}

function theoryPages(spec: LessonBase, twin: Pick<VerilogTwin, 'theory' | 'quiz'> = {}): PageDef[] {
  const pages: PageDef[] = spec.theory.map((page, at) => {
    const blocks: Block[] = [{ kind: 'text', md: page.md }];
    if (page.code) blocks.push({ kind: 'code', code: page.code, language: 'verilog' });
    return {
      id: `${spec.id}-t${at + 1}`,
      title: page.title,
      blocks,
      sv: theoryTwin(twin.theory?.[at]),
    };
  });
  if (spec.quiz) {
    const own = quizTwin(twin.quiz);
    pages.push({
      id: `${spec.id}-quiz`,
      title: t('Проверь себя'),
      blocks: [
        {
          kind: 'quiz',
          question: spec.quiz.question,
          options: spec.quiz.options,
          answer: spec.quiz.answer,
          explain: spec.quiz.explain,
          feedback: spec.quiz.feedback,
        },
      ],
      task: { kind: 'quiz', text: t('Выбери верный ответ.') },
      sv: own ? { blocks: { 0: own } } : undefined,
    });
  }
  return pages;
}

/* Verilog */

/** The practice of a lesson: its comments are in the language of the interface, its file in the chosen language. */
export function verilogExercise(
  spec: VerilogLessonSpec,
  source = localizedListing(spec.practice.starter),
  hdl: Hdl = 'verilog',
): Exercise {
  const { practice } = spec;
  return {
    project: {
      name: t('Урок {id}', { id: spec.id }),
      top: 'top',
      board: 'tangnano20k',
      files: [
        { name: topFile(hdl), content: hdl === 'verilog' ? source : toSystemVerilog(source) },
      ],
    },
    config: simulationConfig(practice.cases, practice.config),
    cases: practice.cases,
    output: practice.output,
  };
}

/** The practice in SystemVerilog: the starter of the twin, or the Verilog one converted by rule. */
function svExercise(spec: VerilogLessonSpec, own: VerilogTwin['practice']): Exercise {
  return verilogExercise(
    spec,
    localizedListing(own?.starter ?? spec.practice.starter),
    'systemverilog',
  );
}

/**
 * A listing as the learner reads it: every comment of it is translated on its own, so the code
 * stays exactly as it is and only the words after `//` change with the language.
 */
export function localizedListing(code: string): string {
  return code
    .split('\n')
    .map((line) => {
      const at = line.indexOf('//');
      return at < 0 || !/[А-Яа-яЁё]/.test(line)
        ? line
        : line.slice(0, at) + t(line.slice(at).trim());
    })
    .join('\n');
}

/** The solution on the review page: without the file header, which says only the lesson name. */
function shownSolution(solution: string): string {
  return localizedListing(solution.replace(/^\/\/ Урок:[^\n]*\n/, ''));
}

/** The worked answer of a practice. It stays closed until the practice page is done. */
function reviewPage(lessonId: string, solution: string, twin?: string): PageDef {
  return {
    id: `${lessonId}-review`,
    title: t('Разбор'),
    blocks: [
      {
        kind: 'text',
        md: t(
          'Сравни своё решение с этим. Совпасть до буквы оно не обязано: важно, что оба проходят проверку.',
        ),
      },
      {
        kind: 'code',
        code: shownSolution(solution),
        language: 'verilog',
        insertable: true,
        unlockedBy: `${lessonId}-practice`,
      },
    ],
    sv: { blocks: { 1: { kind: 'code', code: toSystemVerilog(shownSolution(twin ?? solution)) } } },
  };
}

export function verilogLesson(spec: VerilogLessonSpec, twin: VerilogTwin = {}): LessonDef {
  const own = twin.practice;
  const practice: PageDef = {
    id: `${spec.id}-practice`,
    title: t('Попробуй сам'),
    blocks: [{ kind: 'text', md: spec.practice.text }],
    task: {
      kind: 'sim',
      text: spec.practice.text,
      exercise: verilogExercise(spec),
      hints: spec.practice.hints,
    },
    sv: { text: own?.text, exercise: svExercise(spec, own), hints: own?.hints },
  };
  return {
    id: spec.id,
    title: spec.title,
    minutes: spec.minutes,
    pages: [
      ...theoryPages(spec, twin),
      practice,
      reviewPage(spec.id, spec.practice.solution, own?.solution),
    ],
    sv: twin.title ? { title: twin.title } : undefined,
  };
}

/* Schematic */

/** The starter of a schematic lesson: the ports, placed, and nothing between them. */
export function schematicStarter(spec: SchematicLessonSpec): CircuitDocument {
  const { practice } = spec;
  const doc = emptyCircuit();
  practice.inputs.forEach((port, index) => {
    const node = newCircuitNode(doc, 'input', { width: port.width ?? 1 }, port.name);
    node.name = port.name;
    node.x = 60;
    node.y = 60 + index * 100;
    doc.nodes.push(node);
  });
  const out = newCircuitNode(doc, 'output', { width: practice.outputWidth ?? 1 }, practice.output);
  out.name = practice.output;
  out.x = 620;
  out.y = 60 + ((practice.inputs.length - 1) * 100) / 2;
  doc.nodes.push(out);
  return doc;
}

/** The reference solution as a document: the starter with its blocks placed and wired. */
export function schematicSolution(spec: SchematicLessonSpec): CircuitDocument {
  const doc = schematicStarter(spec);
  const { blocks, wires } = spec.practice.solution;
  blocks.forEach((item, index) => {
    const node = newLibraryNode(doc, item.entry);
    node.name = item.name;
    node.params = { ...node.params, ...item.params };
    node.x = 260 + (index % 3) * 150;
    node.y = 40 + Math.floor(index / 3) * 130;
    doc.nodes.push(node);
  });
  const byName = new Map(doc.nodes.map((node) => [node.name, node]));
  wires.forEach(([from, to], index) => {
    const [fromName, fromPin] = from.split('.'),
      [toName, toPin] = to.split('.');
    const source = byName.get(fromName!),
      target = byName.get(toName!);
    if (!source || !target || !fromPin || !toPin)
      throw new Error(`${spec.id}: wire ${from} → ${to} names an unknown block or pin`);
    doc.wires.push({
      id: `w${index + 1}`,
      from: { node: source.id, pin: fromPin },
      to: { node: target.id, pin: toPin },
    });
  });
  return doc;
}

export function schematicExercise(
  spec: SchematicLessonSpec,
  doc = schematicStarter(spec),
): Exercise {
  const { practice } = spec;
  return {
    project: {
      name: t('Урок {id}', { id: spec.id }),
      top: 'top',
      board: 'tangnano20k',
      files: [{ name: 'top.ysch', content: JSON.stringify(doc, null, 2) }],
    },
    config: simulationConfig(practice.cases, practice.config),
    cases: practice.cases,
    output: practice.output,
  };
}

export function schematicLesson(spec: SchematicLessonSpec): LessonDef {
  const practice: PageDef = {
    id: `${spec.id}-practice`,
    title: t('Собери схему'),
    blocks: [{ kind: 'text', md: spec.practice.text }],
    task: {
      kind: 'circuit',
      text: spec.practice.text,
      exercise: schematicExercise(spec),
      hints: spec.practice.hints,
    },
  };
  return {
    id: spec.id,
    title: spec.title,
    minutes: spec.minutes,
    pages: [...theoryPages(spec), practice],
  };
}

/* Bench */

const ownersOf = (state: BenchState, part: string) =>
  new Set(state.layout.parts.filter((item) => item.def === part).map((item) => item.uid));

/** Whether the required signals reach independent GPIOs. */
export function benchStepHolds(
  step: BenchLessonSpec['steps'][number],
  state: BenchState,
  steps: BenchLessonSpec['steps'] = [step],
): boolean {
  if (step.check === 'placed') return ownersOf(state, step.part).size >= step.count;
  const owners = ownersOf(state, step.part);
  const requiredParts = new Set(
    steps.filter((item) => item.check !== 'placed').map((item) => item.part),
  );
  const requiredSignals = new Map(
    state.layout.parts
      .filter((item) => requiredParts.has(item.def))
      .map((item) => [
        item.uid,
        new Set(resolvePart(partById.get(item.def)!, item.opts ?? {}).pins.map(([pin]) => pin)),
      ]),
  );
  const signals = new Map<number, string>();
  const shared = new Set<number>();
  const wires = state.connections.wires.filter(
    (wire) => wire.fpga >= 0 && requiredSignals.get(wire.part)?.has(wire.pin),
  );
  for (const wire of wires) {
    const signal = wire.part + ':' + wire.pin;
    if (signals.has(wire.fpga) && signals.get(wire.fpga) !== signal) shared.add(wire.fpga);
    signals.set(wire.fpga, signal);
  }
  const { unpowered } = partPower(state.layout.parts, state.connections.wires);
  const independent = wires.filter(
    (wire) => owners.has(wire.part) && !unpowered.has(wire.part) && !shared.has(wire.fpga),
  );
  if (step.check === 'wired' || step.part === 'led')
    return new Set(independent.map((wire) => wire.part)).size >= step.count;
  return [...owners].some((owner) => {
    const connected = new Set(
      independent.filter((wire) => wire.part === owner).map((wire) => wire.pin),
    );
    return step.pins ? step.pins.every((pin) => connected.has(pin)) : connected.size >= step.count;
  });
}

export function benchLesson(spec: BenchLessonSpec): LessonDef {
  const holds = (step: BenchLessonSpec['steps'][number], state: BenchState) =>
    benchStepHolds(step, state, spec.steps);
  const done = (state: BenchState) => spec.steps.every((step) => holds(step, state));
  const practice: PageDef = {
    id: `${spec.id}-practice`,
    title: t('Собери на столе'),
    blocks: [
      { kind: 'text', md: spec.task },
      { kind: 'parts', items: spec.parts.map((item) => ({ def: item.part, count: item.count })) },
    ],
    task: {
      kind: 'build',
      text: spec.task,
      until: done,
      checklist: spec.steps.map((step) => ({
        text: step.text,
        until: (state: BenchState) => holds(step, state),
      })),
    },
  };
  return {
    id: spec.id,
    title: spec.title,
    minutes: spec.minutes,
    pages: [...theoryPages(spec), practice],
  };
}

/* Chapters */

export interface ChapterInfo {
  id: string;
  title: string;
}

/** The chapters that have lessons, in the order of `chapters`, each with its lessons in spec order. */
export function chaptersOf<T extends LessonBase>(
  chapters: ChapterInfo[],
  specs: T[],
  lesson: (spec: T) => LessonDef,
): ChapterDef[] {
  return chapters
    .map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      lessons: specs.filter((spec) => spec.chapter === chapter.id).map(lesson),
    }))
    .filter((chapter) => chapter.lessons.length > 0);
}
