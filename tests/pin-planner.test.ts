import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project, YosysNetlist } from '../shared/types';
import { quickSuggestions } from '../src/lib/pin-hints';
import {
  applyCstPinEdit,
  applyPinEdit,
  hasSameHdlSources,
  packagePins,
  plannerIssues,
  plannerSignals,
  plannerSourceSignals,
  readCst,
  readPinProperties,
  removeObsoletePinAssignment,
} from '../src/lib/pin-planner';
const project: Project = {
  name: 'pins',
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'top.v',
      content:
        'module top(input wire key, output wire [3:1] leds); assign leds={3{~key}}; endmodule',
    },
    {
      name: 'pins.cst',
      content:
        '// Keep this explanation\nIO_LOC "key" 87;\nIO_PORT "key" IO_TYPE=LVCMOS33 PULL_MODE=DOWN;\n// led[1] wiring\nIO_LOC "leds[1]" 15;\nIO_PORT "leds[1]" IO_TYPE=LVCMOS33 DRIVE=8 SLEW_RATE=SLOW;\n',
    },
    {
      name: 'other.cst',
      content: '/* IO_LOC "fake" 15; */\nIO_LOC "leds[2]" 16;\n// IO_LOC "fake" 17;\n',
    },
  ],
};
const rtl: YosysNetlist = {
  creator: 'pin-planner-test',
  modules: {
    top: {
      attributes: {},
      cells: {},
      netnames: {},
      ports: {
        key: { direction: 'input', bits: [2] },
        leds: { direction: 'output', bits: [3, 4, 5], offset: 1 },
      },
    },
  },
};
const signals = plannerSignals(project, rtl);
test('repeated assignments do not grow blank lines and inline comments survive the patch', () => {
  const edit = { signal: 'leds[1]', pin: 18, file: 'pins.cst', pull: 'NONE' as const };
  const first = applyPinEdit(project, signals, edit);
  assert.equal(applyPinEdit(first, signals, edit).files[1].content, first.files[1].content);
  const inline = {
    ...project,
    files: project.files.map((file) =>
      file.name === 'pins.cst'
        ? {
            ...file,
            content: file.content.replace(
              'IO_LOC "leds[1]" 15;',
              'IO_LOC /* keep internal */ "leds[1]" 15; // keep trailing',
            ),
          }
        : file,
    ),
  };
  const changed = applyPinEdit(inline, signals, edit);
  assert.match(changed.files[1].content, /keep internal/);
  assert.match(changed.files[1].content, /keep trailing/);
  assert.equal(
    readCst(changed).find((item) => item.kind === 'IO_LOC' && item.signal === 'leds[1]')?.value,
    '18',
  );
  assert.throws(
    () => applyPinEdit(project, signals, { ...edit, file: '../unsafe.cst' }),
    /Имена файлов/,
  );
});
test('planner uses Yosys port bit offsets and all actual QN88 I/O banks', () => {
  assert.deepEqual(
    signals.map((value) => value.name),
    ['key', 'leds[1]', 'leds[2]', 'leds[3]'],
  );
  const ascending = {
    ...rtl,
    modules: {
      top: {
        ...rtl.modules.top,
        ports: { bus: { direction: 'input' as const, bits: [2, 3, 4], offset: 5, upto: 1 } },
      },
    },
  };
  assert.deepEqual(
    plannerSignals(project, ascending).map((value) => value.name),
    ['bus[7]', 'bus[6]', 'bus[5]'],
  );
  assert.equal(packagePins.length, 88);
  assert.equal(packagePins.filter((pin) => pin.io).length, 66);
  assert.equal(packagePins[14].bank, 6);
  assert.equal(packagePins[86].bank, 3);
});
test('saved single-bit assignments match the source and synthesized names', () => {
  const singleBitProject: Project = {
    ...project,
    files: [
      {
        name: 'top.v',
        content:
          'module top(output [0:0] led, output flag, output [4:4] offset, output [1:0] bus); endmodule',
      },
      {
        name: 'pins.cst',
        content: 'IO_LOC "led" 15;\nIO_LOC "flag[0]" 16;\nIO_LOC "offset[4]" 17;',
      },
    ],
  };
  const singleBitRtl: YosysNetlist = {
    ...rtl,
    modules: {
      top: {
        ...rtl.modules.top,
        ports: {
          led: { direction: 'output', bits: [2] },
          flag: { direction: 'output', bits: [3] },
          offset: { direction: 'output', bits: [4], offset: 4 },
          bus: { direction: 'output', bits: [5, 6] },
        },
      },
    },
  };
  const sourceSignals = plannerSourceSignals(singleBitProject);
  assert.ok(sourceSignals);
  assert.deepEqual(sourceSignals, plannerSignals(singleBitProject, singleBitRtl));
  assert.deepEqual(plannerIssues(singleBitProject, sourceSignals), []);
});

