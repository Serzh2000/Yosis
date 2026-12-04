import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviourKey, partById, partPins, PARTS, sanitize } from '../src/lib/lab/catalog';
import {
  COALESCE_MS,
  HISTORY_LIMIT,
  emptyHistory,
  record,
  redo,
  undo,
} from '../src/lib/lab/history';
import {
  addPart,
  addWire,
  disconnectParts,
  duplicatePart,
  movePart,
  removeItems,
  replugWire,
  setPartProps,
  turnPart,
} from '../src/lib/lab/layout-ops';
import { benchOverlaps } from '../src/lib/lab/footprints';
import { LAB_LAYOUT_VERSION, LEGACY_PARTS, migrateLayout } from '../src/lib/lab/migrate';
import { padTerminal } from '../src/lib/lab/pads';
import type { LabLayout } from '../src/lib/lab/runtime';
import { linkStatus } from '../src/lib/lab/wiring';
import { resolveConnections, toProject } from '../src/components/lab/reference/bridge';
import { mountLinks } from '../src/components/lab/reference/shared/mount';
import { dockedHoles } from '../src/components/lab/reference/src/mcu/scene/layout';

const empty: LabLayout = { parts: [], wires: [] };

test('pins depend on the properties of a part', () => {
  // The plus and the minus that every part has are not counted here.
  const pins = (id: string, opts: Record<string, unknown>) =>
    partPins(partById.get(id)!, opts)
      .filter((pin) => pin[2] !== 'vcc' && pin[2] !== 'gnd')
      .map((pin) => pin[0]);
  assert.deepEqual(pins('bar', { count: 4 }), ['1', '2', '3', '4']);
  assert.equal(pins('bar', {}).length, 8, 'the default is eight');
  assert.equal(pins('segn', { digits: 2 }).length, 10);
  assert.deepEqual(pins('segn', { digits: 3 }).slice(8), ['D1', 'D2', 'D3']);
  assert.equal(pins('matrix', { size: '5x7' }).length, 12);
  assert.equal(pins('dip', { count: 2 }).length, 2);
  assert.deepEqual(pins('keypad', { layout: '1x4' }), ['R1', 'C1', 'C2', 'C3', 'C4']);
  assert.deepEqual(pins('keypad', { layout: '3x4' }).slice(4), ['C1', 'C2', 'C3']);
  assert.equal(pins('analyzer', { channels: 7 }).length, 7);
  assert.equal(partPins(partById.get('const')!, { level: '0' })[0][1], '0');
  // A value the schema does not allow falls back to the default instead of breaking the part.
  assert.equal(pins('bar', { count: 99 }).length, 8);
  assert.equal(pins('bar', { count: '6' }).length, 8);
  // The same property values give the very same pins, so they can be compared cheaply.
  assert.equal(
    partPins(partById.get('bar')!, { count: 5 }),
    partPins(partById.get('bar')!, { count: 5 }),
  );
});

test('behaviour and look are told apart so that only behaviour restarts the design', () => {
  const led = partById.get('led')!;
  assert.equal(behaviourKey(led, { color: '#3d8bff' }), behaviourKey(led, { color: '#34d058' }));
  assert.notEqual(behaviourKey(led, { activeLow: true }), behaviourKey(led, { activeLow: false }));
  const pulse = partById.get('pulse')!;
  assert.equal(behaviourKey(pulse, { hz: 10 }), behaviourKey(pulse, { hz: 1000 }));
  assert.notEqual(
    behaviourKey(partById.get('bar')!, { count: 4 }),
    behaviourKey(partById.get('bar')!, { count: 5 }),
  );
  const prop = led.props!.find((item) => item.key === 'color')!;
  assert.equal(sanitize(prop, '#123456'), prop.default);
});

test('every old part maps to a part of the new catalogue with valid properties', () => {
  for (const [old, target] of Object.entries(LEGACY_PARTS)) {
    const def = partById.get(target.def);
    assert.ok(def, `${old} -> ${target.def}`);
    for (const [key, value] of Object.entries(target.opts ?? {}))
      assert.deepEqual(
        sanitize(
          def.props!.find((prop) => prop.key === key)!,
          value,
        ),
        value,
        `${old}: ${key}`,
      );
  }
  assert.ok(PARTS.length >= 50, `${PARTS.length} parts`);
});

