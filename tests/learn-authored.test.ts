import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCircuit, libraryEntry, type CircuitDocument } from '../shared/schematic';
import { previewInit, previewSetInput, previewSettle } from '../shared/circuit-eval';
import { partById, resolvePart } from '../src/lib/lab/catalog';
import { HEADER } from '../src/lib/lab/pads';
import { withSupply } from '../src/lib/lab/supply';
import {
  benchLesson,
  benchStepHolds,
  schematicSolution,
  schematicStarter,
} from '../src/learn/content/authored/build';
import { schematicChapters, verilogChapters } from '../src/learn/content/authored';
import {
  benchSchematic as schematicBenchSpecs,
  benchVerilog as verilogBenchSpecs,
  schematic as schematicSpecs,
  verilog as verilogSpecs,
} from './learn-authored-specs';
import type { LessonBase, QuizSpec } from '../src/learn/content/authored/types';
import { books } from '../src/learn/content/books';
import { resolveConnections } from '../src/components/lab/reference/bridge';
import type { LabLayout } from '../src/lib/lab/runtime';
import { flattenBook } from '../src/learn/content/schema';
import { lessonOutputs } from '../src/lib/lessons';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const BINARY = /^[01]+$/;

function checkBase(spec: LessonBase, chapters: { id: string }[], problems: string[]) {
  const where = spec.id;
  if (!ID.test(spec.id) || spec.id.length > 60) problems.push(`${where}: bad lesson id`);
  if (!chapters.some((chapter) => chapter.id === spec.chapter))
    problems.push(`${where}: unknown chapter ${spec.chapter}`);
  if (!spec.title.trim()) problems.push(`${where}: no title`);
  if (!(spec.minutes >= 3 && spec.minutes <= 15)) problems.push(`${where}: minutes not in 3…15`);
  if (spec.theory.length < 1 || spec.theory.length > 4)
    problems.push(`${where}: needs 1 to 4 theory pages`);
  for (const page of spec.theory)
    if (!page.title.trim() || page.md.trim().length < 40)
      problems.push(`${where}: a theory page is empty or too short`);
  const quiz: QuizSpec | undefined = spec.quiz;
  if (quiz) {
    if (quiz.options.length < 2 || quiz.options.length > 4)
      problems.push(`${where}: quiz needs 2 to 4 options`);
    if (!Number.isInteger(quiz.answer) || quiz.answer < 0 || quiz.answer >= quiz.options.length)
      problems.push(`${where}: quiz answer is not an option`);
    if (new Set(quiz.options).size !== quiz.options.length)
      problems.push(`${where}: quiz has equal options`);
    if (!quiz.explain.trim()) problems.push(`${where}: quiz has no explanation`);
  }
}
const portsOf = (source: string) =>
  source.slice(source.indexOf('module top'), source.indexOf(');'));
const bitsOf = (expected: string) => expected.length;

test('Verilog lesson descriptions are well formed', () => {
  const problems: string[] = [];
  for (const spec of verilogSpecs) {
    checkBase(spec, verilogChapters, problems);
    const { practice } = spec,
      where = spec.id;
    if (!practice.text.trim()) problems.push(`${where}: no task text`);
    if (
      practice.hints.length < 2 ||
      practice.hints.length > 3 ||
      practice.hints.some((h) => !h.trim())
    )
      problems.push(`${where}: needs 2 or 3 hints`);
    if (!practice.starter.includes('module top')) problems.push(`${where}: starter has no top`);
    if (!practice.solution.includes('module top')) problems.push(`${where}: solution has no top`);
    if (practice.starter === practice.solution) problems.push(`${where}: starter is the solution`);
    if (portsOf(practice.starter) !== portsOf(practice.solution))
      problems.push(`${where}: starter and solution have different ports`);
    if (!practice.cases.length) problems.push(`${where}: no cases`);
    if (new Set(practice.cases.map((item) => item.title)).size !== practice.cases.length)
      problems.push(`${where}: cases with equal titles`);
    for (const item of practice.cases)
      if (!BINARY.test(item.expected))
        problems.push(`${where}: expected is not binary: ${item.title}`);
    const widths = new Set(practice.cases.map((item) => bitsOf(item.expected)));
    if (widths.size > 1) problems.push(`${where}: expected values of different widths`);
    for (const name of lessonOutputs(practice.output))
      if (!new RegExp(`\\b${name}\\b`).test(portsOf(practice.solution)))
        problems.push(`${where}: output ${name} is not a port of top`);
  }
  assert.deepEqual(problems, []);
});