test('scalar aliases share electrical attributes, occupancy and clock assignments', () => {
  const original: Project = {
    ...project,
    files: [
      { name: 'top.v', content: 'module top(input clk, output led); endmodule' },
      {
        name: 'pins.cst',
        content: [
          'IO_LOC "led[0]" 16;',
          'IO_PORT "led" IO_TYPE=LVCMOS18 DRIVE=4;',
          'CLOCK_LOC "clk[0]" BUFG;',
          '',
        ].join('\r\n'),
      },
    ],
  };
  const ports = plannerSourceSignals(original)!;
  const edit = { signal: 'led', pin: 18, file: 'pins.cst', pull: 'UP' as const };
  const declarations = readCst(original);
  assert.equal(readPinProperties(declarations, 'led[0]', ports[1]).IO_TYPE, 'LVCMOS18');
  assert.ok(!quickSuggestions(ports, declarations).some(({ signal }) => signal === 'led'));
  assert.throws(() => applyPinEdit(original, ports, edit), /LVCMOS33/);

  const standard = {
    ...original,
    files: original.files.map((file) => ({
      ...file,
      content: file.content.replace('LVCMOS18', 'LVCMOS33'),
    })),
  };
  const renamed = applyPinEdit(standard, ports, edit);
  const clocked = applyPinEdit(renamed, ports, { ...edit, signal: 'clk', pin: 4 });
  const commands = readCst(clocked);
  assert.equal(commands.filter(({ kind }) => kind === 'CLOCK_LOC').length, 1);
  assert.equal(
    commands.filter(({ kind, signal }) => kind === 'IO_LOC' && signal === 'led[0]').length,
    0,
  );
  assert.deepEqual(readPinProperties(commands, 'led'), {
    IO_TYPE: 'LVCMOS33',
    DRIVE: '4',
    PULL_MODE: 'UP',
  });
  assert.doesNotMatch(clocked.files[1].content, /(?<!\r)\n/);
});

test('pin changes preserve other files, comments and unrelated electrical properties', () => {
  const next = applyPinEdit(project, signals, {
    signal: 'leds[1]',
    pin: 17,
    file: 'pins.cst',
    pull: 'UP',
  });
  assert.equal(next.files[0].content, project.files[0].content);
  assert.equal(next.files[2].content, project.files[2].content);
  assert.match(next.files[1].content, /Keep this explanation/);
  assert.match(next.files[1].content, /led\[1\] wiring/);
  assert.equal(
    readCst(next).find((command) => command.signal === 'leds[1]' && command.kind === 'IO_LOC')
      ?.value,
    '17',
  );
  assert.deepEqual(readPinProperties(readCst(next), 'leds[1]'), {
    IO_TYPE: 'LVCMOS33',
    DRIVE: '8',
    SLEW_RATE: 'SLOW',
    PULL_MODE: 'UP',
  });
  assert.equal(readCst(project).filter((command) => command.signal === 'fake').length, 0);
});
test('editing a CST-only signal replaces just the pin in its existing IO_LOC', () => {
  const content = [
    '// Original wiring',
    'io_loc /* before 15 */ "led_n[0]" /* after 15 */ 15 /* followed by 15 */; // original',
    'IO_PORT "led_n[0]" IO_TYPE=LVCMOS18 DRIVE=4;',
    'CLOCK_LOC "led_n[0]" BUFG;',
  ].join('\r\n');
  const source = { ...project, files: [...project.files, { name: 'saved.cst', content }] };
  const changed = applyCstPinEdit(source, { signal: 'led_n[0]', pin: 88, file: 'saved.cst' });
  assert.deepEqual(changed.files.slice(0, -1), project.files);
  assert.equal(
    changed.files.at(-1)?.content,
    content.replace(' 15 /* followed', ' 88 /* followed'),
  );
  assert.equal(source.files.at(-1)?.content, content);
});

