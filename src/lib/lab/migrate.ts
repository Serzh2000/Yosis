import { headerByFpgaFor, padTerminal } from './pads';
import { isBoardId, type TangBoardId } from '../../../shared/boards';
import { addMissing, withSupply } from './supply';
import { LED_COLORS, partById, partPins, partSupplyPins } from './catalog';
import type { Options } from './devices';
import type { LabLayout, LabPart, LabWire, Turn } from './runtime';
import { t } from '../../../shared/i18n';
import { LAB_LAYOUT_VERSION } from '../../../shared/project-backup';
import { analogSensors } from './analog-sensors';
import { circuitPart, resolveConnections, toProject } from '../../components/lab/reference/bridge';
import {
  breadboardRows,
  breadboardStrip,
  parseHole,
} from '../../components/lab/reference/shared/breadboard';
import {
  hasSingleRowHeader,
  leadHoles,
  leadOffsets,
  mountLinks,
} from '../../components/lab/reference/shared/mount';
import { dockedHoles } from '../../components/lab/reference/src/mcu/scene/layout';
import { freeSpot, terminalOwner, terminalPin } from './layout-ops';

export { LAB_LAYOUT_VERSION };

const color = (name: string) => LED_COLORS.find((item) => item.label === t(name))!.value;
const CAPS = { red: '#e5484d', green: '#30a46c', blue: '#3e63dd', yellow: '#f5c518' };

interface Legacy {
  def: string;
  opts?: Options;
  /** Pins that were renamed when the variants merged. */
  pins?: Record<string, string>;
}
/** Parts that were separate variants before they became properties of one part. */
export const LEGACY_PARTS: Record<string, Legacy> = {
  'led-red': { def: 'led', opts: { color: color('Красный') } },
  'led-green': { def: 'led', opts: { color: color('Зелёный') } },
  'led-yellow': { def: 'led', opts: { color: color('Жёлтый') } },
  'led-blue': { def: 'led', opts: { color: color('Синий') } },
  'led-white': { def: 'led', opts: { color: color('Белый') } },
  'led-orange': { def: 'led', opts: { color: color('Оранжевый') } },
  'led-pink': { def: 'led', opts: { color: color('Розовый') } },
  'led-ir': { def: 'led', opts: { color: color('Инфракрасный') } },
  'rgb-cc': { def: 'rgb', opts: { common: 'cathode' } },
  'rgb-ca': { def: 'rgb', opts: { common: 'anode' } },
  bar8: { def: 'bar', opts: { count: 8, color: color('Зелёный') } },
  bar10: { def: 'bar', opts: { count: 10, color: color('Оранжевый') } },
  'seg1-red-cc': { def: 'seg1', opts: { color: color('Красный'), common: 'cathode' } },
  'seg1-red-ca': { def: 'seg1', opts: { color: color('Красный'), common: 'anode' } },
  'seg1-green-cc': { def: 'seg1', opts: { color: color('Зелёный'), common: 'cathode' } },
  'seg1-blue-cc': { def: 'seg1', opts: { color: color('Синий'), common: 'cathode' } },
  'seg2-cc': { def: 'segn', opts: { digits: 2, common: 'cathode' } },
  'seg4-cc': { def: 'segn', opts: { digits: 4, common: 'cathode' } },
  'seg4-ca': { def: 'segn', opts: { digits: 4, common: 'anode' } },
  matrix8: { def: 'matrix', opts: { size: '8x8', color: color('Красный') } },
  matrix5x7: { def: 'matrix', opts: { size: '5x7', color: color('Зелёный') } },
  'btn-red': { def: 'button', opts: { color: CAPS.red } },
  'btn-green': { def: 'button', opts: { color: CAPS.green } },
  'btn-blue': { def: 'button', opts: { color: CAPS.blue } },
  'btn-yellow': { def: 'button', opts: { color: CAPS.yellow } },
  'btn-arcade': { def: 'button', opts: { color: CAPS.red, size: 'large' } },
  dip4: { def: 'dip', opts: { count: 4 } },
  dip8: { def: 'dip', opts: { count: 8 } },
  keypad4x4: { def: 'keypad', opts: { layout: '4x4' } },
  keypad3x4: { def: 'keypad', opts: { layout: '3x4' } },
  thumbwheel: { def: 'rotary', opts: { range: 9 } },
  'hex-switch': { def: 'rotary', opts: { range: 15 } },
  'const-1': { def: 'const', opts: { level: '1' }, pins: { '1': 'OUT' } },
  'const-0': { def: 'const', opts: { level: '0' }, pins: { '0': 'OUT' } },
  'buzzer-active': { def: 'buzzer', opts: { type: 'active' } },
  'buzzer-passive': { def: 'buzzer', opts: { type: 'passive' } },
  analyzer4: { def: 'analyzer', opts: { channels: 4 } },
  analyzer8: { def: 'analyzer', opts: { channels: 8 } },
};

