import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Project, SimulationConfig, SourceFile } from '../shared/types';
import { BuildManager } from '../server/builds';
import { LabManager } from '../server/lab';
import { SimulationManager } from '../server/simulations';
import { SyntaxManager } from '../server/syntax';
import { examples } from '../src/lib/examples';
import { svExamples } from '../src/lib/examples-sv';
import { createWizardProject } from '../src/lib/project-wizard';
import { checkLessonTrace, type LessonCase } from '../src/lib/lessons';
import { parseVcd } from '../src/lib/vcd';

// A project with a SystemVerilog file is read by Yosys' full front end, `read_slang`. These are
// the constructs the classic `read_verilog -sv` cannot read: a package with an import, a function
// that returns, an enum with unique case. Each goes the way a learner's project goes.

const pkg: SourceFile = {
  name: 'p.sv',
  content: `package p;
  typedef enum logic [1:0] { RED, GREEN, YELLOW } state_t;
  function automatic logic [22:0] tick(input logic [22:0] divider, input logic done);
    return done ? 23'd0 : divider + 23'd1;
  endfunction
endpackage
`,
};
const traffic: SourceFile = {
  name: 'top.sv',
  content: `module top (
    input  logic clk,
    input  logic rst_n,
    output logic [2:0] lights
);
  import p::*;
  state_t state, next;
  logic [22:0] divider;
  always_comb begin
    unique case (state)
      RED:    next = GREEN;
      GREEN:  next = YELLOW;
      default: next = RED;
    endcase
  end
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      state   <= RED;
      divider <= '0;
    end else begin
      divider <= tick(divider, divider == 23'd2);
      if (divider == 23'd2) state <= next;
    end
  end
  always_comb begin
    unique case (state)
      RED:    lights = 3'b001;
      GREEN:  lights = 3'b100;
      default: lights = 3'b010;
    endcase
  end
endmodule
`,
};
const cst: SourceFile = {
  name: 'board.cst',
  content:
    'IO_LOC "clk" 4;\nIO_PORT "clk" IO_TYPE=LVCMOS33;\nIO_LOC "rst_n" 88;\nIO_PORT "rst_n" IO_TYPE=LVCMOS33 PULL_MODE=DOWN;\nIO_LOC "lights[0]" 15;\nIO_LOC "lights[1]" 16;\nIO_LOC "lights[2]" 17;\nIO_PORT "lights" IO_TYPE=LVCMOS33;\n',
};
const project: Project = {
  name: 'traffic',
  top: 'top',
  board: 'tangnano20k',
  files: [traffic, pkg, cst],
};

async function untilDone<T extends { status: string; id: string }>(
  read: (id: string) => Promise<T>,
  first: T,
) {
  let result = first;
  const deadline = Date.now() + 180_000;
  while (result.status === 'queued' || result.status === 'running') {
    assert.ok(Date.now() < deadline, 'the job did not finish');
    await delay(50);
    result = await read(result.id);
  }
  return result;
}

test('a SystemVerilog project synthesises for the board and for the laboratory', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'yosis-sv-build-'));
  const builds = new BuildManager(directory);
  const lab = new LabManager();
  try {
    const build = await untilDone((id) => builds.get(id), await builds.create(project));
    assert.equal(build.status, 'success', String((build as { error?: string }).error));
    const { rtl, technology } = build as unknown as Record<string, unknown>;
    assert.ok(rtl && technology, 'the design reached the RTL and the Gowin primitives');
    const compiled = await lab.compile('probe', project, new AbortController().signal);
    assert.ok(!compiled.error, compiled.error);
    assert.ok(compiled.design, 'the laboratory got its design');
    const { gates, dffs, ports } = compiled.design;
    // The state (two bits) and the divider (23) are flip-flops; the lamps are gates.
    assert.ok(dffs.length >= 4 * 25, `flip-flops of the laboratory: ${dffs.length / 4}`);
    assert.ok(gates.length >= 5 * 3);
    assert.ok(ports.some((port) => port.name === 'lights'));
  } finally {
    await lab.close();
    await builds.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10 }).catch(() => {});
  }
});