test('releasing and moving CST bindings preserves unrelated commands and electrical declarations', () => {
  const source = {
    ...project,
    files: [
      ...project.files,
      {
        name: 'saved.cst',
        content: [
          'IO_LOC // kept note',
          '"saved" 18; IO_LOC "another" 19;',
          'IO_PORT "saved" IO_TYPE=LVCMOS33 DRIVE=4;',
          'CLOCK_LOC "saved" BUFG;',
        ].join('\n'),
      },
    ],
  };
  const edit = { signal: 'saved', file: 'other.cst' };
  const released = applyCstPinEdit(source, { ...edit, pin: null });
  const originalFileWithoutLocation = [
    '// kept note',
    ' IO_LOC "another" 19;',
    'IO_PORT "saved" IO_TYPE=LVCMOS33 DRIVE=4;',
    'CLOCK_LOC "saved" BUFG;',
  ].join('\n');
  assert.equal(released.files.at(-1)?.content, originalFileWithoutLocation);
  assert.deepEqual(released.files.slice(0, -1), project.files);

  for (const input of [released, source]) {
    const moved = applyCstPinEdit(input, { ...edit, pin: 17 });
    assert.equal(moved.files.at(-1)?.content, originalFileWithoutLocation);
    assert.equal(moved.files[2].content, `${project.files[2].content}IO_LOC "saved" 17;\n`);
    assert.equal(readCst(moved).find((item) => item.signal === 'another')?.value, '19');
  }
});

test('CST-only editing rejects missing signals, reserved pins, conflicts and ambiguous bindings', () => {
  const source = {
    ...project,
    files: [
      ...project.files,
      {
        name: 'saved.cst',
        content: [
          'IO_LOC "saved" 18;',
          'IO_LOC "duplicate" 19; IO_LOC "duplicate" 20;',
          'IO_LOC "pair" 33,34;',
          'IO_LOC "symbol" GPIO_A;',
          'CLOCK_LOC "clock_only" BUFG;',
        ].join('\n'),
      },
    ],
  };
  const edit = { file: 'saved.cst', pin: 17 };
  assert.throws(() => applyCstPinEdit(source, { ...edit, signal: 'missing' }), /нет записи/);
  assert.throws(() => applyCstPinEdit(source, { ...edit, signal: 'clock_only' }), /нет записи/);
  assert.throws(() => applyCstPinEdit(source, { ...edit, signal: 'saved', pin: 5 }), /питанием/);
  assert.throws(
    () => applyCstPinEdit(source, { ...edit, signal: 'saved', pin: 16 }),
    /уже назначен/,
  );
  assert.throws(
    () => applyCstPinEdit(source, { ...edit, signal: 'duplicate' }),
    /несколько IO_LOC/,
  );
  assert.throws(
    () => applyCstPinEdit(source, { ...edit, signal: 'pair' }),
    /Парное или символьное/,
  );
  assert.throws(
    () => applyCstPinEdit(source, { ...edit, signal: 'symbol', pin: null }),
    /Парное или символьное/,
  );
  const edited = applyCstPinEdit(source, { ...edit, signal: 'saved' });
  assert.deepEqual(
    readCst(edited)
      .filter((item) => item.signal === 'saved')
      .map((item) => item.kind),
    ['IO_LOC'],
  );
});