test('a saved bench of the old format keeps working', () => {
  const layout = migrateLayout({
    parts: [
      { uid: 'a', def: 'led-blue', x: 40, y: 40, rot: 0, opts: {} },
      { uid: 'b', def: 'seg4-ca', x: 400, y: 800, rot: 180, opts: {} },
      { uid: 'c', def: 'bar10', x: 40, y: 150, rot: 0, opts: { activeLow: true } },
      { uid: 'd', def: 'const-1', x: 40, y: 250, rot: 0, opts: {} },
      { uid: 'e', def: 'btn-arcade', x: 40, y: 350, rot: 0, opts: { on: [true] } },
      { uid: 'f', def: 'no-such-part', x: 0, y: 0, rot: 0, opts: {} },
    ],
    wires: [
      { id: 'w1', part: 'a', pin: 'A', fpga: 15 },
      { id: 'w2', part: 'b', pin: 'D4', fpga: 71 },
      { id: 'w3', part: 'c', pin: '10', fpga: 72 },
      { id: 'w4', part: 'd', pin: '1', fpga: 73 },
      { id: 'w5', part: 'f', pin: 'X', fpga: 74 },
      { id: 'w6', part: 'a', pin: 'ZZ', fpga: 75 },
    ],
  })!;
  const byUid = Object.fromEntries(layout.parts.map((item) => [item.uid, item]));
  assert.deepEqual(Object.keys(byUid), ['a', 'b', 'c', 'd', 'e'], 'unknown parts are dropped');
  assert.equal(byUid.a.def, 'led');
  assert.equal(byUid.a.opts.color, '#3d8bff');
  assert.equal(byUid.b.def, 'segn');
  assert.equal(byUid.b.opts.common, 'anode');
  assert.equal(byUid.c.opts.count, 10);
  assert.equal(byUid.c.opts.activeLow, true, 'what the user had set survives');
  assert.deepEqual(byUid.e.opts.on, [true]);
  assert.equal(byUid.e.opts.size, 'large');
  // The merged constant has one pin whatever its value; wires to unknown pins go away.
  assert.deepEqual(
    layout.wires.filter((wire) => !/-(VCC|GND)$/.test(wire.id)).map((wire) => [wire.id, wire.from]),
    [
      ['w1', 'a:A'],
      ['w2', 'b:D4'],
      ['w3', 'c:10'],
      ['w4', 'd:OUT'],
    ],
  );
  // Before the supply was wired by hand the bench powered the parts: now it is wired for them.
  assert.ok(layout.wires.some((wire) => wire.from === 'a:VCC' && wire.to === 'board:3V3'));
  assert.ok(layout.wires.some((wire) => wire.from === 'a:GND' && wire.to === 'board:GND'));
  assert.equal(migrateLayout(null), null);
  assert.equal(migrateLayout({ parts: 1, wires: [] }), null);
  // A layout that is already current passes through unchanged.
  assert.deepEqual(migrateLayout(layout), layout);
});

test('a part goes onto a breadboard when there is one, else to a free place', () => {
  const board = addPart(empty, 'breadboard');
  const led = addPart(board.layout, 'led');
  const placed = led.layout.parts.find((part) => part.uid === led.uid)!;
  assert.equal(placed.mount?.on, board.uid);
  const second = addPart(led.layout, 'led');
  const other = second.layout.parts.find((part) => part.uid === second.uid)!;
  assert.notEqual(other.mount?.hole, placed.mount?.hole, 'a taken hole is not offered again');
  // Without a breadboard it stands loose.
  const loose = addPart(empty, 'led').layout.parts[0];
  assert.equal(loose.mount, undefined);
});