test('a SystemVerilog project simulates, and the checks of a lesson read its output', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'yosis-sv-sim-'));
  const simulations = new SimulationManager(path.join(directory, 'sim'));
  try {
    const row = (cycle: number, expected: string): LessonCase => ({
      title: `cycle ${cycle}`,
      cycle,
      inputs: {},
      expected,
    });
    const config: SimulationConfig = {
      clock: 'clk',
      reset: 'rst_n',
      resetActiveLow: true,
      resetCycles: 2,
      cycles: 9,
      periodNs: 10,
      inputs: {},
      stimuli: [],
    };
    const simulation = await untilDone(
      (id) => simulations.get(id),
      await simulations.create(project, config),
    );
    assert.equal(simulation.status, 'success', String(simulation.error) + simulation.logs);
    assert.ok(simulation.vcd, 'the waveform is there');
    assert.deepEqual(simulation.ports?.lights?.bits?.length, 3);
    // The state changes every third tick: red, green, yellow, red…
    const verdicts = checkLessonTrace(
      { output: 'lights', config, cases: [row(2, '001'), row(4, '100'), row(7, '010')] },
      parseVcd(simulation.vcd),
      simulation.ports ?? {},
    );
    assert.deepEqual(
      verdicts.filter((item) => !item.passed).map((item) => `${item.title}: ${item.actual}`),
      [],
    );
  } finally {
    await simulations.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10 }).catch(() => {});
  }
});

test('the syntax check of a SystemVerilog project points at the line of the mistake', async () => {
  const manager = new SyntaxManager();
  const check = (files: SourceFile[]) =>
    manager.check('alice', { ...project, files }, new AbortController().signal);
  try {
    const valid = await check([traffic, pkg, cst]);
    assert.equal(valid.error, undefined, JSON.stringify(valid.diagnostics));
    const typo = await check([
      { ...traffic, content: traffic.content.replace('state   <= RED;', 'state   <= REDD;') },
      pkg,
      cst,
    ]);
    assert.ok(
      typo.diagnostics.some(
        (item) =>
          item.severity === 'error' &&
          item.file === 'top.sv' &&
          item.line === 18 &&
          /REDD/.test(item.message),
      ),
      JSON.stringify(typo.diagnostics),
    );
    // A Verilog module next to a SystemVerilog one is read by the same front end.
    const mixed = await check([
      {
        name: 'top.sv',
        content:
          'module top(input logic [3:0] a, output logic [3:0] y);\n  inv u(.a(a), .y(y));\nendmodule\n',
      },
      {
        name: 'inv.v',
        content:
          'module inv(input wire [3:0] a, output wire [3:0] y);\n  assign y = ~a;\nendmodule\n',
      },
    ]);
    assert.equal(mixed.error, undefined, JSON.stringify(mixed.diagnostics));
    // The package must come with the module that imports it.
    const apart = await check([
      { name: 'other.v', content: 'module other;\nwire w;\nendmodule\n' },
      { ...traffic, content: 'module top;\n  import p::*;\n  state_t s;\nendmodule\n' },
    ]);
    assert.ok(
      apart.diagnostics.some(
        (item) => item.severity === 'error' && /unknown package 'p'/.test(item.message),
      ),
      JSON.stringify(apart.diagnostics),
    );
  } finally {
    manager.close();
  }
});

test('the SystemVerilog starter and the SystemVerilog examples build for the board', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'yosis-sv-examples-'));
  const builds = new BuildManager(directory);
  try {
    const starter = createWizardProject({ start: 'blank-sv', name: 'starter', top: 'top' });
    // The three written by hand are built whole; the others are the same examples by the rule of the
    // language and are read by the front end in the next test.
    const chosen = svExamples;
    for (const source of [starter, ...chosen.map((example) => example.project)]) {
      const build = await untilDone((id) => builds.get(id), await builds.create(source));
      const { status, technology } = build as unknown as Record<string, unknown>;
      assert.equal(status, 'success', `${source.name}: ${build.error}\n${build.logs}`);
      assert.ok(technology, `${source.name} reached the Gowin primitives`);
    }
  } finally {
    await builds.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10 }).catch(() => {});
  }
});

test('every SystemVerilog twin of an example is read by the front end', async () => {
  const syntax = new SyntaxManager();
  const twins = examples.filter((example) => example.id.startsWith('sv-'));
  assert.ok(twins.length > 250, `only ${twins.length} twins`);
  const problems: string[] = [];
  const read = async (example: (typeof twins)[number]) => {
    const result = await syntax.check(example.id, example.project, new AbortController().signal);
    const errors = result.diagnostics.filter((item) => item.severity === 'error');
    const said = result.error ?? errors.map((item) => `${item.line}: ${item.message}`).join('; ');
    if (said) problems.push(`${example.id}: ${said}`);
  };
  try {
    for (let at = 0; at < twins.length; at += 6)
      await Promise.all(twins.slice(at, at + 6).map(read));
    assert.deepEqual(problems, []);
  } finally {
    syntax.close();
  }
});
