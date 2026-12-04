// Parts plugged straight into breadboard holes. A mounted part's leads join the hole nets, so
// it needs no jumpers; its position on the bench follows the breadboard.
import { t } from '../../../../../shared/i18n';
import {
  breadboardRows,
  breadboardSize,
  holeName,
  parseHole,
  HOLE_PITCH,
  rowInPitches,
  type BreadboardRow,
} from './breadboard';
import { lookOf, partCatalog, partPinNames, type PartKind } from './catalog';
import type { CircuitPart, McuProject } from './mcu';
import { canMount, hasAuxiliaryAnalogPin, moduleProfiles, splitPin } from './physical';

export interface Mount {
  /** Id of the breadboard part. */
  on: string;
  /** Hole of the first lead, e.g. "e12". */
  hole: string;
}
export type Turn = 0 | 1 | 2 | 3;

/**
 * Lead positions of discrete components relative to the first lead: a column offset, or
 * [column, row] for packages that straddle the centre gap (DIP). Modules use one column per
 * header pin.
 */
type Lead = number | [number, number];
const segmentLeads: Record<string, Lead> = {
  a: 0,
  b: 1,
  c: [0, -1],
  d: [-2, -1],
  e: [-3, -1],
  f: -2,
  g: -3,
  dp: [1, -1],
  GND: -1,
  VCC: [-1, -1],
  COM: -1,
};
export function setSegmentLeads(kind: PartKind, pins: string[]) {
  leadColumns[kind] = [...pins.map((pin) => segmentLeads[pin]), [-1, -1]];
}
export const switchLooks = new Set<PartKind>([
  'button',
  'latchbtn',
  'slideswitch',
  'toggleswitch',
  'rockerswitch',
  'dip',
]);
export function setSwitchLeads(kind: PartKind, pins: string[]) {
  const dip = lookOf(kind) === 'dip';
  const switchLeads: Record<string, Lead> = { OUT: 0, VCC: 1, GND: 2 };
  const lastSignal = pins.length - 3;
  leadColumns[kind] = pins.map((pin, index) => {
    if (!dip) return switchLeads[pin];
    if (pin === 'VCC') return [0, 1];
    if (pin === 'GND') return [lastSignal, 1];
    return index;
  });
}
export const hasLeadOffsets = (kind: PartKind) => Object.hasOwn(leadColumns, kind);
/** DIP package: pin 1 bottom-left (row f side), counting anticlockwise seen from above. */
const dip = (pins: number): Lead[] =>
  Array.from({ length: pins }, (_, i) =>
    i < pins / 2 ? [i, 0] : ([pins - 1 - i, -1] as [number, number]),
  );
const leadColumns: Partial<Record<PartKind, Lead[]>> = {
  led: [0, 1],
  resistor: [0, 4],
  button: [0, 2],
  potentiometer: [0, 2, 4],
  buzzer: [0, 3],
  rgb: [0, 1, 2, 3],
  tact12: [0, 2],
  latchbtn: [0, 2],
  slideswitch: [0, 1, 2],
  trimpot: [0, 1, 2],
  piezo: [0, 3],
  switch: [0, 2],
  toggleswitch: [0, 2],
  rockerswitch: [0, 2],
  // Common-cathode digit, pins A..G, DP, COM; top row G F COM A B, bottom row E D COM C DP.
  seg7: [0, 1, [0, 1], [-2, 1], [-3, 1], -2, -3, [1, 1], -1],
  // Switch n joins nA (top row) with nB straight across the gap.
  dip: [0, [0, 1], 1, [1, 1], 2, [2, 1], 3, [3, 1]],
  chip595: dip(16),
  chip165: dip(16),
};
/** Modules that can stand on their edge, sensor side forward, on a right-angle header. */
export const uprightKinds = new Set<PartKind>(['hcsr04', 'pir', 'irobstacle', 'flame', 'ldr']);
/** Instruments that stand on the table by themselves and are never plugged in. */
export const standaloneKinds = new Set<PartKind>(['scope']);
/** Components drawn bare (leads in the holes) rather than as a module on header pins. */
export const discreteKinds = new Set<PartKind>(Object.keys(leadColumns) as PartKind[]);
const splitMountLooks = new Set<PartKind>(['shift595', 'shift165', 'pcf8574', 'ads1115']);
export function hasSingleRowHeader(kind: PartKind) {
  const look = lookOf(kind);
  return (
    canMount(kind) &&
    !discreteKinds.has(look) &&
    !hasLeadOffsets(kind) &&
    !splitMountLooks.has(look) &&
    !['pcf8591', 'mcp23017', 'pca9685', 'levelshift', 'nrf24'].includes(look) &&
    partCatalog[kind].layout !== 'ends'
  );
}

export function leadOffsets(kind: PartKind): [number, number][] {
  return (leadColumns[kind] ?? partCatalog[kind].pins.map((_, i) => i)).map((lead) =>
    typeof lead === 'number' ? [lead, 0] : lead,
  );
}