test('old single-row breakouts move to explicit jumpers without losing their breadboard nets', () => {
  for (const [def, hole, pin, legacyContact] of [
    ['sr165', 'e6', 'PL', 'a6'],
    ['adc-mcp3008', 'e6', 'CS', 'a6'],
    ['pcf8574', 'e6', 'SDA', 'a6'],
  ]) {
    const saved = {
      parts: [
        { uid: 'bb', def: 'breadboard', x: 0, y: 0, turn: 0, opts: {} },
        { uid: 'chip', def, x: 0, y: 0, turn: 0, opts: {}, mount: { on: 'bb', hole } },
      ],
      wires: [{ id: 'original', from: 'bb:' + legacyContact, to: 'board:75', color: '#223344' }],
    };
    const layout = migrateLayout(saved)!;
    assert.ok(layout.version);
    assert.equal(layout.parts[1].mount, undefined, def);
    assert.deepEqual(layout.wires[0], saved.wires[0]);
    assert.equal(resolveConnections(layout).wires.find((wire) => wire.pin === pin)?.fpga, 75, def);
    assert.deepEqual(migrateLayout(layout), layout);
  }
});

function oldAnalogBench(
  hole: string,
  column: number,
  turn: LabLayout['parts'][number]['turn'] = 0,
): LabLayout {
  const step = turn === 2 ? -1 : 1;
  return {
    version: 4,
    parts: [
      { uid: 'bb', def: 'breadboard', x: 700, y: 500, turn: 0, opts: {} },
      {
        uid: 'light',
        def: 'sensor-light',
        x: 700,
        y: 500,
        turn,
        opts: { stimulus: 42 },
        mount: { on: 'bb', hole },
      },
    ],
    wires: [
      { id: 'out', from: `bb:a${column}`, to: 'board:75' },
      { id: 'vcc', from: `bb:a${column + step}`, to: 'board:3V3' },
      { id: 'gnd', from: `bb:a${column + step * 2}`, to: 'board:GND' },
    ],
  };
}

test('a saved analog sensor keeps its mount when the fourth breadboard strip is free', () => {
  for (const [hole, column, turn, ao] of [
    ['e10', 10, 0, 'e13'],
    ['a10', 10, 2, 'a7'],
  ] as const) {
    const saved = oldAnalogBench(hole, column, turn);
    const layout = migrateLayout(saved)!;
    assert.equal(layout.version, LAB_LAYOUT_VERSION);
    assert.deepEqual(layout.parts, saved.parts);
    assert.deepEqual(layout.wires, saved.wires);
    assert.deepEqual(mountLinks(toProject(layout)).at(-1), ['light:AO', `bb:${ao}`]);
    assert.deepEqual(migrateLayout(layout), layout);
  }
});

test('legacy analog sensors unplug from the bench edge, an existing net, or a direct AO cable', () => {
  const edge = oldAnalogBench('e28', 28);
  edge.version = 3;
  const occupied = oldAnalogBench('e10', 10);
  occupied.wires.push({ id: 'other-strip', from: 'bb:b13', to: 'board:79' });
  const direct = oldAnalogBench('e10', 10);
  direct.parts.push({ uid: 'adc', def: 'adc-mcp3008', x: 2400, y: 500, turn: 0, opts: {} });
  direct.wires.push({ id: 'adc-input', from: 'adc:CH0', to: 'light:AO', color: '#123456' });
  for (const saved of [edge, occupied, direct]) {
    const layout = migrateLayout(saved)!;
    assert.equal(layout.parts[1].mount, undefined);
    assert.deepEqual(layout.parts[1].opts, { stimulus: 42 });
    assert.deepEqual(layout.wires.slice(0, saved.wires.length), saved.wires);
    const column = Number(saved.parts[1].mount!.hole.slice(1));
    const jumpers = layout.wires.slice(saved.wires.length);
    assert.deepEqual(
      jumpers.map(({ from, to }) => [from, to]),
      [
        ['light:OUT', `bb:e${column}`],
        ['light:VCC', `bb:e${column + 1}`],
        ['light:GND', `bb:e${column + 2}`],
      ],
    );
    const connections = resolveConnections(layout);
    assert.deepEqual(connections.shorts, []);
    assert.equal(connections.wires.find(({ pin }) => pin === 'OUT')?.fpga, 75);
    assert.deepEqual(benchOverlaps(layout), []);
    assert.deepEqual(migrateLayout(layout), layout);
  }
});