const isTurn = (value: unknown): value is Turn =>
  value === 0 || value === 1 || value === 2 || value === 3;

/** A wire of the first format: a pin of a part and a contact of the board by its number. */
interface OldWire {
  id?: unknown;
  part?: unknown;
  pin?: unknown;
  fpga?: unknown;
  color?: unknown;
}

/**
 * A saved bench in any earlier format, turned into the current one: variants are mapped to
 * their merged part with properties, wires become wires between terminals, and a bench that
 * was powered by the table gets its supply wired. Benches of the first format had their own
 * coordinates (a flat table), which have no meaning on the new one: their parts are set out
 * again, keeping which pin is wired to which contact. Returns null when the value is not a
 * bench at all.
 */
export function migrateLayout(raw: unknown, target?: TangBoardId): LabLayout | null {
  const value = raw as {
    version?: unknown;
    board?: unknown;
    parts?: unknown;
    wires?: unknown;
  } | null;
  if (!value || !Array.isArray(value.parts) || !Array.isArray(value.wires)) return null;
  const board = value.board;
  if (board !== undefined && (!isBoardId(board) || board === 'saylinx')) return null;
  if (target && (board ?? 'tangnano20k') !== target) return null;
  const renamed = new Map<string, Record<string, string>>();
  const parts: LabPart[] = [];
  let flat = false;
  for (const item of value.parts as (Partial<LabPart> & { rot?: unknown })[]) {
    if (typeof item?.def !== 'string' || typeof item.uid !== 'string') continue;
    const legacy = LEGACY_PARTS[item.def];
    const def = partById.get(legacy?.def ?? item.def);
    if (!def) continue;
    // The saved state wins over what the old variant implied (an edited polarity, say).
    const { power: _power, ...kept } = { ...legacy?.opts, ...(item.opts as Options | undefined) };
    const opts: Options = kept;
    if (legacy?.pins) renamed.set(item.uid, legacy.pins);
    if (item.rot !== undefined) flat = true;
    const mount =
      typeof item.mount?.on === 'string' && typeof item.mount.hole === 'string'
        ? { on: item.mount.on, hole: item.mount.hole }
        : undefined;
    parts.push({
      uid: item.uid,
      def: def.id,
      x: Number.isFinite(item.x) ? item.x! : 0,
      y: Number.isFinite(item.y) ? item.y! : 0,
      turn: isTurn(item.turn) ? item.turn : 0,
      ...(typeof item.label === 'string' && item.label ? { label: item.label } : {}),
      ...(mount && !flat ? { mount } : {}),
      ...(def.id === 'sr595' && mount && item.checkMount === true ? { checkMount: true } : {}),
      opts,
    });
  }
  const wires: LabWire[] = [];
  const known = new Set(parts.map((part) => part.uid));
  for (const wire of value.wires as (Partial<LabWire> & OldWire)[]) {
    const color = typeof wire?.color === 'string' ? { color: wire.color } : {};
    const id = typeof wire?.id === 'string' ? wire.id : `wire-${wires.length}`;
    if (typeof wire.from === 'string' && typeof wire.to === 'string') {
      // Both ends have to be somewhere: a part that is gone takes its wires with it.
      const owners = [wire.from, wire.to].map((end) => end.slice(0, end.indexOf(':')));
      if (owners.every((owner) => owner === 'board' || known.has(owner)))
        wires.push({ id, from: wire.from, to: wire.to, ...color });
      continue;
    }
    // The first format.
    const part = parts.find((item) => item.uid === wire.part);
    if (!part || typeof wire.pin !== 'string' || typeof wire.fpga !== 'number') continue;
    const pin = renamed.get(part.uid)?.[wire.pin] ?? wire.pin;
    const def = partById.get(part.def)!;
    if (
      !partPins(def, part.opts).some((item) => item[0] === pin) &&
      !(def.id === 'seg1' && (pin === 'VCC' || pin === 'GND'))
    )
      continue;
    wires.push({ id, from: `${part.uid}:${pin}`, to: padTerminal(wire.fpga, board), ...color });
  }
  const dock = (value as { dock?: { on?: unknown; column?: unknown } }).dock;
  const docked =
    typeof dock?.on === 'string' &&
    Number.isInteger(dock.column) &&
    parts.some((part) => part.uid === dock.on);
  const layout: LabLayout = {
    ...(board ? { board } : {}),
    version: LAB_LAYOUT_VERSION,
    parts,
    wires,
    ...(docked ? { dock: { on: dock.on as string, column: dock.column as number } } : {}),
  };
  const legacyMounts =
    value.version === undefined ||
    value.version === 1 ||
    value.version === 2 ||
    value.version === 3;
  if (legacyMounts) migrateMounts(layout, value.version);
  if (!flat && (legacyMounts || value.version === 4)) migrateAnalogMounts(layout, legacyMounts);
  // A flat bench is set out again; one in the current format stays as it is.
  return flat ? withSupply(addMissing(layout)) : layout;
}