/** Holes taken by each lead, in pin order, or null if the part does not fit there. */
export function leadHoles(
  part: Pick<CircuitPart, 'kind' | 'turn'>,
  hole: string,
  boardValue: number,
  legacyOffsets?: Lead[],
): string[] | null {
  const anchor = parseHole(hole);
  if (!anchor || part.kind === 'breadboard' || standaloneKinds.has(part.kind)) return null;
  const { columns, boards } = breadboardSize(boardValue);
  if (anchor.board >= boards) return null;
  const turn = (part.turn ?? 0) & 3,
    rowIndex = breadboardRows.indexOf(anchor.row);
  const look = lookOf(part.kind);
  const labDip = look === 'dip' && part.kind !== look;
  const singleRow = hasSingleRowHeader(part.kind);
  if (!legacyOffsets && (labDip || splitMountLooks.has(look) || singleRow)) {
    if (rowIndex < 0) return null;
    const count = partCatalog[part.kind].pins.length - Number(hasAuxiliaryAnalogPin(part.kind));
    const depth = moduleProfiles[part.kind]?.size[1] ?? moduleProfiles[look]?.size[1] ?? 0;
    const pads = labDip
      ? leadOffsets(part.kind).map(([column, row]) => ({ x: column, z: row * 3 }))
      : Array.from({ length: count }, (_, i) => {
          if (singleRow) return { x: i, z: 0 };
          const pin = splitPin(i, count, depth, part.kind);
          return { x: pin.x / HOLE_PITCH, z: pin.z / HOLE_PITCH };
        });
    const first = pads[0];
    if (!first) return null;
    const holes: string[] = [];
    for (const pin of pads) {
      const x = pin.x - first.x;
      const z = pin.z - first.z;
      const [dx, dz] = turn === 0 ? [x, z] : turn === 1 ? [-z, x] : turn === 2 ? [-x, -z] : [z, -x];
      const column = Math.round(anchor.column + dx);
      const row = [...breadboardRows].findIndex(
        (_, i) => Math.abs(rowInPitches(i) - rowInPitches(rowIndex) - dz) < 1e-6,
      );
      if (Math.abs(column - anchor.column - dx) > 1e-6 || column < 1 || column > columns || row < 0)
        return null;
      holes.push(holeName({ ...anchor, row: breadboardRows[row] as BreadboardRow, column }));
    }
    return new Set(holes.map(strip)).size === count ? holes : null;
  }
  const holes: string[] = [];
  const offsets = legacyOffsets
    ? legacyOffsets.map((lead) => (typeof lead === 'number' ? [lead, 0] : lead))
    : leadOffsets(part.kind);
  for (const [c, r] of offsets) {
    // Quarter turns rotate the (column, row) offset; rows grow towards j.
    const [dc, dr] = turn === 0 ? [c, r] : turn === 1 ? [-r, c] : turn === 2 ? [-c, -r] : [r, -c];
    const column = anchor.column + dc;
    let row: BreadboardRow = anchor.row;
    if (dr) {
      // Across the rows a–j only; rails run the other way.
      const next = rowIndex + dr;
      if (rowIndex < 0 || next < 0 || next >= breadboardRows.length) return null;
      row = breadboardRows[next] as BreadboardRow;
    }
    if (column < 1 || column > columns) return null;
    holes.push(holeName({ board: anchor.board, row, column }));
  }
  // A package that spans two rows must straddle the centre gap, or its pins would short.
  if (offsets.some(([, r]) => r !== 0)) {
    const strips = holes.map((hole) => strip(hole));
    if (new Set(strips).size !== strips.length) return null;
  }
  return holes;
}

/** Physical tactile switch legs: two pairs internally tied to the two logical contacts. */
export function contactHoles(
  part: Pick<CircuitPart, 'kind' | 'turn'>,
  hole: string,
  value: number,
) {
  const holes = leadHoles(part, hole, value);
  if (!holes) return null;
  const pins = partCatalog[part.kind].pins;
  const contacts = holes.map((hole, pin) => ({
    hole,
    pin: pin < pins.length ? pin : pins.indexOf('COM'),
  }));
  if (!['button', 'tact12', 'latchbtn'].includes(part.kind)) return contacts;
  const sideways = ((part.turn ?? 0) & 1) === 1;
  for (const direction of [3, -3]) {
    const extra = holes.map((h, pin) => {
      const parsed = parseHole(h)!;
      if (sideways) parsed.column += direction;
      else {
        const row = breadboardRows.indexOf(parsed.row),
          next = row + direction;
        if (row < 0 || next < 0 || next >= 10 || Math.floor(row / 5) !== Math.floor(next / 5))
          return null;
        parsed.row = breadboardRows[next] as BreadboardRow;
      }
      if (parsed.column < 1 || parsed.column > breadboardSize(value).columns) return null;
      return { hole: holeName(parsed), pin };
    });
    if (extra.every((p) => p !== null)) return [...contacts, ...extra];
  }
  return null;
}