test('analog migration reserves strips already used by mounted parts and the docked board', () => {
  const mounted = oldAnalogBench('e10', 10);
  mounted.parts.push({
    uid: 'led',
    def: 'led',
    x: 700,
    y: 500,
    turn: 0,
    opts: {},
    mount: { on: 'bb', hole: 'a13' },
  });
  assert.equal(migrateLayout(mounted)!.parts[1].mount, undefined);

  const docked = oldAnalogBench('e2', 2);
  docked.dock = { on: 'bb', column: 5 };
  docked.wires = [];
  assert.ok(dockedHoles(toProject(docked)).includes('bb:b5'));
  const moved = migrateLayout(docked)!;
  assert.equal(moved.parts[1].mount, undefined);
  assert.deepEqual(
    moved.wires.map(({ to }) => to),
    ['bb:e2', 'bb:e3', 'bb:e4'],
  );
});

test('a legacy digit keeps its signal wires and the rail selected by its polarity', () => {
  for (const [common, rail] of [
    ['cathode', 'GND'],
    ['anode', '3V3'],
  ]) {
    const wires = [
      { id: 'old-vcc', from: 'bb:a7', to: 'board:3V3' },
      { id: 'old-gnd', from: 'bb:j7', to: 'board:GND' },
      { id: 'signal', from: 'bb:j8', to: 'board:75' },
    ];
    const layout = migrateLayout({
      parts: [
        { uid: 'bb', def: 'breadboard', opts: {} },
        { uid: 'digit', def: 'seg1', opts: { common }, mount: { on: 'bb', hole: 'f8' } },
      ],
      wires,
    })!;
    assert.deepEqual(layout.wires.slice(0, wires.length), wires);
    const connections = resolveConnections(layout);
    assert.deepEqual(connections.shorts, []);
    assert.equal(connections.wires.find(({ pin }) => pin === 'a')?.fpga, 75);
    assert.ok(
      connections.netWires.get('digit:COM')?.includes('old-' + (rail === 'GND' ? 'gnd' : 'vcc')),
    );
  }
});

test('a versioned sr595 already mounted in two rows retains that mount and its nets', () => {
  const layout = migrateLayout({
    version: 1,
    parts: [
      { uid: 'bb', def: 'breadboard', opts: {} },
      { uid: 'chip', def: 'sr595', opts: {}, mount: { on: 'bb', hole: 'f6' } },
    ],
    wires: [{ id: 'power', from: 'bb:c7', to: 'board:3V3' }],
  })!;
  assert.deepEqual(layout.parts[1].mount, { on: 'bb', hole: 'f6' });
  assert.equal(resolveConnections(layout).wires[0]?.pin, 'VCC');
  assert.deepEqual(migrateLayout(layout), layout);
});

