import assert from 'node:assert/strict';
import test from 'node:test';
import {
  directionFits,
  saylinxConfigurationPins,
  saylinxDedicatedPins,
  saylinxResourceByPin,
  saylinxResources,
} from '../shared/saylinx-board';
import { parsePortsFromSource } from '../src/lib/pin-hints';
import { verilogExercise } from '../src/learn/content/authored/build';
import { verilogSpecs } from '../src/learn/content/authored';
import {
  quartusProjectFiles,
  readSaylinxConstraints,
  saylinxDemo,
  saylinxPins,
} from '../src/lib/saylinx';
import {
  assignSaylinxPin,
  checkSaylinxPins,
  releaseSaylinxPin,
  saylinxPortPlan,
} from '../src/lib/saylinx-pins';

const qsf = (project: typeof saylinxDemo) =>
  project.files.find((file) => file.name === 'board.qsf')!;

test('the catalog has unique pins and ids, none of them a configuration pin', () => {
  assert.equal(new Set(saylinxResources.map((item) => item.pin)).size, saylinxResources.length);
  assert.equal(new Set(saylinxResources.map((item) => item.id)).size, saylinxResources.length);
  for (const { pin } of saylinxResources) {
    assert.match(pin, /^[A-T]\d{1,2}$/);
    assert.equal(saylinxDedicatedPins[pin], undefined, pin);
  }
  assert.equal(saylinxResources.filter((item) => item.group === 'gpio0').length, 34);
  assert.equal(saylinxResources.filter((item) => item.group === 'gpio1').length, 34);
});

test('every pin of the demo is in the catalog under the same name', () => {
  for (const { pin, label } of saylinxPins) {
    const resource = saylinxResourceByPin(pin);
    assert.ok(resource, pin);
    assert.ok(resource.label === label || resource.label.endsWith(` ${label}`), resource.label);
  }
});

test('port and resource directions fit only in the sensible pairs', () => {
  assert.ok(directionFits('input', 'input') && directionFits('input', 'inout'));
  assert.ok(!directionFits('input', 'output') && !directionFits('output', 'input'));
  assert.ok(directionFits('inout', 'inout') && !directionFits('inout', 'output'));
});

test('the demo project has no pin problems', () => {
  assert.deepEqual(checkSaylinxPins(saylinxDemo), []);
  assert.match(quartusProjectFiles(saylinxDemo)['yosis.qsf'], /PIN_M2 -to uart_rx/);
});

test('only confirmed inputs can be assigned to a board-driven pin', () => {
  const project = (content: string, signal = 'rx') => ({
    ...saylinxDemo,
    files: [
      { name: 'top.v', content },
      { name: 'board.qsf', content: `set_location_assignment PIN_M2 -to ${signal}` },
    ],
  });
  for (const source of [
    'module top(rx); output rx; endmodule',
    'module automatic top(output rx); endmodule',
    'module automatic top(rx); inout rx; endmodule',
    'module top(rx); task helper; input rx; endtask endmodule',
    'module top(rx);\n`ifdef INPUT_RX\ninput rx;\n`else\noutput rx;\n`endif\nendmodule',
    'module top(`RX_DIRECTION rx); endmodule',
  ]) {
    const design = project(source);
    assert.ok(checkSaylinxPins(design).some(({ level, pin }) => level === 'error' && pin === 'M2'));
    assert.throws(() => quartusProjectFiles(design), /USB-UART/);
  }
  for (const source of [
    'module top(rx); input rx; endmodule',
    'module automatic top(input wire rx); endmodule',
    'module automatic top(rx, y); input wire rx; output y; assign y = rx; endmodule',
    'module top(rx); (* keep = "true" *) input rx; endmodule',
  ])
    assert.match(quartusProjectFiles(project(source))['yosis.qsf'], /PIN_M2 -to rx/);
  assert.match(
    quartusProjectFiles(project('module top(input wire[3:0] rx); endmodule', 'rx[0]'))['yosis.qsf'],
    /PIN_M2 -to rx\[0\]/,
  );
});

test('clock inputs in the course reference projects remain available on both boards', () => {
  for (const id of ['async-reset', 'ram-8x4']) {
    const lesson = verilogSpecs.find((spec) => spec.id === id)!;
    const { project } = verilogExercise(lesson, lesson.practice.solution);
    assert.ok(
      parsePortsFromSource(project)?.some(
        ({ name, direction }) => name === 'clk' && direction === 'input',
      ),
      id,
    );
    const files = assignSaylinxPin(project.files, 'clk', 'E1').files;
    assert.match(
      quartusProjectFiles({ ...project, board: 'saylinx', files })['yosis.qsf'],
      /PIN_E1 -to clk/,
    );
  }
});

