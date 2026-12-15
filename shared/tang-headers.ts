import { boards, pinNumber, pinLocation, type TangBoardId } from './boards';

/** The two 20-pin headers, pin 1 first; a number is the FPGA package pin (the "GPIO"
 * number printed on pinout cards), null is a power or ground pin.
 * Source: litex-boards, platforms/sipeed_tang_nano_20k.py, `_connectors` J5 and J6. */
export const HEADER_PINS: Record<'J5' | 'J6', readonly (number | null)[]> = {
  J5: [null, null, 75, 80, 42, 41, 56, 54, 51, 48, 55, 49, 86, 79, null, null, 72, 71, 53, 52],
  J6: [73, 74, 76, 85, 77, 15, 16, 27, 28, 26, 25, 29, 30, 31, 17, 20, 19, 18, null, null],
};

/** Supply pads of the headers. Their place is from Sipeed's pinout card of the board. */
export type Rail = '5V' | '3V3' | 'GND';
const nano20kRails: Record<'top' | 'bottom', Record<number, Rail>> = {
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

// Mega/Console carriers share one row-major pinout per SDRAM connector.
// Source: litex_boards/extensions/sipeed.py, J0/J1/J2 mapped to physical balls.
// Some PMOD signals are also routed to the 40-pin headers. Keep their
// positions but expose each GPIO at a single seat on the bench.
function megaHeaders(consoleDock: boolean) {
  const rows: string[][] = [
    (
      'E14 C15 B13 A14 B16 5V A16 A20 A21 B18 C17 A19 D15 D16 F14 E17 ' +
      (consoleDock ? 'F21' : 'F19') +
      ' C20 D19 C19'
    ).split(' '),
    'E13 C14 C13 A13 B15 GND A15 B20 B21 B17 D17 A18 D14 E16 F13 F16 F15 D20 E19 C18'.split(' '),
  ];
  const shared = [
    'R19 U21 R17 T18 W17 5V W22 P17 N14 V20 Y22 AB22 AA21 AB20 AA18 Y19 T20 U18 R16 R14',
    'P19 T21 P16 R18 V17 GND W21 N17 N13 U20 Y21 AB21 AA20 AA19 AB18 Y18 N15 U17 P15 P14',
  ];
  const pmod = consoleDock
    ? ['V18 V19 G21 G22 GND 3V3', 'F18 E18 C22 B22 GND 3V3']
    : ['Y21 AB21 AA20 AA19 GND 3V3', 'Y22 AB22 AA21 AB20 GND 3V3'];
  const side = (i: number) => [
    ...rows[i],
    ...shared[i]
      .split(' ')
      .map((label, j) =>
        !consoleDock && j < 4 ? 'PMOD0' : !consoleDock && j >= 10 && j < 14 ? 'PMOD1' : label,
      ),
    ...pmod[i].split(' '),
  ];
  return { left: side(0), right: side(1) };
}

/** Sipeed pinout cards viewed from above with USB at the top. Keep physical holes even
 * for reserved pins, unmodelled supply rails and the BL702 debugger's own GPIOs. */
export const headerRows: Record<TangBoardId, { left: string[]; right: string[] }> = {
  // https://user-images.githubusercontent.com/1450143/133655492-532d5e9a-0635-4889-85c9-68683d06cae0.png
  tangnano: {
    left: '15 5V 5V 23 19 24 22 21 20 18 17 16 34 33 32 31 30 29 28 27'.split(' '),
    right: '14 GND GND 3V3 3V3 13 9 8 5 46 10 11 45 44 43 42 41 40 39 38'.split(' '),
  },
  tangmega138k: megaHeaders(false),
  tangconsole138k: megaHeaders(true),
  tangmega138kpro: {
    left: 'U16 U15 W21 P21 P23 5V T23 R25 W23 U24 AC26 AB25 AA25 Y26 L22 W26 U26 W20 V19 U22 M26 N17 L24 T24 GND 3V3 B24 D25 L18 H15 GND 3V3 B21 A20 A19 A18 GND 3V3'.split(
      ' ',
    ),
    right:
      'V16 V17 Y21 U17 P24 GND R23 T25 P25 V23 U25 AB26 AA24 Y25 M24 W25 V26 Y20 W19 V22 N18 N26 R16 R17 GND 3V3 C24 E25 L17 H14 GND 3V3 C21 B20 B19 A17 GND 3V3'.split(
        ' ',
      ),
  },
  tangnano20k: {
    left: HEADER_PINS.J5.map((n, i) => String(n ?? nano20kRails.top[i])),
    right: HEADER_PINS.J6.map((n, i) => String(n ?? nano20kRails.bottom[i])),
  },
  // https://wiki.sipeed.com/hardware/zh/tang/Tang-Nano-9K/assets/clip_image010.webp
  tangnano9k: {
    left: '38 37 36 39 25 26 27 28 29 30 33 34 40 35 41 42 51 53 54 55 56 57 68 69'.split(' '),
    right: '63 86 85 84 83 82 81 80 79 77 76 75 74 73 72 71 70 5V 48 49 31 32 GND 3V3'.split(' '),
  },
  // https://wiki.sipeed.com/hardware/zh/tang/Tang-Nano/assets/Tang_nano_4K_0813.jpg
  tangnano4k: {
    left: '15 5V GND GND 1V8 2 33 8 9 16 13 17 18 19 20 21 22 23 27 28 29 30'.split(' '),
    right: '14 7 4 3 6 3V3 2V5 44 46 1 48 47 43 42 41 40 39 10 35 34 32 31'.split(' '),
  },
  // https://wiki.sipeed.com/hardware/en/tang/Tang-Nano-1K/assets/1k-pin.png
  tangnano1k: {
    left: '13 5V 5V GND GND 47 45 46 11 9 10 24 23 22 18 17 16 15 27 28'.split(' '),
    right: '44 GND GND 3V3 3V3 BL27 BL26 BL23 40 41 38 39 42 35 34 20 19 29 30 31'.split(' '),
  },
  // Primer headers: outer row first, then inner. JTAG and occupied sockets
  // keep a physical position but cannot take a jumper in the lab.
  // https://github.com/litex-hub/litex-boards/blob/master/litex_boards/extensions/sipeed.py
  tangprimer20k: {
    left: '3V3 GND N8 N7 D11 B11 3V3 GND C12 A14 A15 E15 3V3 GND J16 M15 R11 P11 3V3 GND T9 P8 R8 P6'.split(
      ' ',
    ),
    right:
      '3V3 GND L9 N9 N6 A11 3V3 GND B12 B13 B14 D14 3V3 GND J14 M14 T12 T11 3V3 GND P9 T8 T7 T6'.split(
        ' ',
      ),
  },
  tangprimer20klite: {
    left: 'GND N7 A12 N8 N9 TCK TMS GND C11 C12 A14 A15 E15 F14 G14 J16 F13 M15 R13 R12 3V3 5V GND T5 T3 V01 E9 T15 T13 B10 H12 H13 K12 L13 R11 P11 G16 H16 K16 K15 3V3 GND F10 D10 R7 M6 3V3 GND J11 A9 E14 E15 T6 T7 T8 T9 GND 3V3 R16 P16 N16 L16 GND 3V3'.split(
      ' ',
    ),
    right:
      '3V3 N6 B11 L9 R9 TDI TDO C10 A11 B12 B13 B14 D14 F16 G15 J14 G12 M14 T14 P13 3V3 5V GND GND T4 VCC7 E8 C13 M11 A13 G11 J12 K13 K11 T12 T11 H15 H14 J15 K14 3V3 GND D11 E10 P7 L8 3V3 GND L12 C9 D16 F15 P6 R8 P8 P9 GND 3V3 P15 N15 N14 L14 GND 3V3'.split(
        ' ',
      ),
  },
  tangprimer25k: {
    left: 'K1 L2 J4 G2 L4 GND B2 F2 E1 E3 J1 G4 H1 K7 L7 L10 L9 J8 F7 J11 3V3 GND J5 H7 G8 G5 3V3 GND K5 L11 E10 A10 3V3 GND C10 B10 D10 G10'.split(
      ' ',
    ),
    right:
      'K2 L1 K4 G1 L3 5V C2 F1 A1 D1 J2 H4 H2 J7 L8 K10 K9 K8 F6 J10 3V3 GND H5 H8 G7 F5 3V3 GND L5 K11 E11 A11 3V3 GND C11 B11 D11 G11'.split(
        ' ',
      ),
  },
};
export const isTangBoard = (board: string): board is TangBoardId =>
  Object.hasOwn(headerRows, board);

/** The prefix of the terminals of the FPGA board in wires: `board:75`, `board:3V3`. */
export const BOARD_TERMINAL = 'board';
function makeHeader(board: TangBoardId) {
  const pads: Pad[] = [];
  const byTerminal = new Map<string, Pad>();
  const terminals = new Map<number, string>();
  function rowOf(labels: string[], row: Pad['row']) {
    return labels.map((label, index) => {
      const rail = label === '5V' || label === '3V3' || label === 'GND' ? label : undefined;
      // J8 is occupied by the LED module. Leave the disputed J3 25/26 pins inactive.
      if (board === 'tangprimer20klite' && (index >= 58 || index === 12)) return '';
      const fpga = rail ? -(row === 'top' ? 1 : 101) - index : pinNumber(board, label);
      if (!Number.isInteger(fpga) || boards[board].reserved[fpga]) return '';
      const pad: Pad = { fpga, row, index };
      if (rail) pad.rail = rail;
      // A wire ends at one physical pad. Only the first pad keeps the unsuffixed rail ID.
      const net = `${BOARD_TERMINAL}:${label}`;
      const terminal = rail && byTerminal.has(net) ? `${net}@${row}-${index}` : net;
      pads.push(pad);
      byTerminal.set(terminal, pad);
      terminals.set(fpga, terminal);
      return terminal;
    });
  }
  const left = rowOf(headerRows[board].left, 'top');
  const right = rowOf(headerRows[board].right, 'bottom');
  return {
    pads,
    byFpga: new Map(pads.map((pad) => [pad.fpga, pad])),
    byTerminal,
    terminals,
    rows: { left, right },
  };
}
const headers = {
  tangnano: makeHeader('tangnano'),
  tangmega138k: makeHeader('tangmega138k'),
  tangmega138kpro: makeHeader('tangmega138kpro'),
  tangconsole138k: makeHeader('tangconsole138k'),
  tangnano20k: makeHeader('tangnano20k'),
  tangnano9k: makeHeader('tangnano9k'),
  tangnano4k: makeHeader('tangnano4k'),
  tangnano1k: makeHeader('tangnano1k'),
  tangprimer20k: makeHeader('tangprimer20k'),
  tangprimer20klite: makeHeader('tangprimer20klite'),
  tangprimer25k: makeHeader('tangprimer25k'),
};
export const headerFor = (board: TangBoardId = 'tangnano20k') => headers[board].pads;
export const headerByFpgaFor = (board: TangBoardId = 'tangnano20k') => headers[board].byFpga;
/** Same indices as headerRows, with an empty string where a jumper cannot attach. */
export const headerTerminals = (board: TangBoardId) => headers[board].rows;
export const HEADER = headerFor();
export const headerByFpga = headerByFpgaFor();
export const padTerminal = (fpga: number, board: TangBoardId = 'tangnano20k') =>
  headers[board].terminals.get(fpga) ?? `${BOARD_TERMINAL}:${pinLocation(board, fpga)}`;
export const terminalPad = (terminal: string, board: TangBoardId = 'tangnano20k') =>
  headers[board].byTerminal.get(terminal);

/** Contacts on the same rail share one electrical net. */
export function boardNet(terminal: string, board: TangBoardId = 'tangnano20k'): string {
  const rail = terminalPad(terminal, board)?.rail;
  return rail ? `${BOARD_TERMINAL}:${rail}` : terminal;
}
export const padLabel = (pad: Pad, board: TangBoardId = 'tangnano20k') =>
  pad.rail ?? pinLocation(board, pad.fpga);