test('schematic lesson descriptions are well formed and their solutions compile', () => {
  const problems: string[] = [];
  for (const spec of schematicSpecs) {
    checkBase(spec, schematicChapters, problems);
    const { practice } = spec,
      where = spec.id;
    if (!practice.text.trim()) problems.push(`${where}: no task text`);
    if (
      practice.hints.length < 2 ||
      practice.hints.length > 3 ||
      practice.hints.some((h) => !h.trim())
    )
      problems.push(`${where}: needs 2 or 3 hints`);
    if (!practice.cases.length) problems.push(`${where}: no cases`);
    const names = practice.inputs.map((port) => port.name);
    if (new Set([...names, practice.output]).size !== names.length + 1)
      problems.push(`${where}: port names repeat`);
    for (const item of practice.solution.blocks)
      if (!libraryEntry(item.entry)) problems.push(`${where}: no library entry ${item.entry}`);
    for (const item of practice.cases)
      if (!BINARY.test(item.expected))
        problems.push(`${where}: expected is not binary: ${item.title}`);
    let doc: CircuitDocument | undefined;
    try {
      doc = schematicSolution(spec);
      compileCircuit(doc, 'top');
      schematicStarter(spec);
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
    }
    // A circuit without a clock is checked at once, without the simulator. Input values are read as
    // the simulator reads them: plain digits are decimal, `0b…` is binary, `0x…` hex.
    if (doc && !practice.config?.clock) {
      const out = doc.nodes.find((node) => node.name === practice.output)!;
      const driver = doc.wires.find((wire) => wire.to.node === out.id)?.from;
      if (!driver) problems.push(`${where}: the output is not wired in the solution`);
      else
        for (const item of practice.cases) {
          let state = previewInit(doc);
          for (const node of doc.nodes.filter((value) => value.kind === 'input')) {
            const width = Number(node.params.width ?? 1);
            state = previewSetInput(state, node.id, BigInt(item.inputs[node.name] ?? '0'), width);
          }
          const value = previewSettle(doc, state).values.get(`${driver.node}.${driver.pin}`);
          const shown = value === null || value === undefined ? 'x' : value.toString(2);
          if (shown.padStart(item.expected.length, '0') !== item.expected)
            problems.push(
              `${where}: ${item.title}: solution gives ${shown}, expected ${item.expected}`,
            );
        }
    }
  }
  assert.deepEqual(problems, []);
});

test('bench lesson descriptions use real parts and checks', () => {
  const problems: string[] = [];
  for (const [specs, chapters] of [
    [verilogBenchSpecs, verilogChapters],
    [schematicBenchSpecs, schematicChapters],
  ] as const)
    for (const spec of specs) {
      checkBase(spec, chapters, problems);
      const where = spec.id;
      if (!spec.task.trim()) problems.push(`${where}: no task text`);
      if (!spec.parts.length) problems.push(`${where}: no parts on the shelf`);
      for (const item of spec.parts)
        if (!partById.has(item.part)) problems.push(`${where}: unknown part ${item.part}`);
      if (!spec.steps.length) problems.push(`${where}: no steps`);
      for (const step of spec.steps) {
        if (!partById.has(step.part))
          problems.push(`${where}: step with unknown part ${step.part}`);
        if (!spec.parts.some((item) => item.part === step.part))
          problems.push(`${where}: step part ${step.part} is not on the shelf`);
        if (!(step.count >= 1)) problems.push(`${where}: step count must be positive`);
        if (!step.text.trim()) problems.push(`${where}: step without text`);
      }
    }
  assert.deepEqual(problems, []);
});

