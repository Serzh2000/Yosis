import { headerTerminals } from './pads';
import { partSize } from '../../components/lab/reference/shared/catalog';
import type { BoardDock } from '../../components/lab/reference/shared/mcu';
import { boardPackages } from '../../components/lab/reference/src/mcu/scene/board-packages';
import {
  PITCH,
  PX,
  boardLayout,
  dockOffsetZ,
} from '../../components/lab/reference/src/mcu/scene/layout';
import { isCarrier, type TangBoardId } from '../../../shared/boards';
import type { LabLayout } from './runtime';

/** Initial breadboard, beside a carrier or under a Nano. */
export const BENCH_BREADBOARD = 'bb1';
/** Column of the breadboard in which the first pin of the board stands. */
export const DOCK_COLUMN = 3;
const COLUMNS = 63;

/**
 * A Nano starts plugged into the breadboard. Larger boards have separate carriers
 * with accessible connectors, so wires go straight to their header pads.
 */
export function defaultBench(board: TangBoardId = 'tangnano20k'): LabLayout {
  const anchor = boardLayout(board).center,
    pack = boardPackages[board],
    size = partSize('breadboard'),
    // The breadboard is placed so that the board, which follows it, stays where the bench is framed.
    centre = isCarrier(board)
      ? { x: anchor.x, z: anchor.z + pack.depth / 2 + 12 + (size.height * PX) / 2 }
      : {
          x: anchor.x + pack.first - (DOCK_COLUMN - (COLUMNS + 1) / 2) * PITCH,
          z: anchor.z + dockOffsetZ(board),
        };
  return {
    ...(board === 'tangnano20k' ? {} : { board }),
    parts: [
      {
        uid: BENCH_BREADBOARD,
        def: 'breadboard',
        x: Math.round(centre.x / PX - size.width / 2),
        y: Math.round(centre.z / PX - size.height / 2),
        turn: 0,
        opts: { columns: COLUMNS },
      },
    ],
    wires: [],
    ...(!isCarrier(board) ? { dock: { on: BENCH_BREADBOARD, column: DOCK_COLUMN } } : {}),
  };
}

/** What a pad is called on the board: `75`, `3V3`, `GND`. */
export const padName = (terminal: string) => terminal.slice(terminal.indexOf(':') + 1);

/**
 * The hole of the breadboard in the strip of a pin of the docked board that a jumper can reach:
 * in the row at the edge of the board, not under it. Undefined for a pad the board does not have.
 */
export function padHole(
  dock: BoardDock,
  name: string,
  board: TangBoardId = 'tangnano20k',
): string | undefined {
  if (isCarrier(board)) return undefined;
  const pack = boardPackages[board],
    layout = headerTerminals(board);
  for (const [labels, row] of [
    [layout.left, 'j'],
    [layout.right, 'a'],
  ] as const) {
    const index = labels.indexOf(`board:${name}`);
    if (index >= 0) return `${dock.on}:${row}${dock.column + pack.direction * index}`;
  }
  return undefined;
}
