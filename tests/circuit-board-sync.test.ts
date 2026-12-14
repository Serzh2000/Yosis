import test from 'node:test';
import assert from 'node:assert/strict';
import { assignSchematicPins, syncBoardConstraints } from '../src/lib/circuit-board';
import { createWizardProject } from '../src/lib/project-wizard';
import { readCst } from '../src/lib/pin-planner';
import {
  newCircuitNode,
  parseCircuit,
  removeCircuitNodes,
  starterCircuit,
} from '../shared/schematic';
import { genericStarter } from './circuit-fixtures';

/** The wizard starts empty; these tests need the board's button and LED, so they are placed here. */
const withStarter = (project: ReturnType<typeof createWizardProject>) => {
  const content = JSON.stringify(starterCircuit(), null, 2);
  project.files[0].content = content;
  return assignSchematicPins(project, content);
};

const pins = (project: Parameters<typeof readCst>[0]) =>
  Object.fromEntries(
    readCst(project)
      .filter((item) => item.kind === 'IO_LOC')
      .map((item) => [item.signal, item.value]),
  );
const orphans = (project: Parameters<typeof readCst>[0]) => {
  const located = new Set(
    readCst(project)
      .filter((item) => item.kind === 'IO_LOC')
      .map((item) => item.signal),
  );
  return readCst(project)
    .filter((item) => item.kind === 'IO_PORT' && !located.has(item.signal))
    .map((item) => item.signal);
};

test('a new schematic project starts empty; the board button and LED get their pins when added', () => {
  const fresh = createWizardProject({ start: 'schematic', name: 'new', top: 'top' });
  assert.deepEqual(parseCircuit(fresh.files[0].content).nodes, []);
  assert.deepEqual(pins(fresh), {});
  const project = withStarter(fresh);
  const doc = parseCircuit(project.files[0].content);
  assert.deepEqual(
    doc.nodes.map((node) => node.kind),
    ['button', 'led'],
  );
  assert.deepEqual(pins(project), { s1: '88', led0: '15' });
  assert.deepEqual(orphans(project), []);
});

test('adding board blocks to the starter keeps one consistent .cst', () => {
  const project = withStarter(createWizardProject({ start: 'schematic', name: 'new', top: 'top' }));
  const before = parseCircuit(project.files[0].content);
  const after = { ...before, nodes: [...before.nodes] };
  for (const [kind, params] of [
    ['led', { index: 1 }],
    ['button', { which: 's2' }],
    ['clock27', {}],
  ] as const)
    after.nodes.push({ ...newCircuitNode(after, kind, params), x: 0, y: 300 });
  const synced = syncBoardConstraints(project, before, after);
  assert.deepEqual(synced.problems, []);
  assert.equal(pins(synced.project).led1, '16');
  assert.equal(pins(synced.project).s1, '88');
  assert.equal(pins(synced.project).button1, '87');
  assert.deepEqual(orphans(synced.project), []);
});

test('a pin held by a plain port of the circuit is reported, never taken away', () => {
  const doc = genericStarter();
  let project = createWizardProject({ start: 'schematic', name: 'new', top: 'top' });
  project = {
    ...project,
    files: project.files.map((file) =>
      file.name.endsWith('.cst')
        ? {
            ...file,
            content:
              'IO_LOC "led_n" 15;\nIO_PORT "led_n" IO_TYPE=LVCMOS33;\nIO_LOC "button" 88;\nIO_PORT "button" IO_TYPE=LVCMOS33 PULL_MODE=DOWN;\n',
          }
        : file,
    ),
  };
  const next = { ...doc, nodes: [...doc.nodes] };
  next.nodes.push({ ...newCircuitNode(next, 'led', { index: 0 }), x: 0, y: 300 });
  const synced = syncBoardConstraints(project, doc, next);
  assert.equal(synced.problems.length, 1);
  assert.deepEqual(pins(synced.project), { led_n: '15', button: '88' });
});

test('a pin left by a deleted port is freed together with its IO_PORT line', () => {
  const doc = genericStarter();
  let project = createWizardProject({ start: 'schematic', name: 'new', top: 'top' });
  project = {
    ...project,
    files: project.files.map((file) =>
      file.name.endsWith('.cst')
        ? { ...file, content: 'IO_LOC "old" 15;\nIO_PORT "old" IO_TYPE=LVCMOS33;\n' }
        : file,
    ),
  };
  const next = removeCircuitNodes(doc, ['n1', 'n2', 'n3']);
  next.nodes.push({ ...newCircuitNode(next, 'led', { index: 0 }), x: 0, y: 0 });
  const synced = syncBoardConstraints(project, null, next);
  assert.deepEqual(synced.problems, []);
  assert.equal(pins(synced.project).led1 ?? pins(synced.project).led0, '15');
  assert.equal(pins(synced.project).old, undefined);
  assert.deepEqual(orphans(synced.project), []);
});