test('unversioned 74HC595 migration matches the historical electrical layout', () => {
  const oneRow = ['DS', 'SHCP', 'STCP', 'Q7S', 'VCC', 'GND'];
  const connections = (layout: LabLayout) =>
    Object.fromEntries(
      resolveConnections(layout)
        .wires.filter(({ part }) => part === 'chip')
        .map(({ pin, fpga }) => [pin, fpga]),
    );
  for (const { label, hole, signals, footprint } of [
    {
      label: 'pass 5: only one row fits',
      hole: 'e6',
      signals: [['a6', '75']],
      footprint: 'single',
    },
    {
      label: 'one row with power and data',
      hole: 'f6',
      signals: [
        ['h10', '3V3'],
        ['j11', 'GND'],
        ['h6', '75'],
      ],
      footprint: 'single',
    },
    {
      label: 'one row powered by 5 V',
      hole: 'f6',
      signals: [
        ['h10', '5V'],
        ['j11', 'GND'],
      ],
      footprint: 'single',
    },
    {
      label: 'pass 6: unrelated GPIO on the other half',
      hole: 'f6',
      signals: [
        ['h10', '3V3'],
        ['c7', '75'],
      ],
      footprint: 'single',
    },
    {
      label: 'pass 7: power in c7/c8',
      hole: 'f6',
      signals: [
        ['c7', '3V3'],
        ['c8', 'GND'],
      ],
      footprint: 'double',
    },
    {
      label: 'two rows with data and clock',
      hole: 'f6',
      signals: [
        ['h6', '75'],
        ['c6', '80'],
        ['c7', '3V3'],
        ['c8', 'GND'],
      ],
      footprint: 'double',
    },
    {
      label: 'data alone works in either layout',
      hole: 'f6',
      signals: [['h6', '75']],
      footprint: 'ambiguous',
    },
    {
      label: 'both power pairs are possible',
      hole: 'f6',
      signals: [
        ['h10', '3V3'],
        ['j11', 'GND'],
        ['c7', '3V3'],
        ['c8', 'GND'],
      ],
      footprint: 'ambiguous',
    },
  ] as const) {
    const saved: LabLayout = {
      parts: [
        { uid: 'bb', def: 'breadboard', x: 0, y: 0, turn: 0, opts: {} },
        { uid: 'chip', def: 'sr595', x: 100, y: 100, turn: 0, opts: {}, mount: { on: 'bb', hole } },
      ],
      wires: signals.map(([contact, target], i) => ({
        id: 'saved-' + i,
        from: 'bb:' + contact,
        to: 'board:' + target,
      })),
    };
    // Before a691a40 the leads followed the catalog order. a691a40 split them 3 + 3.
    const holes =
      footprint === 'single'
        ? oneRow.map((_, i) => hole[0] + (6 + i))
        : ['f6', 'f7', 'f8', 'c6', 'c7', 'c8'];
    const historical = {
      parts: [saved.parts[0], { ...saved.parts[1], mount: undefined }],
      wires: [
        ...saved.wires,
        ...oneRow.map((pin, i) => ({
          id: 'historical-' + pin,
          from: 'chip:' + pin,
          to: 'bb:' + holes[i],
        })),
      ],
    };
    const migrated = migrateLayout(saved)!;
    assert.deepEqual(connections(migrated), connections(historical), label);
    assert.deepEqual(migrated.wires.slice(0, saved.wires.length), saved.wires, label);
    assert.deepEqual(
      migrated.parts[1].mount,
      footprint === 'single' ? undefined : saved.parts[1].mount,
      label,
    );
    assert.equal(!!migrated.parts[1].checkMount, footprint === 'ambiguous', label);
    if (footprint !== 'single') assert.deepEqual(migrated.wires, saved.wires, label);
    assert.deepEqual(migrateLayout(migrated), migrated, label);
  }
});

test('an unrelated wire on the other half of the breadboard cannot redirect old sr595 power', () => {
  const wires = [
    { id: 'power', from: 'bb:h10', to: 'board:3V3' },
    { id: 'unrelated', from: 'bb:c7', to: 'board:75' },
  ];
  const layout = migrateLayout({
    parts: [
      { uid: 'bb', def: 'breadboard', opts: {} },
      { uid: 'chip', def: 'sr595', opts: {}, mount: { on: 'bb', hole: 'f6' } },
    ],
    wires,
  })!;
  assert.equal(layout.parts[1].mount, undefined);
  assert.deepEqual(layout.wires.slice(0, 2), wires);
  assert.deepEqual(resolveConnections(layout).netWires.get('chip:VCC'), [
    'power',
    'mount-chip-VCC',
  ]);
  assert.deepEqual(migrateLayout(layout), layout);
});

test('moving, turning, copying and removing parts keep the bench consistent', () => {
  const board = addPart(empty, 'breadboard');
  const led = addPart(board.layout, 'led');
  const wire = addWire(led.layout, `${led.uid}:A`, padTerminal(75));
  assert.ok(wire.wire);
  // Let go away from the holes: the part is unplugged and its wires stay.
  const moved = movePart(wire.layout, led.uid, 900, 300, null);
  const part = moved.parts.find((item) => item.uid === led.uid)!;
  assert.deepEqual([part.x, part.y, part.mount], [900, 300, undefined]);
  assert.equal(moved.wires.length, 1);
  assert.equal(turnPart(moved, led.uid).parts.find((item) => item.uid === led.uid)!.turn, 1);
  assert.equal(turnPart(moved, led.uid, false).parts.find((item) => item.uid === led.uid)!.turn, 3);
  const copy = duplicatePart(moved, led.uid);
  assert.equal(copy.layout.parts.length, moved.parts.length + 1);
  assert.equal(copy.layout.wires.length, 1, 'wires are not copied');
  assert.equal(disconnectParts(moved, [led.uid]).wires.length, 0);
  // A removed part takes its wires; what stood on a removed breadboard stays on the bench.
  assert.equal(removeItems(moved, [led.uid], null).wires.length, 0);
  const stuck = removeItems(led.layout, [board.uid], null);
  assert.equal(stuck.parts.length, 1);
  assert.equal(stuck.parts[0].mount, undefined);
});