test('assigning moves a port, replaces a taken pin and keeps comments', () => {
  const start = qsf(saylinxDemo);
  const first = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'T2');
  const text = first.files.find((file) => file.name === 'board.qsf')!.content;
  assert.match(text, /^# Saylinx PIAX301-V2/m);
  assert.match(text, /set_location_assignment PIN_T2 -to led\[0\]\n$/);
  assert.ok(!/PIN_E10 -to led\[0\]/.test(text));
  assert.equal(first.displaced, undefined);

  const second = assignSaylinxPin(first.files, 'led[1]', 'T2');
  assert.equal(second.displaced, 'led[0]');
  const { pins, issues } = readSaylinxConstraints(second.files);
  assert.deepEqual(issues, []);
  assert.equal(pins.filter((item) => item.pin === 'T2').length, 1);
  assert.ok(!pins.some((item) => item.signal === 'led[0]'));
  assert.equal(start.content.includes('PIN_E10 -to led[0]'), true, 'the input is not mutated');
});

test('an invalid manual signal leaves the existing assignment intact', () => {
  const files = structuredClone(saylinxDemo.files);
  const existing = readSaylinxConstraints(files).pins.find(({ signal }) => signal === 'led[0]')!;
  for (const signal of ['led [1]', '"led[1]"', 'led[1][0]', 'led[-1]'])
    assert.throws(() => assignSaylinxPin(files, signal, existing.pin), /led\[1\]/);
  assert.deepEqual(files, saylinxDemo.files);
});

test('assigning and releasing a Saylinx pin keeps untouched QSF lines byte-for-byte', () => {
  const untouched = '# Heading  \r\n\r\nset_location_assignment PIN_F9 -to led[1]\r\n# End \r\n';
  const files = [
    {
      name: 'board.qsf',
      content: `set_location_assignment PIN_E10 -to led[0]\r\n${untouched}`,
    },
  ];
  const { files: moved } = assignSaylinxPin(files, 'led[0]', 'T2');
  assert.equal(moved[0].content, `${untouched}set_location_assignment PIN_T2 -to led[0]\r\n`);
  assert.equal(releaseSaylinxPin(moved, 'led[0]')[0].content, untouched);
});

test('Quartus export rejects pin errors and accepts warnings', () => {
  for (const pin of ['N13', 'H4']) {
    const files = assignSaylinxPin(saylinxDemo.files, 'led[0]', pin).files;
    assert.throws(() => quartusProjectFiles({ ...saylinxDemo, files }));
  }
  const pin = Object.keys(saylinxConfigurationPins)[0];
  const files = assignSaylinxPin(saylinxDemo.files, 'led[0]', pin).files;
  assert.ok(
    quartusProjectFiles({ ...saylinxDemo, files })['yosis.qsf'].includes(`PIN_${pin} -to led[0]`),
  );
});

test('the Saylinx pin table caps total bus bits while pin validation can still check large ranges', () => {
  const withPorts = (ports: string) => ({
    ...saylinxDemo,
    files: [{ name: 'top.v', content: `module top(${ports}); endmodule` }],
  });
  assert.equal(saylinxPortPlan(withPorts('output [255:0] a, b')).ports?.length, 512);
  assert.equal(saylinxPortPlan(withPorts('output [255:0] a, b, input c')).tooMany, true);
  const wide = withPorts('output [1000000:0] a');
  assert.equal(saylinxPortPlan(wide).tooMany, true);
  const files = assignSaylinxPin(wide.files, 'a[1000000]', 'N13').files;
  const issues = checkSaylinxPins({ ...wide, files });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, 'error');
  assert.match(issues[0].message, /K1 \/ RESET/);
  const tang = { ...withPorts('output [512:0] a'), board: 'tangnano20k' } as const;
  assert.equal(parsePortsFromSource(tang)?.length, 513);
});

test('releasing removes only that port, and a missing .qsf is created', () => {
  const released = releaseSaylinxPin(saylinxDemo.files, 'buzzer_n');
  const { pins } = readSaylinxConstraints(released);
  assert.ok(!pins.some((item) => item.signal === 'buzzer_n'));
  assert.equal(pins.length, saylinxPins.length - 1);
  const created = assignSaylinxPin(
    saylinxDemo.files.filter((file) => !file.name.endsWith('.qsf')),
    'clk',
    'E1',
  );
  assert.equal(
    created.files.find((file) => file.name === 'board.qsf')?.content,
    'set_location_assignment PIN_E1 -to clk\n',
  );
});

test('problems: wrong direction, configuration pins, unknown ports and unplaced ports', () => {
  const wrong = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'N13').files;
  let issues = checkSaylinxPins({ ...saylinxDemo, files: wrong });
  assert.ok(issues.some((item) => item.level === 'error' && item.signal === 'led[0]'));

  const dedicated = assignSaylinxPin(saylinxDemo.files, 'led[0]', 'H4').files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: dedicated });
  assert.ok(issues.some((item) => item.level === 'error' && /TDI/.test(item.message)));

  const special = assignSaylinxPin(
    saylinxDemo.files,
    'led[0]',
    Object.keys(saylinxConfigurationPins)[0],
  ).files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: special });
  assert.ok(issues.some((item) => item.level === 'warning' && item.signal === 'led[0]'));

  const ghost = assignSaylinxPin(saylinxDemo.files, 'nothing', 'T2').files;
  issues = checkSaylinxPins({ ...saylinxDemo, files: ghost });
  assert.ok(issues.some((item) => item.level === 'error' && item.signal === 'nothing'));

  const free = releaseSaylinxPin(saylinxDemo.files, 'clk');
  issues = checkSaylinxPins({ ...saylinxDemo, files: free });
  assert.ok(issues.some((item) => item.level === 'warning' && item.signal === 'clk'));
  void qsf;
});

