import { RequestError } from './errors';
import { isBoardId, type BoardId, type TangBoardId } from './boards';
import { terminalPad } from './tang-headers';
import { validateProject } from './project-validation';
import { MAX_BENCH_BYTES } from './project-limits';
import type { Project } from './types';

export const LAB_LAYOUT_VERSION = 5;

export interface LabPart {
  uid: string;
  def: string;
  x: number;
  y: number;
  turn: 0 | 1 | 2 | 3;
  label?: string;
  mount?: { on: string; hole: string };
  /** An unversioned 74HC595 mount could match either historical footprint. */
  checkMount?: true;
  opts: Record<string, unknown>;
}

export interface LabWire {
  id: string;
  from: string;
  to: string;
  color?: string;
}

export interface LabLayout {
  /** Omitted by the original 20K format. Numbered pins are specific to this board. */
  board?: TangBoardId;
  version?: number;
  parts: LabPart[];
  wires: LabWire[];
  /** The FPGA board stands on this breadboard with its pins in the holes. */
  dock?: { on: string; column: number };
}

export interface ProjectBackup extends Project {
  labBench?: LabLayout;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Validate the portable format without relying on browser simulation or rendering modules. */
export function validateLabBench(value: unknown): LabLayout {
  if (
    !object(value) ||
    (value.board !== undefined && (!isBoardId(value.board) || value.board === 'saylinx')) ||
    value.version !== LAB_LAYOUT_VERSION ||
    !Array.isArray(value.parts) ||
    !Array.isArray(value.wires) ||
    !value.parts.every(
      (part: unknown) =>
        object(part) &&
        typeof part.uid === 'string' &&
        typeof part.def === 'string' &&
        Number.isFinite(part.x) &&
        Number.isFinite(part.y) &&
        [0, 1, 2, 3].includes(part.turn as number) &&
        (part.label === undefined || typeof part.label === 'string') &&
        (part.mount === undefined ||
          (object(part.mount) &&
            typeof part.mount.on === 'string' &&
            typeof part.mount.hole === 'string')) &&
        (part.checkMount === undefined || part.checkMount === true) &&
        object(part.opts),
    ) ||
    !value.wires.every(
      (wire: unknown) =>
        object(wire) &&
        typeof wire.id === 'string' &&
        typeof wire.from === 'string' &&
        typeof wire.to === 'string' &&
        (wire.color === undefined || typeof wire.color === 'string'),
    ) ||
    (value.dock !== undefined &&
      (!object(value.dock) ||
        typeof value.dock.on !== 'string' ||
        !Number.isInteger(value.dock.column)))
  )
    throw new RequestError('Некорректный или неподдерживаемый формат стола лаборатории.');
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_BENCH_BYTES)
    throw new RequestError('Стол лаборатории превышает 512 КБ.', 413);
  const layout = value as unknown as LabLayout;
  for (const { from, to } of layout.wires) {
    for (const end of [from, to]) {
      if (end.startsWith('board:') && !terminalPad(end, layout.board))
        throw new RequestError('В макете есть провод к недоступному контакту платы.');
    }
  }
  return layout;
}

/** Never reinterpret a saved pin number as the same signal on a different board. */
export function bindLabBoard(layout: LabLayout, board: BoardId): LabLayout {
  // Before profiles existed the only lab was the 20K. A bare layout is always its layout.
  if ((layout.board ?? 'tangnano20k') !== board)
    throw new RequestError('Макет лаборатории создан для другой платы.');
  return layout;
}

export function validateProjectBackup(value: unknown): ProjectBackup {
  const project = validateProject(value);
  const labBench = (value as Record<string, unknown>).labBench;
  return labBench === undefined
    ? project
    : { ...project, labBench: bindLabBoard(validateLabBench(labBench), project.board) };
}