function sr595Evidence(connections: ReturnType<typeof resolveConnections>, uid: string) {
  const headerByFpga = headerByFpgaFor(connections.board);
  const pins = connections.wires.filter((wire) => wire.part === uid);
  const rails = new Map(pins.map(({ pin, fpga }) => [pin, headerByFpga.get(fpga)?.rail]));
  const vcc = rails.get('VCC');
  const powered = vcc === '3V3' || vcc === '5V';
  const power = Number(powered) + Number(rails.get('GND') === 'GND');
  const wrong = pins.some(({ pin, fpga }) => {
    const rail = rails.get(pin);
    if (pin === 'VCC') return !powered;
    if (pin === 'GND') return rail !== 'GND';
    return pin === 'Q7S' && fpga < 0;
  });
  const required = pins.filter(
    ({ pin, fpga }) => ['DS', 'SHCP', 'STCP'].includes(pin) && fpga >= 0,
  ).length;
  const wireIds = new Set(pins.flatMap(({ id }) => connections.netWires.get(id) ?? []));
  return {
    power,
    required,
    invalid: wrong || connections.shorts.some(({ nets }) => nets.some((id) => wireIds.has(id))),
  };
}

function fitsSr595Better(a: ReturnType<typeof sr595Evidence>, b: ReturnType<typeof sr595Evidence>) {
  if (a.invalid) return false;
  if (b.invalid) return a.power > 0 || a.required > 0;
  if (a.power === 2 && b.power < 2) return true;
  return b.power === 0 && b.required === 0 && (a.power > 0 || a.required > 0);
}

function preserveMountLinks(wires: LabWire[], ids: Set<string>, links: [string, string][]) {
  for (const [from, to] of links) {
    if (
      wires.some(
        (wire) => (wire.from === from && wire.to === to) || (wire.to === from && wire.from === to),
      )
    )
      continue;
    let id = `mount-${terminalOwner(from)}-${terminalPin(from)}`;
    while (ids.has(id)) id += '-';
    ids.add(id);
    wires.push({ id, from, to });
  }
}

/** AO used to be a separate socket, with only OUT, VCC and GND joined to breadboard strips. */
function migrateAnalogMounts(layout: LabLayout, legacyMounts: boolean) {
  const sensors = layout.parts.filter(({ def, mount }) => mount && analogSensors[def]);
  if (!sensors.length) return;
  const project = toProject(layout);
  const boardValues = new Map(
    project.parts.filter(({ kind }) => kind === 'breadboard').map(({ id, value }) => [id, value]),
  );
  const mountedSensors = new Set(sensors.map(({ uid }) => uid));
  const contacts = new Map(
    sensors.map((part) => {
      const { on, hole } = part.mount!;
      const value = boardValues.get(on);
      const row = parseHole(hole)?.row;
      const validRow = row && breadboardRows.includes(row) && (part.turn & 1) === 0;
      const oldHoles =
        value !== undefined && (validRow || legacyMounts)
          ? leadHoles(circuitPart(part), hole, value, [0, 1, 2])
          : null;
      return [part.uid, (oldHoles ?? []).map((name) => `${on}:${name}`)];
    }),
  );
  const wired = new Set(layout.wires.flatMap(({ from, to }) => [from, to]));
  const occupied = new Set([
    ...wired,
    ...dockedHoles(project),
    ...mountLinks(project).flatMap(([lead, hole]) =>
      mountedSensors.has(terminalOwner(lead)) ? [] : [hole],
    ),
    ...[...contacts.values()].flat(),
  ]);
  const ids = new Set(layout.wires.map((wire) => wire.id));
  for (const part of sensors) {
    const { on, hole } = part.mount!;
    const value = boardValues.get(on);
    const old = contacts.get(part.uid)!;
    const next = value === undefined ? null : leadHoles(circuitPart(part), hole, value);
    if (
      value !== undefined &&
      next?.length === 4 &&
      old.every((lead, i) => lead === `${on}:${next[i]}`) &&
      old.length === 3 &&
      !wired.has(`${part.uid}:AO`)
    ) {
      const strip = breadboardStrip(value, next[3]!).map((name) => `${on}:${name}`);
      if (strip.length && strip.every((terminal) => !occupied.has(terminal))) {
        occupied.add(`${on}:${next[3]}`);
        continue;
      }
    }
    preserveMountLinks(
      layout.wires,
      ids,
      old.map((terminal, i) => [`${part.uid}:${['OUT', 'VCC', 'GND'][i]}`, terminal]),
    );
    delete part.mount;
    const nearby = { ...layout, parts: layout.parts.filter((item) => item !== part) };
    Object.assign(part, freeSpot(nearby, part.def, part.turn));
  }
}