test('geometry and note edits leave manually assigned constraints byte-for-byte untouched', () => {
  const doc = starterCircuit();
  const first = { name: 'first.cst', content: 'IO_LOC "led0" 16;\r\n' };
  const second = {
    name: 'second.cst',
    content: 'IO_LOC "led0" 15;\r\nIO_PORT "led0" IO_TYPE=LVCMOS33 DRIVE=8;\r\n',
  };
  const project = {
    ...createWizardProject({ start: 'schematic', name: 'new', top: 'top' }),
    files: [{ name: 'top.ysch', content: JSON.stringify(doc) }, first, second],
  };
  const note = newCircuitNode(doc, 'note', { text: 'A label' });
  const edited = {
    ...doc,
    nodes: doc.nodes.map((node) => ({ ...node, x: node.x + 20 })).concat(note),
  };
  assert.equal(syncBoardConstraints(project, doc, edited, second.name).project, project);
  assert.equal(
    syncBoardConstraints(project, doc, removeCircuitNodes(doc, ['n2']), second.name).project,
    project,
  );
});

test('renaming and removing a board terminal changes only its generated assignment in the selected CST', () => {
  const doc = starterCircuit();
  const first = { name: 'first.cst', content: 'IO_LOC "s1" 87;\nIO_LOC "new_name" 88;\n' };
  const second = {
    name: 'second.cst',
    content:
      'IO_LOC "s1" 88;\nIO_PORT "s1" IO_TYPE=LVCMOS33 PULL_MODE=NONE;\n// other settings\nIO_LOC "led0" 16;\nIO_PORT "led0" DRIVE=8;\n',
  };
  const project = {
    ...createWizardProject({ start: 'schematic', name: 'new', top: 'top' }),
    files: [{ name: 'top.ysch', content: JSON.stringify(doc) }, first, second],
  };
  const renamed = {
    ...doc,
    nodes: doc.nodes.map((node) => (node.name === 's1' ? { ...node, name: 'new_name' } : node)),
  };
  const sync = syncBoardConstraints(project, doc, renamed, second.name);
  const renamedCst = sync.project.files[2].content;
  assert.equal(sync.project.files[1], first);
  assert.deepEqual(sync.assigned, ['new_name → 88']);
  assert.equal(sync.problems.length, 0);
  assert.deepEqual(sync.constraints, {
    name: second.name,
    before: second.content,
    after: renamedCst,
  });
  assert.doesNotMatch(renamedCst, /"s1"/);
  assert.match(renamedCst, /IO_LOC "new_name" 88;/);
  assert.match(renamedCst, /\/\/ other settings\nIO_LOC "led0" 16;\nIO_PORT "led0" DRIVE=8;/);

  const removed = syncBoardConstraints(
    sync.project,
    renamed,
    removeCircuitNodes(renamed, ['n1']),
    second.name,
  );
  assert.doesNotMatch(removed.project.files[2].content, /"new_name"/);
  assert.equal(removed.project.files[1], first);
});

test('terminal parameter edits preserve manual locations, aliases and electrical settings', () => {
  const doc = starterCircuit();
  const edited = {
    ...doc,
    nodes: doc.nodes.map((node) =>
      node.kind === 'led' ? { ...node, params: { index: 2 } } : node,
    ),
  };
  const base = withStarter(createWizardProject({ start: 'schematic', name: 'new', top: 'top' }));
  assert.equal(pins(syncBoardConstraints(base, doc, edited).project).led0, '17');
  for (const content of [
    'IO_LOC "led0" 16;\nIO_PORT "led0" IO_TYPE=LVCMOS33 PULL_MODE=NONE;',
    'IO_LOC "led0" 15;\nIO_PORT "led0" IO_TYPE=LVCMOS33 PULL_MODE=NONE DRIVE=8;',
    'IO_LOC "led0[0]" 15;\nIO_PORT "led0[0]" IO_TYPE=LVCMOS33 PULL_MODE=NONE;',
  ]) {
    const project = { ...base, files: [base.files[0], { name: 'manual.cst', content }] };
    assert.equal(syncBoardConstraints(project, doc, edited, 'manual.cst').project, project);
  }
});
