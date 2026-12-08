import assert from 'node:assert/strict';
import test from 'node:test';
import type { BuildResult, SourceFile } from '../shared/types';
import { inspectTopModule, isMissingTopBuild } from '../src/lib/project-top';

const source = (content: string, name = 'main.sv'): SourceFile => ({ name, content });

test('the configured literal top is found with its source line, ignoring comments and strings', () => {
  const files = [
    source(
      [
        '// module misleading;',
        '/* module also_misleading; */',
        'module automatic \\system ;',
        'initial $display("module ghost;");',
        'endmodule',
      ].join('\r\n'),
      'src/system.sv',
    ),
  ];
  assert.deepEqual(inspectTopModule({ top: 'system', files }), {
    missing: false,
    modules: [{ name: 'system', file: 'src/system.sv', line: 3 }],
  });
});

test('the only root is recommended when the configured top is absent', () => {
  const files = [
    source('module core$leaf #(parameter N = 1) (); endmodule', 'core.v'),
    source('\nmodule blink;\n  core$leaf #(.N(2)) leaf ();\nendmodule', 'src/blink.sv'),
    source('module constraint; endmodule', 'board.cst'),
  ];
  assert.deepEqual(inspectTopModule({ top: 'top', files }), {
    missing: true,
    modules: [
      { name: 'core$leaf', file: 'core.v', line: 1 },
      { name: 'blink', file: 'src/blink.sv', line: 2, recommended: true },
    ],
  });
});

test('unrelated roots and an empty project do not invent a recommendation', () => {
  const files = [
    source('module first; endmodule\nmodule helper; endmodule\n'),
    source('module second; helper h(); endmodule', 'second.v'),
  ];
  const result = inspectTopModule({ top: 'top', files });
  assert.equal(result.missing, true);
  assert.equal(result.modules.length, 3);
  assert.equal(
    result.modules.some((module) => module.recommended),
    false,
  );
  assert.deepEqual(inspectTopModule({ top: '', files: [] }), { missing: true, modules: [] });
});

test('schematic projects generate their configured top', () => {
  const files = [source('{}', 'schematic.ysch'), source('module helper; endmodule')];
  assert.equal(inspectTopModule({ top: 'top', files }).missing, false);
});

test('includes, conditional sources and macro-generated tops are left to synthesis', () => {
  const filesWithInclude = [
    source('\x60include "hidden.svh"'),
    source('module top; endmodule', 'hidden.svh'),
  ];
  assert.equal(inspectTopModule({ top: 'top', files: filesWithInclude }).missing, false);

  const filesWithMacro = [
    source('\x60define MAKE_TOP \\\nmodule not_a_literal_top; endmodule\n\x60MAKE_TOP'),
  ];
  assert.deepEqual(inspectTopModule({ top: 'top', files: filesWithMacro }), {
    missing: false,
    modules: [],
  });

  const conditional = source('\x60ifdef SYNTHESIS\nmodule choice; endmodule\n\x60endif');
  const choice = inspectTopModule({ top: 'top', files: [conditional] });
  assert.equal(choice.missing, false);
  assert.equal(choice.modules[0]?.recommended, undefined);

  const inert = source('\x60timescale 1ns/1ps\n// \x60include "fake"\nmodule literal; endmodule');
  assert.equal(inspectTopModule({ top: 'top', files: [inert] }).missing, true);
});

const failed = (update: Partial<BuildResult>): BuildResult => ({
  id: 'build',
  top: 'top$wrapper',
  projectHash: 'hash',
  status: 'error',
  stage: 'Синтез RTL',
  startedAt: '2026-01-01T00:00:00Z',
  diagnostics: [],
  logs: '',
  ...update,
});

test('build failures identify only an exact missing configured top', () => {
  const topError = 'ERROR: Module \x60top$wrapper\x27 not found!';
  assert.equal(
    isMissingTopBuild(failed({ logs: 'Analyzing design hierarchy..\n' + topError })),
    true,
  );
  assert.equal(
    isMissingTopBuild(failed({ diagnostics: [{ severity: 'error', message: topError.slice(7) }] })),
    true,
  );
  assert.equal(isMissingTopBuild(failed({ error: 'Top module "\\top$wrapper" not found.' })), true);
  assert.equal(isMissingTopBuild(failed({ status: 'running', logs: topError })), false);
  assert.equal(
    isMissingTopBuild(failed({ logs: 'Warning: Module \x60top$wrapper\x27 not found!' })),
    false,
  );
  assert.equal(
    isMissingTopBuild(failed({ logs: 'ERROR: Module \x60Top$wrapper\x27 not found!' })),
    false,
  );
  assert.equal(
    isMissingTopBuild(
      failed({
        logs: 'ERROR: Module \x60leaf\x27 referenced in module \x60top$wrapper\x27 in cell \x60u\x27 is not part of the design.',
      }),
    ),
    false,
  );
  assert.equal(isMissingTopBuild(failed({ logs: 'ERROR: Module \x60leaf\x27 not found!' })), false);
});