function migrateMounts(layout: LabLayout, version: unknown) {
  const unversioned = version === undefined;
  const { parts, wires } = layout;
  const ids = new Set(wires.map((wire) => wire.id));
  const boards = new Map(
    parts.filter((part) => part.def === 'breadboard').map((part) => [part.uid, part]),
  );
  for (const part of parts) {
    if (analogSensors[part.def]) continue;
    const seg = unversioned && part.def === 'seg1';
    const ring = version !== 2 && version !== 3 && part.def === 'ring';
    const dip = version !== 3 && part.def === 'dip' && !!part.mount;
    const mount = part.mount;
    const board = mount && boards.get(mount.on);
    const value = board ? circuitPart(board).value : 0;
    const model = circuitPart(part);
    // Keep the wiring of old placements whose header cannot physically fit those holes.
    const header =
      mount && board && hasSingleRowHeader(model.kind) && !leadHoles(model, mount.hole, value);
    if (
      !ring &&
      !seg &&
      !dip &&
      !header &&
      !(unversioned && ['sr595', 'sr165', 'pcf8574', 'adc-mcp3008'].includes(part.def))
    )
      continue;
    if (ring && !part.mount) continue;
    const def = partById.get(part.def)!;
    const pins = partPins(def, part.opts).map(([pin]) => pin);
    const legacyOffsets = seg ? leadOffsets(model.kind) : pins.map((_, i) => i);
    const oldHoles = board && mount && leadHoles(model, mount.hole, value, legacyOffsets);
    if (part.def === 'sr595' && mount) {
      const currentHoles = board && leadHoles(model, mount.hole, value);
      if (oldHoles && currentHoles && board) {
        const legacy = oldHoles.map((hole, i) => ({
          id: `legacy-sr595-${part.uid}-${i}`,
          from: `${part.uid}:${pins[i]}`,
          to: `${board.uid}:${hole}`,
        }));
        const old = sr595Evidence(
          resolveConnections({
            ...layout,
            parts: parts.map((item) => (item === part ? { ...part, mount: undefined } : item)),
            wires: [...wires, ...legacy],
          }),
          part.uid,
        );
        const current = sr595Evidence(resolveConnections(layout), part.uid);
        if (fitsSr595Better(current, old)) continue;
        if (!fitsSr595Better(old, current)) {
          part.checkMount = true;
          continue;
        }
      } else if (!oldHoles) {
        if (!currentHoles) part.checkMount = true;
        continue;
      }
    }
    if (oldHoles && board) {
      const holes =
        seg && partSupplyPins(def, part.opts)[0][2] === 'vcc'
          ? [...oldHoles.slice(0, -2), oldHoles.at(-1)!]
          : oldHoles;
      preserveMountLinks(
        wires,
        ids,
        pins.map((pin, index) => [`${part.uid}:${pin}`, `${board.uid}:${holes[index]}`]),
      );
      delete part.mount;
      Object.assign(part, freeSpot(layout, part.def));
    } else if (ring) {
      delete part.mount;
      Object.assign(part, freeSpot(layout, part.def));
    } else if (mount && !seg) {
      continue;
    }
    if (!seg) continue;
    const anode = partSupplyPins(def, part.opts)[0][2] === 'vcc';
    const common = `${part.uid}:${anode ? 'VCC' : 'GND'}`;
    const obsolete = `${part.uid}:${anode ? 'GND' : 'VCC'}`;
    // Keep connections between other endpoints on the retired supply terminal.
    const other = wires.find((wire) => wire.from === obsolete || wire.to === obsolete);
    const joint =
      oldHoles && board
        ? `${board.uid}:${oldHoles[anode ? oldHoles.length - 2 : oldHoles.length - 1]}`
        : other?.from === obsolete
          ? other.to
          : other?.from;
    const rename = (terminal: string) => {
      const end = terminal === obsolete ? joint! : terminal;
      return end === common ? `${part.uid}:COM` : end;
    };
    for (let i = wires.length - 1; i >= 0; i--) {
      const wire = wires[i];
      wire.from = rename(wire.from);
      wire.to = rename(wire.to);
      if (wire.from === wire.to) wires.splice(i, 1);
    }
  }
}