test('wires are added once, replugged and refused to the same terminal', () => {
  const a = addWire(empty, 'led:A', 'board:75');
  assert.ok(a.wire);
  assert.equal(addWire(a.layout, 'board:75', 'led:A').wire, undefined, 'the same two are one wire');
  assert.equal(addWire(a.layout, 'led:A', 'led:A').wire, undefined);
  const moved = replugWire(a.layout, a.wire.id, 'to', 'board:80');
  assert.equal(moved.wires[0].to, 'board:80');
  assert.equal(replugWire(a.layout, a.wire.id, 'to', 'led:A'), a.layout, 'a wire has two ends');
});

test('changing a property that removes pins drops their wires and keeps the part', () => {
  const bar = addPart(empty, 'bar');
  const wired = addWire(bar.layout, `${bar.uid}:8`, padTerminal(75));
  const wired2 = addWire(wired.layout, `${bar.uid}:2`, padTerminal(76));
  const smaller = setPartProps(wired2.layout, bar.uid, { opts: { count: 4 } });
  assert.deepEqual(
    smaller.wires.map((wire) => wire.from),
    [`${bar.uid}:2`],
  );
  assert.equal(smaller.parts.length, 1);
});

test('undo and redo walk through snapshots, merge quick edits of one kind and stay bounded', () => {
  let history = emptyHistory<number>();
  let present = 0;
  const edit = (next: number, key?: string, now = 0) => {
    history = record(history, present, key, now);
    present = next;
  };
  edit(1);
  edit(2);
  edit(3);
  const back = undo(history, present)!;
  assert.equal(back.present, 2);
  history = back.history;
  present = back.present;
  const forward = redo(history, present)!;
  assert.equal(forward.present, 3);
  history = forward.history;
  present = forward.present;
  assert.equal(redo(history, present), null);
  // A new edit forgets what was undone.
  history = undo(history, present)!.history;
  present = 2;
  edit(10);
  assert.deepEqual(history.future, []);
  // Typing is one step for as long as it goes on; a pause or another kind starts a new one.
  history = emptyHistory();
  present = 0;
  edit(1, 'label', 1000);
  edit(2, 'label', 1000 + COALESCE_MS - 1);
  edit(3, 'label', 1000 + 3 * COALESCE_MS);
  edit(4, 'color', 1000 + 3 * COALESCE_MS + 1);
  assert.deepEqual(history.past, [0, 2, 3]);
  // An edit without a kind is never merged.
  edit(5);
  edit(6);
  assert.equal(history.past.length, 5);
  history = emptyHistory();
  for (let index = 0; index < HISTORY_LIMIT + 30; index++) edit(index);
  assert.equal(history.past.length, HISTORY_LIMIT);
  assert.equal(undo(emptyHistory<number>(), 0), null);
});

test('a wire is refused by a pad of the wrong direction or a power pad, and says why', () => {
  const targets = new Map([
    [15, { net: 1, direction: 'output' as const, signal: 'led0' }],
    [75, { net: 2, direction: 'input' as const, signal: 'a' }],
    [76, { net: 3, direction: 'inout' as const, signal: 'sda' }],
  ]);
  assert.equal(linkStatus('in', 15, targets).ok, true);
  assert.equal(linkStatus('out', 75, targets).ok, true);
  assert.equal(linkStatus('in', 75, targets).ok, false);
  assert.match(linkStatus('in', 75, targets).reason!, /вход схемы \(a\)/);
  assert.equal(linkStatus('out', 15, targets).ok, false);
  assert.match(linkStatus('out', 15, targets).reason!, /выход схемы \(led0\)/);
  assert.equal(linkStatus('in', 76, targets).ok, true);
  assert.equal(linkStatus('out', 42, targets).ok, true, 'a pad nobody uses yet can be assigned');
  assert.equal(linkStatus('in', null, targets).ok, false);
  assert.equal(linkStatus('in', 15, undefined).ok, true);
});
