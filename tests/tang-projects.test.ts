import test from 'node:test';
import assert from 'node:assert/strict';
import { boards, tangBoardIds, type TangBoardId } from '../shared/boards';
import { validateProject } from '../shared/project-validation';
import { createWizardProject, validateWizardFields } from '../src/lib/project-wizard';
import { parseCstPins } from '../src/lib/physical';
import { plannerSourceSignals } from '../src/lib/pin-planner';
import { projectFromFolder, readFolderProject } from '../src/lib/gowin-import';

const wiring: Record<TangBoardId, [clock: string, ...leds: string[]]> = {
  tangnano20k: ['4', '15', '16', '17', '18', '19', '20'],
  tangnano9k: ['52', '10', '11', '13', '14', '15', '16'],
  tangnano4k: ['45', '10'],
  tangnano1k: ['47', '9', '11', '10'],
  tangprimer20k: ['H11', 'C13', 'A13', 'N16', 'N14', 'L14', 'L16'],
  tangprimer20klite: ['H11', 'N16', 'N14'],
  tangprimer25k: ['E2', 'E8'],
  tangnano: ['35', '18', '16', '17'],
  tangmega138k: ['V22', 'P19', 'R19', 'T21', 'U21', 'P16', 'R17', 'R18', 'T18'],
  tangmega138kpro: ['P16', 'J14', 'R26', 'L20', 'M25', 'N21', 'N23'],
  tangconsole138k: ['V22', 'W19', 'F19', 'E22', 'W20', 'F20'],
};

for (const board of tangBoardIds) {
  const settings = { name: 'My circuit', top: 'my_device', board };
  const { name, device } = boards[board];
  test(`${name} blink template matches the clock and LED pins in both HDLs`, () => {
    const [clock, ...leds] = wiring[board];
    const output = [
      'tangprimer20klite',
      'tangprimer25k',
      'tangmega138k',
      'tangconsole138k',
    ].includes(board)
      ? 'led'
      : 'led_n';
    const signals = [
      'clk',
      ...leds.map((_, index) => (leds.length === 1 ? output : `${output}[${index}]`)),
    ];
    for (const start of ['tang-blink', 'sv-tang-blink']) {
      const project = createWizardProject({ ...settings, start });
      assert.equal(project.board, board);
      assert.deepEqual(validateProject(project), project);
      const [source, cst] = project.files;
      assert.equal(source.name, start === 'tang-blink' ? 'top.v' : 'top.sv');
      assert.match(source.content, /module my_device\s*\(/);
      assert.match(
        source.content,
        board === 'tangnano'
          ? /24'd11_999_999/
          : boards[board].clockMHz === 50
            ? /25'd24_999_999/
            : /24'd13_499_999/,
      );
      assert.equal(
        source.content.includes('~state}}') || source.content.includes('assign led_n = ~state;'),
        output === 'led_n',
      );
      assert.ok(source.content.includes(name));
      assert.ok(cst.content.includes(device));
      assert.match(cst.content, /CLOCK_LOC "clk" BUFG;/);
      assert.match(cst.content, /IO_PORT "clk" IO_TYPE=LVCMOS33 /);
      const ledLevel = board === 'tangnano9k' ? 'LVCMOS18' : 'LVCMOS33';
      for (const signal of signals.slice(1))
        assert.ok(cst.content.includes(`IO_PORT "${signal}" IO_TYPE=${ledLevel} `));
      const pins = parseCstPins(project.files);
      assert.deepEqual(
        pins.map(({ pin }) => pin),
        [clock, ...leds],
      );
      assert.deepEqual(
        pins.map(({ signal }) => signal),
        signals,
      );
      assert.deepEqual(
        plannerSourceSignals(project)
          ?.map(({ name }) => name)
          .sort(),
        [...signals].sort(),
      );
    }
  });

  test(`${name} scratch and schematic projects have no preset constraints`, () => {
    for (const start of ['blank', 'blank-sv', 'schematic']) {
      const project = createWizardProject({ ...settings, start });
      assert.equal(project.board, board);
      assert.deepEqual(parseCstPins(project.files), []);
      if (start === 'schematic') {
        assert.equal(project.files[0].name, 'top.ysch');
        assert.deepEqual(JSON.parse(project.files[0].content).nodes, []);
      } else {
        assert.ok(project.files[0].content.includes(name));
        const outputs = plannerSourceSignals(project)?.filter(
          (port) => port.direction === 'output',
        );
        assert.equal(outputs?.length, wiring[board].length - 1);
      }
    }
  });

  test(`Gowin EDA folder imports ${name} from the device part number`, () => {
    const project = readFolderProject([
      {
        path: 'led/led.gprj',
        text: `<Project><!--<Device pn="INVALID"/>--><Device pn="${device}">chip</Device><File path="led.v"/></Project>`,
      },
      { path: 'led/led.v', text: 'module top; endmodule' },
    ]);
    if (device === boards.tangmega138k.device) {
      assert.deepEqual(project.candidates, ['tangmega138k', 'tangconsole138k']);
      assert.equal(project.board, undefined);
    } else if (device === boards.tangprimer20k.device) {
      assert.deepEqual(project.candidates, ['tangprimer20k', 'tangprimer20klite']);
      assert.equal(project.board, undefined);
    } else assert.equal(project.board, board);
  });
}

test('the wizard never retargets a fixed example or Saylinx constraints to another board', () => {
  for (const start of ['logic', 'button', 'sv-counter', 'saylinx']) {
    const draft = { start, name: 'demo', top: 'test', board: 'tangnano9k' as const };
    assert.ok(validateWizardFields(draft).start);
    assert.throws(() => createWizardProject(draft), /рассчитана на плату/);
  }
});

test('the importer distinguishes a missing part number from an unsupported part', () => {
  const source = { path: 'top.v', text: 'module top; endmodule' };
  assert.equal(readFolderProject([source]).board, undefined);
  assert.equal(projectFromFolder([source]).board, 'tangnano20k');
  assert.throws(
    () =>
      readFolderProject([
        source,
        {
          path: 'other.gprj',
          text: '<Project><Device pn="GW1NR-LV9OTHER"/><File path="top.v"/></Project>',
        },
      ]),
    /GW1NR-LV9OTHER/,
  );
});
