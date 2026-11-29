import { HEADER_PINS } from '../board-parts';

/** Supply pads of the headers. Their place is from Sipeed's pinout card of the board. */
export type Rail = '5V' | '3V3' | 'GND';
const RAILS: Record<'top' | 'bottom', Record<number, Rail>> = {
  top: { 0: '5V', 1: 'GND', 14: 'GND', 15: '3V3' },
  bottom: { 18: '3V3', 19: 'GND' },
};
export interface Pad {
  /** FPGA pin number; a supply pad has a negative number of its own so wires can name it. */
  fpga: number;
  rail?: Rail;
  row: 'top' | 'bottom';
  index: number;
}
/** Pads of the two headers as they sit on the real board, pin 1 at the USB end. */
export const HEADER: Pad[] = (['top', 'bottom'] as const).flatMap((row) =>
  HEADER_PINS[row === 'top' ? 'J5' : 'J6'].map((fpga, index) => ({
    fpga: fpga ?? -(row === 'top' ? 1 : 101) - index,
    ...(fpga === null ? { rail: RAILS[row][index] } : {}),
    row,
    index,
  })),
);
export const headerByFpga = new Map(HEADER.map((pad) => [pad.fpga, pad] as const));

/** The prefix of the terminals of the FPGA board in wires: `board:75`, `board:3V3`. */
export const BOARD_TERMINAL = 'board';
/** The first pad keeps the original terminal id for saved wires. */
export const padTerminal = (fpga: number): string => {
  const pad = headerByFpga.get(fpga);
  if (!pad?.rail) return `${BOARD_TERMINAL}:${fpga}`;
  const first = HEADER.find((item) => item.rail === pad.rail);
  const suffix = first === pad ? '' : `@${pad.row}-${pad.index}`;
  return `${BOARD_TERMINAL}:${pad.rail}${suffix}`;
};
const padsByTerminal = new Map(HEADER.map((pad) => [padTerminal(pad.fpga), pad]));
export const terminalPad = (terminal: string): Pad | undefined => padsByTerminal.get(terminal);

/** Contacts on the same rail share one electrical net. */
export function boardNet(terminal: string): string {
  const rail = terminalPad(terminal)?.rail;
  return rail ? `${BOARD_TERMINAL}:${rail}` : terminal;
}
export const padLabel = (pad: Pad) => pad.rail ?? String(pad.fpga);