test('removing an obsolete pin record preserves named clock nets, active scalar aliases and pairs', () => {
  const oldFile = project.files[1];
  const withObsolete = {
    ...project,
    files: project.files.map((file) =>
      file === oldFile
        ? {
            ...file,
            content:
              file.content.replace('IO_LOC "key"', 'IO_LOC "key[0]"') +
              [
                'IO_LOC /* old notes */ "old_led" 18;',
                'IO_PORT "old_led" IO_TYPE=LVCMOS33;',
                'CLOCK_LOC "old_led" BUFG;',
                'IO_LOC "old_pair" 33,34;',
              ].join('\n'),
          }
        : file,
    ),
  };
  const next = removeObsoletePinAssignment(withObsolete, signals, 'old_led', 18);
  assert.deepEqual(
    readCst(next)
      .filter((item) => item.signal === 'old_led')
      .map(({ kind }) => kind),
    ['CLOCK_LOC'],
  );
  assert.match(next.files[1].content, /old notes/);
  assert.equal(next.files[2].content, withObsolete.files[2].content);
  assert.throws(() => removeObsoletePinAssignment(withObsolete, signals, 'key[0]', 87));
  assert.throws(() => removeObsoletePinAssignment(withObsolete, signals, 'old_pair', 33));
  const released = applyPinEdit(next, signals, {
    signal: 'key[0]',
    pin: null,
    file: 'pins.cst',
    pull: 'NONE',
  });
  assert.ok(!readCst(released).some((item) => item.signal === 'key[0]'));
});
test('assignment refuses pin conflicts across files, power, JTAG and wrong board direction', () => {
  const edit = { signal: 'leds[1]', pin: 16, file: 'pins.cst', pull: 'NONE' as const };
  assert.throws(() => applyPinEdit(project, signals, edit), /уже назначен.*leds\[2\]/);
  for (const pin of [1, 5, 9, 60, 89])
    assert.throws(() => applyPinEdit(project, signals, { ...edit, pin }));
  assert.throws(() => applyPinEdit(project, signals, { ...edit, pin: 87 }), /нужен вход/);
  assert.throws(
    () => applyPinEdit(project, signals, { ...edit, signal: 'key', pin: 17 }),
    /нужен выход/,
  );
  assert.throws(
    () => applyPinEdit(project, signals, { ...edit, signal: 'missing', pin: 17 }),
    /отсутствует/,
  );
});
test('unassign frees only the signal location; properties and all other bindings remain', () => {
  const next = applyPinEdit(project, signals, {
    signal: 'leds[1]',
    pin: null,
    file: 'pins.cst',
    pull: 'NONE',
  });
  assert.equal(
    readCst(next).some((command) => command.kind === 'IO_LOC' && command.signal === 'leds[1]'),
    false,
  );
  assert.equal(readPinProperties(readCst(next), 'leds[1]').DRIVE, '8');
  assert.equal(
    readCst(next).find((command) => command.signal === 'key' && command.kind === 'IO_LOC')?.value,
    '87',
  );
});
test('manual differential pairs and contradictory properties cannot be overwritten silently', () => {
  const paired = {
    ...project,
    files: [
      ...project.files,
      { name: 'pairs.cst', content: 'IO_LOC "leds[3]" 33,34; IO_PORT "leds[3]" IO_TYPE=LVDS25;' },
    ],
  };
  assert.throws(
    () =>
      applyPinEdit(paired, signals, { signal: 'leds[3]', pin: 18, file: 'pins.cst', pull: 'NONE' }),
    /Дифференциальные/,
  );
  const ambiguous = {
    ...project,
    files: [...project.files, { name: 'duplicate.cst', content: 'IO_PORT "leds[1]" DRIVE=4;' }],
  };
  assert.throws(
    () =>
      applyPinEdit(ambiguous, signals, {
        signal: 'leds[1]',
        pin: 18,
        file: 'pins.cst',
        pull: 'NONE',
      }),
    /противоречивые/,
  );
});
test('validation shows orphan/duplicate assignments and HDL freshness survives only CST edits', () => {
  assert.deepEqual(plannerIssues(project, signals), []);
  const broken = {
    ...project,
    files: [
      ...project.files,
      { name: 'bad.cst', content: 'IO_LOC "missing" 16; IO_LOC "key" 88;' },
    ],
  };
  assert.match(plannerIssues(broken, signals).join('\n'), /нет такого порта/);
  assert.match(plannerIssues(broken, signals).join('\n'), /конфликт/);
  const changed = applyPinEdit(project, signals, {
    signal: 'leds[1]',
    pin: 18,
    file: 'pins.cst',
    pull: 'NONE',
  });
  assert.equal(hasSameHdlSources(changed, JSON.stringify(project)), true);
  assert.equal(
    hasSameHdlSources(
      {
        ...changed,
        files: [
          { ...changed.files[0], content: 'module top; endmodule' },
          ...changed.files.slice(1),
        ],
      },
      JSON.stringify(project),
    ),
    false,
  );
  assert.equal(hasSameHdlSources(changed, ''), false);
});