/** Lead-to-hole connections of all mounted parts. */
export function mountLinks(project: Pick<McuProject, 'parts'>): [string, string][] {
  const boards = new Map(
    project.parts.filter((p) => p.kind === 'breadboard').map((p) => [p.id, p]),
  );
  const links: [string, string][] = [];
  for (const part of project.parts) {
    if (!part.mount) continue;
    const board = boards.get(part.mount.on);
    const holes = board && leadHoles(part, part.mount.hole, board.value);
    if (!holes) continue;
    const contacts =
      contactHoles(part, part.mount.hole, board!.value) ??
      holes.map((hole, pin) => ({ hole, pin }));
    const names = partPinNames(part);
    contacts.forEach(({ hole, pin }) =>
      links.push([`${part.id}:${names[pin]}`, `${board!.id}:${hole}`]),
    );
  }
  return links;
}

/** Holes already used by mounted leads, keyed by breadboard id. */
export function occupiedHoles(project: Pick<McuProject, 'parts'>, except = '') {
  const taken = new Map<string, Set<string>>();
  for (const [lead, hole] of mountLinks(project)) {
    if (except && lead.startsWith(`${except}:`)) continue;
    const [board, name] = [hole.slice(0, hole.indexOf(':')), hole.slice(hole.indexOf(':') + 1)];
    taken.set(board, (taken.get(board) ?? new Set()).add(name));
  }
  return taken;
}

/** Column strip a hole belongs to: one per column and half, or a whole rail. */
function strip(hole: string) {
  const parsed = parseHole(hole);
  if (!parsed) return '';
  if (!breadboardRows.includes(parsed.row)) return `${parsed.board}|${parsed.row}`;
  return `${parsed.board}|${'abcde'.includes(parsed.row) ? 0 : 1}|${parsed.column}`;
}
/** First free spot on a breadboard for a new part, keeping a free column between parts. */
export function freeMount(
  project: Pick<McuProject, 'parts'> & Partial<Pick<McuProject, 'wires'>>,
  part: Pick<CircuitPart, 'kind' | 'turn'>,
  /** Lets the caller refuse a place for reasons the holes do not show, such as a body in the way. */
  accept: (mount: Mount) => boolean = () => true,
): Mount | null {
  if (!canMount(part.kind)) return null;
  for (const board of project.parts.filter((p) => p.kind === 'breadboard')) {
    const wireHoles = (project.wires ?? [])
      .flatMap((wire) => [wire.from, wire.to])
      .filter((terminal) => terminal.startsWith(`${board.id}:`))
      .map((terminal) => terminal.slice(board.id.length + 1));
    const used = new Set(
        [...(occupiedHoles(project).get(board.id) ?? []), ...wireHoles].flatMap((hole) => {
          const parsed = parseHole(hole)!;
          return [-1, 0, 1].map((d) => strip(holeName({ ...parsed, column: parsed.column + d })));
        }),
      ),
      { columns, boards } = breadboardSize(board.value);
    for (let b = 0; b < boards; b++)
      // A module hangs its body behind its header, towards row a. Its header goes to the lower half,
      // so that the jumpers of its pins can use the holes in front of it, not those under its body.
      for (const row of (discreteKinds.has(lookOf(part.kind))
        ? ['e', 'f', 'j']
        : ['f', 'j', 'e']) as BreadboardRow[])
        for (let column = 2; column <= columns; column++) {
          const hole = holeName({ board: b as 0 | 1, row, column }),
            holes = contactHoles(part, hole, board.value);
          if (holes && holes.every((h) => !used.has(strip(h.hole)))) {
            const found = { on: board.id, hole };
            if (accept(found)) return found;
          }
        }
  }
  return null;
}

/** A valid physical placement can still join both ends of a component to one strip. */
export function mountWarning(part: CircuitPart, mount: Mount, boardValue: number) {
  if (!['led', 'resistor', 'rgb'].includes(part.kind)) return '';
  const holes = leadHoles(part, mount.hole, boardValue) ?? [];
  const names = partPinNames(part);
  for (let i = 0; i < holes.length; i++)
    for (let j = i + 1; j < holes.length; j++)
      if (strip(holes[i]!) === strip(holes[j]!))
        return t('{a} и {b} попадают в один электрический узел', { a: names[i]!, b: names[j]! });
  return '';
}

/** Drops jumpers and mounts that point at holes a smaller breadboard no longer has. */
export function pruneProject<T extends McuProject>(project: T, terminals: Set<string>): T {
  const boards = new Map(
    project.parts.filter((p) => p.kind === 'breadboard').map((p) => [p.id, p]),
  );
  const parts = project.parts.map((part) => {
    if (!part.mount) return part;
    const board = boards.get(part.mount.on);
    if (board && leadHoles(part, part.mount.hole, board.value)) return part;
    const { mount: _, ...rest } = part;
    void _;
    return rest;
  });
  return {
    ...project,
    parts,
    wires: project.wires.filter((wire) => terminals.has(wire.from) && terminals.has(wire.to)),
  };
}