test('a bench check counts parts and joined pins as it says', () => {
  const layout = withSupply({
    parts: ['a', 'b'].map((uid) => ({ uid, def: 'led', x: 0, y: 0, turn: 0, opts: {} })),
    wires: [{ id: 'signal', from: 'a:A', to: 'board:75' }],
  });
  const state = { layout, connections: resolveConnections(layout) };
  assert.equal(benchStepHolds({ text: '', check: 'placed', part: 'led', count: 2 }, state), true);
  assert.equal(benchStepHolds({ text: '', check: 'placed', part: 'led', count: 3 }, state), false);
  assert.equal(benchStepHolds({ text: '', check: 'wired', part: 'led', count: 1 }, state), true);
  assert.equal(benchStepHolds({ text: '', check: 'wired', part: 'led', count: 2 }, state), false);
  assert.equal(benchStepHolds({ text: '', check: 'pins', part: 'led', count: 2 }, state), false);
  const check = () =>
    benchStepHolds(
      { text: '', check: 'pins', part: 'led', count: 2 },
      {
        layout,
        connections: resolveConnections(layout),
      },
    );
  const second = { id: 'second', from: 'b:A', to: 'board:80' };
  layout.wires.push(second);
  assert.equal(check(), true, 'the same pin on two LED copies qualifies');
  second.from = 'a:A';
  assert.equal(check(), false, 'two wires on the same pin do not qualify');
});

test('ids stay unique across the whole book, the guided course included', () => {
  for (const book of books) {
    const pages = flattenBook(book).map(({ page }) => page.id);
    assert.equal(new Set(pages).size, pages.length, `${book.id}: duplicate page ids`);
    const lessons = book.chapters.flatMap((chapter) => chapter.lessons.map((lesson) => lesson.id));
    assert.equal(new Set(lessons).size, lessons.length, `${book.id}: duplicate lesson ids`);
  }
});

test('RGB credit requires all three signal pins on a single LED', () => {
  const layout: LabLayout = {
    parts: ['a', 'b', 'c'].map((uid) => ({ uid, def: 'rgb', x: 0, y: 0, turn: 0, opts: {} })),
    wires: [
      { id: 'red', from: 'a:R', to: 'board:15' },
      { id: 'power', from: 'a:VCC', to: 'board:3V3' },
      { id: 'ground', from: 'a:GND', to: 'board:GND' },
    ],
  };
  const holds = () =>
    [verilogBenchSpecs, schematicBenchSpecs].map((specs) => {
      const step = specs
        .flatMap((spec) => spec.steps)
        .find((item) => item.part === 'rgb' && item.check === 'pins')!;
      return benchStepHolds(step, { layout, connections: resolveConnections(layout) });
    });
  assert.deepEqual(holds(), [false, false]);
  layout.wires.push(
    { id: 'green', from: 'b:G', to: 'board:16' },
    { id: 'blue', from: 'c:B', to: 'board:17' },
  );
  assert.deepEqual(holds(), [false, false]);
  layout.wires[3].from = 'a:G';
  layout.wires[4].from = 'a:B';
  layout.wires[4].to = 'board:16';
  assert.deepEqual(holds(), [false, false], 'two channels on one FPGA pad are not independent');
  layout.wires[4].to = 'board:17';
  assert.deepEqual(holds(), [true, true]);
});

test('the two-LED lesson accepts two anodes on independent FPGA pads', () => {
  const layout = withSupply({
    parts: ['a', 'b'].map((uid) => ({ uid, def: 'led', x: 0, y: 0, turn: 0, opts: {} })),
    wires: [
      { id: 'first', from: 'a:A', to: 'board:75' },
      { id: 'second', from: 'b:A', to: 'board:80' },
    ],
  });
  const specs = [
    verilogBenchSpecs.find((spec) => spec.id === 'two-leds')!,
    schematicBenchSpecs.find((spec) => spec.id === 'two-leds-circuit')!,
  ];
  const results = () =>
    specs.map((spec) => {
      const task = benchLesson(spec).pages.at(-1)!.task!;
      assert.equal(task.kind, 'build');
      return task.until({ layout, connections: resolveConnections(layout) });
    });
  assert.deepEqual(results(), [true, true]);
  layout.wires[1].to = 'board:75';
  assert.deepEqual(results(), [false, false]);
});

