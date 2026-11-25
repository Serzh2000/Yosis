export const boards = {
  tangnano20k: { name: 'Tang Nano 20K', device: 'GW2AR-LV18QN88C8/I7' },
  saylinx: { name: 'Saylinx Cyclone IV', device: 'EP4CE6F17C8' },
} as const;

export type BoardId = keyof typeof boards;

export function isBoardId(value: unknown): value is BoardId {
  return typeof value === 'string' && Object.hasOwn(boards, value);
}

export function isConstraintsFile(name: string, board: BoardId): boolean {
  return board === 'saylinx' ? /\.(qsf|sdc)$/.test(name) : name.endsWith('.cst');
}