test('conditional top declarations warn but do not block Quartus export', () => {
  const conditional = {
    ...saylinxDemo,
    files: [
      {
        name: 'top.v',
        content: [
          '`ifdef OTHER_BOARD',
          'module top(output spare); endmodule',
          '`else',
          'module top(output led); endmodule',
          '`endif',
        ].join('\n'),
      },
      { name: 'board.qsf', content: 'set_location_assignment PIN_E10 -to led' },
    ],
  };
  assert.ok(
    checkSaylinxPins(conditional).some(
      ({ level, signal }) => level === 'warning' && signal === 'led',
    ),
  );
  assert.match(quartusProjectFiles(conditional)['yosis.qsf'], /PIN_E10 -to led/);
  const known = {
    ...conditional,
    files: [
      { name: 'top.v', content: 'module top(output spare); endmodule' },
      conditional.files[1],
    ],
  };
  assert.throws(() => quartusProjectFiles(known), /Порта led нет/);
});

test('unrelated macros and an unknown neighbouring port do not hide a known direction conflict', () => {
  for (const header of [
    'output o',
    '\x60EXTRA, output o',
    'output o\n\x60ifdef OTHER\n, input optional_port\n\x60endif\n',
  ]) {
    const project = {
      ...saylinxDemo,
      files: [
        { name: 'top.v', content: 'module top(' + header + '); endmodule' },
        { name: 'unused.vh', content: '\x60define WIDTH 8' },
        { name: 'board.qsf', content: 'set_location_assignment PIN_M15 -to o' },
      ],
    };
    assert.ok(
      checkSaylinxPins(project).some(({ level, pin }) => level === 'error' && pin === 'M15'),
    );
    assert.throws(() => quartusProjectFiles(project));
  }
});

test('Quartus export finds actual ports when strings contain headers and unmatched parentheses', () => {
  const project = {
    ...saylinxDemo,
    files: [
      {
        name: 'top.v',
        content: [
          'module helper;',
          'localparam TEXT = "escaped \\" module top(output fake) /*";',
          'endmodule',
          'module top #(parameter TEXT = " ) ( // (")(input clk);',
          'endmodule',
        ].join('\n'),
      },
      { name: 'board.qsf', content: 'set_location_assignment PIN_E1 -to clk' },
    ],
  };
  assert.match(quartusProjectFiles(project)['yosis.qsf'], /PIN_E1 -to clk/);
});

test('Quartus includes HDL subdirectories but does not invent a path for root files', () => {
  const project = {
    ...saylinxDemo,
    files: [...saylinxDemo.files, { name: 'include/sub/config.vh', content: '\x60define WIDTH 8' }],
  };
  const qsf = quartusProjectFiles(project)['yosis.qsf'];
  assert.deepEqual(
    [...qsf.matchAll(/-name SEARCH_PATH (.*)/g)].map((match) => match[1]),
    ['include/sub'],
  );
});

test('Quartus export still rejects an output on a button when top$helper comes first', () => {
  const project = {
    ...saylinxDemo,
    top: 'top',
    files: [
      {
        name: 'top.v',
        content: [
          'module ip$module; endmodule',
          'module top$helper; ip$module top(); endmodule',
          'module top(output o); endmodule',
        ].join('\n'),
      },
      { name: 'board.qsf', content: 'set_location_assignment PIN_M15 -to o' },
    ],
  };
  assert.throws(() => quartusProjectFiles(project), /K2/);
  project.files[1].content = 'set_location_assignment PIN_E10 -to o';
  assert.match(quartusProjectFiles(project)['yosis.qsf'], /PIN_E10 -to o/);
});

test('a parameterized bus retains its direction in pin validation and export', () => {
  const project = {
    ...saylinxDemo,
    top: 'top',
    files: [
      { name: 'top.v', content: 'module top #(parameter W=2)(output [W-1:0] y, z); endmodule' },
      { name: 'board.qsf', content: 'set_location_assignment PIN_M15 -to y[0]\n' },
    ],
  };
  assert.equal(saylinxPortPlan(project).complete, false);
  assert.equal(checkSaylinxPins(project).find(({ signal }) => signal === 'y[0]')?.level, 'error');
  assert.equal(checkSaylinxPins(project, [{ signal: 'z[1]', pin: 'M15' }])[0]?.level, 'error');
  assert.throws(() => quartusProjectFiles(project), /y\[0\]/);
});