test('bench tasks with a button and a light need separate GPIOs and power on both parts', () => {
  for (const specs of [verilogBenchSpecs, schematicBenchSpecs]) {
    const spec = specs.find(
      (item) =>
        item.parts.some(({ part }) => part === 'led') &&
        item.parts.some(({ part }) => part === 'button'),
    )!;
    const task = benchLesson(spec).pages.at(-1)!.task!;
    assert.equal(task.kind, 'build');
    const layout: LabLayout = {
      parts: ['button', 'led', 'breadboard'].map((def) => ({
        uid: def,
        def,
        x: 0,
        y: 0,
        turn: 0,
        opts: {},
      })),
      wires: [
        { id: 'button', from: 'button:OUT', to: 'board:75' },
        { id: 'led', from: 'led:A', to: 'board:75' },
      ],
    };
    const holds = () => task.until({ layout, connections: resolveConnections(layout) });
    assert.equal(holds(), false);
    layout.wires[1].to = 'board:80';
    assert.equal(holds(), false, 'separate GPIOs alone do not power the parts');
    layout.wires.push(
      { id: 'plus', from: 'breadboard:P1', to: 'board:3V3' },
      { id: 'minus', from: 'breadboard:N1', to: 'board:GND' },
      { id: 'led-plus', from: 'led:VCC', to: 'breadboard:P2' },
      { id: 'led-minus', from: 'led:GND', to: 'breadboard:N2' },
      { id: 'button-plus', from: 'button:VCC', to: 'breadboard:P3' },
    );
    assert.equal(holds(), false, 'the button still lacks ground');
    layout.wires.push({ id: 'button-minus', from: 'button:GND', to: 'breadboard:N3' });
    assert.equal(holds(), true, 'both parts take their supply from the breadboard rails');
  }
});

test('DIP credit requires four distinct FPGA contacts on one switch', () => {
  const layout = withSupply({
    parts: [{ uid: 'dip', def: 'dip', x: 0, y: 0, turn: 0, opts: {} }],
    wires: Array.from({ length: 4 }, (_, i) => ({
      id: 'wire-' + i,
      from: 'dip:' + (i + 1),
      to: 'board:75',
    })),
  });
  const step = schematicBenchSpecs
    .flatMap((spec) => spec.steps)
    .find((item) => item.part === 'dip' && item.check === 'pins')!;
  const holds = () => benchStepHolds(step, { layout, connections: resolveConnections(layout) });
  assert.equal(holds(), false);
  [75, 80, 15, 16].forEach((pin, i) => (layout.wires[i].to = 'board:' + pin));
  assert.equal(holds(), true);
  layout.parts.push({ ...layout.parts[0], uid: 'other' });
  layout.wires[3].from = 'other:4';
  assert.equal(holds(), false, 'the four contacts must belong to the same DIP');
});

test('all single-part multi-signal lessons reject a GPIO shared by two required pins', () => {
  const pads = HEADER.filter(({ fpga }) => fpga >= 0).map(({ fpga }) => fpga);
  for (const spec of [...verilogBenchSpecs, ...schematicBenchSpecs]) {
    const step = spec.steps.find(
      (item) => item.check === 'pins' && item.count > 1 && item.part !== 'led',
    );
    if (!step) continue;
    const pins =
      step.pins ??
      resolvePart(partById.get(step.part)!, {})
        .pins.slice(0, step.count)
        .map(([pin]) => pin);
    const layout = withSupply({
      parts: [{ uid: 'part', def: step.part, x: 0, y: 0, turn: 0, opts: {} }],
      wires: pins.map((pin, i) => ({
        id: pin,
        from: 'part:' + pin,
        to: 'board:' + pads[i],
      })),
    });
    const holds = () => benchStepHolds(step, { layout, connections: resolveConnections(layout) });
    assert.equal(holds(), true, spec.id);
    layout.wires[1].to = layout.wires[0].to;
    assert.equal(holds(), false, spec.id);
  }
});
