// Package pin numbers, not connector positions. The array order is the logical
// channel order used by the project wizard, schematic terminals and pin editor.
interface TangBoard {
  name: string;
  device: string;
  deviceId: string;
  family: string;
  package: string;
  pinCount: number;
  clock: string;
  clockMHz: number;
  ledsActiveLow: boolean;
  leds: readonly string[];
  buttons: readonly string[];
  buttonsActiveLow: boolean;
  uart: { tx: string; rx: string } | null;
  reserved: Readonly<Record<number, string>>;
  sspi: readonly number[];
  pinoutUrl: string;
  columns: number;
  rows: number;
}

const qn88Reserved = {
  5: 'JTAG TMS',
  6: 'JTAG TCK',
  7: 'JTAG TDI',
  8: 'JTAG TDO',
  9: 'RECONFIG_N',
  59: 'flash CLK',
  60: 'flash CS',
  61: 'flash MOSI',
  62: 'flash MISO',
};
const pinouts = 'https://github.com/YosysHQ/apicula/blob/master/examples/';
const tang = (
  board: Omit<TangBoard, 'clockMHz' | 'ledsActiveLow'> &
    Partial<Pick<TangBoard, 'clockMHz' | 'ledsActiveLow'>>,
): Readonly<TangBoard> => ({ clockMHz: 27, ledsActiveLow: true, ...board });

// Store CST addresses verbatim. Numeric IDs used by the planner and lab are
// one-based row-major positions within the package, including gaps for power.
const pg256 = 'ABCDEFGHJKLMNPRT';
const mg121 = 'ABCDEFGHJKL';
const pg484 = [...pg256, 'U', 'V', 'W', 'Y', 'AA', 'AB'];
const fpg676 = [...pg484, 'AC', 'AD', 'AE', 'AF'];
// Apicula GW5AST-138C package banks in row-major order. A dot is a
// non-I/O ball, 'a' is bank 10. Tested against the full planner tables.
const pgBanks =
  '7...........2222.2222.77..........2.2222.222.7..........222.2222.277...........2222.2222777.........22.2222.227.77........2222.2222.7777......a.3.3333.322.7777.......333.3333.377.777.......3333.33337777.7......33.3333.337.7777.....a3333.3333.777.77......3.3333.333.7777......a444.4333.377.777.......4444.44447666.6......a4.4444.446.6666......a555.4444.666.666aaaaaa.5544.444.6666.6665.a555.4444.466.6666.6555.5554.44446666.6666.5555.5544.446.6666.6555.5555.4444.666.6666.5555.5554.444';
const proBanks =
  '.6666...........5555.5555.66.66...........5.5555.5556666............555.5555.56.6666.........5.5555.5544666.66.........555.5554.44.6666.66......5.5555.4444.66.666666.....555.5444.4447766.6666aaaa555544.4444.47.7666.6.a...444.4444.4444777.7666......4444.4444.33.7777.76.....44.4443.3333.77.7777......4444.3333.3337777.777.....3.3333.3333.37.7777.7.....333.3333.3333777.7777.....33333.3333.33.7777.77.....22.2222.3333.77.777.......2222.2222.222..........a..2.2222.2222.2........aa.......2222.2222........a..........2222.22.....................2222.......a.......a........222.......................2.2.........................................a....................................';
function ballIndex(rows: string | readonly string[], location: string): number {
  const match = /^([A-Z]{1,2})([1-9]\d?)$/i.exec(location);
  if (!match) return NaN;
  if (typeof rows === 'string' && match[1].length !== 1) return NaN;
  const row = rows.indexOf(match[1].toUpperCase()),
    col = Number(match[2]);
  return row < 0 || col > rows.length ? NaN : row * rows.length + col;
}
// Row-major holes in Apicula's PBGA256 / MBGA121N I/O tables. Checked
// exhaustively against the planner's package files in primer-build.test.
const nonIo = {
  [pg256]: [
    1, 16, 18, 31, 35, 46, 52, 53, 60, 61, 68, 69, 76, 77, 86, 91, 103, 104, 105, 106, 119, 120,
    121, 122, 135, 136, 137, 138, 151, 152, 153, 154, 166, 167, 171, 180, 181, 188, 189, 196, 197,
    204, 205, 211, 222, 226, 239, 241, 256,
  ],
  [mg121]: [
    4, 5, 6, 7, 8, 9, 15, 16, 17, 18, 19, 20, 26, 27, 28, 29, 30, 31, 35, 36, 37, 42, 53, 58, 59,
    63, 64, 65, 66, 69, 72, 75, 80, 83, 86, 91, 94, 97, 102,
  ],
};
function service(rows: keyof typeof nonIo, pins: Record<string, string>): Record<number, string> {
  const reserved: Record<number, string> = Object.fromEntries(
    nonIo[rows].map((id) => [id, 'non-I/O']),
  );
  for (const [pin, label] of Object.entries(pins)) reserved[ballIndex(rows, pin)] = label;
  return reserved;
}
const primer20 = {
  deviceId: '0000081b',
  device: 'GW2A-LV18PG256C8/I7',
  family: 'GW2A-18',
  package: 'PBGA256',
  pinCount: 256,
  clock: 'H11',
  columns: 56,
  rows: 55,
  buttonsActiveLow: true,
  reserved: service(pg256, {
    A6: 'JTAG TDI',
    A7: 'JTAG TCK',
    B8: 'JTAG TMS',
    C6: 'JTAG TDO',
    B10: 'RECONFIG_N',
    L10: 'flash CLK',
    M9: 'flash CS',
    P10: 'flash MISO',
    R10: 'flash MOSI',
  }),
  sspi: ['T10', 'C10', 'N9', 'M8', 'T9', 'R9', 'P9'].map((pin) => ballIndex(pg256, pin)),
} as const;
function megaService(
  rows: string[],
  banks: string,
  pins: Record<string, string>,
): Record<number, string> {
  const reserved: Record<number, string> = {};
  for (const [i, bank] of [...banks].entries()) if (bank === '.') reserved[i + 1] = 'non-I/O';
  for (const [pin, label] of Object.entries(pins)) reserved[ballIndex(rows, pin)] = label;
  return reserved;
}
const mega = {
  deviceId: '0001081b',
  family: 'GW5AST-138C',
  columns: 182,
  rows: 109,
  clockMHz: 50,
  buttonsActiveLow: true,
};
const megaDock = {
  ...mega,
  device: 'GW5AST-LV138PG484AC1/I0',
  package: 'PBGA484A',
  pinCount: 484,
  clock: 'V22',
  ledsActiveLow: false,
  uart: { tx: 'U15', rx: 'V14' },
  reserved: megaService(pg484, pgBanks, {
    R13: 'JTAG TDI',
    T13: 'JTAG TMS',
    U13: 'JTAG TDO',
    V12: 'JTAG TCK',
    G11: 'DONE',
    N12: 'RECONFIG_N',
    U12: 'READY',
    U9: 'MODE2',
    U10: 'MODE1',
    U11: 'MODE0',
    U8: 'CONFIG',
    L12: 'flash CLK',
    T19: 'flash CS',
    P22: 'flash MOSI',
    R22: 'flash MISO',
    P21: 'flash WP',
    R21: 'flash HOLD',
  }),
  sspi: ['P19', 'R19', 'T20', 'U21', 'Y21', 'N17'].map((pin) => ballIndex(pg484, pin)),
};
export const boards = {
  tangnano20k: tang({
    deviceId: '0000081b',
    name: 'Tang Nano 20K',
    device: 'GW2AR-LV18QN88C8/I7',
    family: 'GW2A-18C',
    package: 'QFN88',
    pinCount: 88,
    clock: '4',
    leds: ['15', '16', '17', '18', '19', '20'],
    buttons: ['88', '87'],
    buttonsActiveLow: false,
    uart: { tx: '69', rx: '70' },
    reserved: qn88Reserved,
    sspi: [52, 53, 54, 55, 56, 57],
    pinoutUrl: pinouts + 'tangnano20k.cst',
    columns: 56,
    rows: 55,
  }),
  tangnano9k: tang({
    deviceId: '1100481b',
    name: 'Tang Nano 9K',
    device: 'GW1NR-LV9QN88PC6/I5',
    family: 'GW1N-9C',
    package: 'QFN88P',
    pinCount: 88,
    clock: '52',
    leds: ['10', '11', '13', '14', '15', '16'],
    buttons: ['3', '4'],
    buttonsActiveLow: true,
    uart: { tx: '17', rx: '18' },
    reserved: qn88Reserved,
    sspi: [53, 54, 55, 56, 57],
    pinoutUrl: pinouts + 'tangnano9k.cst',
    columns: 47,
    rows: 29,
  }),
  tangnano4k: tang({
    deviceId: '0100981b',
    name: 'Tang Nano 4K',
    device: 'GW1NSR-LV4CQN48PC6/I5',
    family: 'GW1NS-4',
    package: 'QFN48P',
    pinCount: 48,
    clock: '45',
    leds: ['10'],
    buttons: ['14', '15'],
    buttonsActiveLow: true,
    uart: null,
    reserved: {
      1: 'flash CLK',
      2: 'flash CS',
      3: 'JTAG TDI',
      4: 'JTAG TDO',
      6: 'JTAG TMS',
      7: 'JTAG TCK',
      8: 'flash WP',
      9: 'flash HOLD',
      47: 'flash MISO',
      48: 'flash MOSI',
    },
    sspi: [],
    pinoutUrl:
      'https://github.com/sipeed/TangNano-4K-example/blob/main/led_test/project/src/led_test.cst',
    columns: 38,
    rows: 20,
  }),
  tangnano1k: tang({
    deviceId: '0100681b',
    name: 'Tang Nano 1K',
    device: 'GW1NZ-LV1QN48C6/I5',
    family: 'GW1NZ-1',
    package: 'QFN48',
    pinCount: 48,
    clock: '47',
    leds: ['9', '11', '10'], // R, G, B
    buttons: ['13', '44'],
    buttonsActiveLow: true,
    uart: null,
    reserved: { 3: 'JTAG TCK', 4: 'JTAG TMS', 5: 'JTAG TDI', 7: 'JTAG TDO', 48: 'RECONFIG_N' },
    sspi: [6, 19, 22, 24, 27, 28, 29],
    pinoutUrl: pinouts + 'tangnano1k.cst',
    columns: 20,
    rows: 11,
  }),
  tangnano: tang({
    name: 'Tang Nano',
    deviceId: '0900281b',
    device: 'GW1N-LV1QN48C6/I5',
    family: 'GW1N-1',
    package: 'QFN48',
    pinCount: 48,
    clock: '35',
    clockMHz: 24,
    leds: ['18', '16', '17'],
    buttons: ['14', '15'],
    buttonsActiveLow: true,
    uart: null,
    columns: 20,
    rows: 11,
    reserved: {
      3: 'JTAG TMS',
      4: 'JTAG TCK',
      6: 'JTAG TDI',
      7: 'JTAG TDO',
      8: 'RECONFIG_N',
      9: 'DONE',
      19: 'PSRAM CS',
      20: 'PSRAM CLK',
      21: 'PSRAM SIO3',
      22: 'PSRAM SIO0',
      23: 'PSRAM SIO1',
      24: 'PSRAM SIO2',
      1: 'non-I/O',
      2: 'non-I/O',
      12: 'non-I/O',
      25: 'non-I/O',
      26: 'non-I/O',
      36: 'non-I/O',
      37: 'non-I/O',
    },
    sspi: [5, 28, 29, 30],
    pinoutUrl: 'https://tangnano.sipeed.com/assets/files/Tang-NANO.pdf',
  }),
  tangprimer20k: tang({
    ...primer20,
    name: 'Tang Primer 20K Dock',
    leds: ['C13', 'A13', 'N16', 'N14', 'L14', 'L16'],
    buttons: ['T10', 'T3', 'T2', 'D7', 'C7'],
    uart: { tx: 'M11', rx: 'T13' },
    pinoutUrl: pinouts + 'primer20k.cst',
  }),
  tangprimer20klite: tang({
    ...primer20,
    name: 'Tang Primer 20K Lite',
    // Two active-high indicators on a plug-in J8 module, not integrated LEDs.
    leds: ['N16', 'N14'],
    ledsActiveLow: false,
    buttons: ['T10', 'T2'],
    uart: null,
    pinoutUrl: 'https://wiki.sipeed.com/hardware/en/tang/tang-primer-20k/examples/lite/blink.html',
  }),
  tangprimer25k: tang({
    deviceId: '0001281b',
    name: 'Tang Primer 25K Dock',
    device: 'GW5A-LV25MG121NC1/I0',
    family: 'GW5A-25A',
    package: 'MBGA121N',
    pinCount: 121,
    clock: 'E2',
    clockMHz: 50,
    columns: 92,
    rows: 37,
    leds: ['E8'],
    ledsActiveLow: false,
    buttons: ['H11', 'H10'],
    buttonsActiveLow: false,
    uart: { tx: 'C3', rx: 'B3' },
    reserved: service(mg121, {
      A2: 'JTAG TDO',
      A3: 'JTAG TDI',
      B1: 'JTAG TMS',
      C1: 'JTAG TCK',
      D8: 'RECONFIG_N',
      D7: 'DONE',
      K6: 'USB D−',
      L6: 'USB D+',
      D6: 'flash MOSI',
      E5: 'flash MISO',
      E6: 'flash CS',
      E7: 'flash CLK',
      D5: 'flash WP',
      E4: 'flash HOLD',
    }),
    sspi: ['D1', 'E2'].map((pin) => ballIndex(mg121, pin)),
    pinoutUrl:
      'https://dl.sipeed.com/fileList/TANG/Primer_25K/02_Schematic/Tang_Primer_25K_Dock_60033_Schematic.pdf',
  }),
  tangmega138k: tang({
    ...megaDock,
    name: 'Tang Mega 138K Dock',
    leds: ['P19', 'R19', 'T21', 'U21', 'P16', 'R17', 'R18', 'T18'],
    buttons: ['AA13', 'AB13', 'Y12'],
    pinoutUrl:
      'https://github.com/sipeed/TangMega-138K-example/blob/main/pmod_led/eda_proj/src/eda_proj.cst',
  }),
  tangmega138kpro: tang({
    ...mega,
    name: 'Tang Mega 138K Pro',
    device: 'GW5AST-LV138FPG676AC1/I0',
    package: 'FCPBGA676A',
    pinCount: 676,
    clock: 'P16',
    leds: ['J14', 'R26', 'L20', 'M25', 'N21', 'N23'],
    buttons: ['K16', 'F15', 'G15'],
    uart: { tx: 'P15', rx: 'N16' },
    reserved: megaService(fpg676, proBanks, {
      H10: 'JTAG TDI',
      H11: 'JTAG TMS',
      H12: 'JTAG TCK',
      J10: 'JTAG TDO',
      V11: 'READY',
      W10: 'DONE',
      AE16: 'RECONFIG_N',
      W9: 'MODE2',
      Y9: 'MODE1',
      AB7: 'MODE0',
      AB15: 'CONFIG',
      H13: 'flash CLK',
      P18: 'flash CS',
      R14: 'flash MOSI',
      R15: 'flash MISO',
      P14: 'flash WP',
      N14: 'flash HOLD',
    }),
    sspi: ['L24', 'N17', 'N18', 'R16', 'R17', 'T24'].map((pin) => ballIndex(fpg676, pin)),
    pinoutUrl:
      'https://github.com/sipeed/TangMega-138KPro-example/blob/main/key_led/src/key_led.cst',
  }),
  tangconsole138k: tang({
    ...megaDock,
    name: 'Tang Console 138K',
    leds: ['W19', 'F19', 'E22', 'W20', 'F20'],
    buttons: ['AB13', 'Y12'],
    pinoutUrl: pinouts + 'gw5a/tangconsole138k.cst',
  }),
  saylinx: { name: 'Saylinx Cyclone IV', device: 'EP4CE6F17C8' },
} as const;

export type BoardId = keyof typeof boards;
export type TangBoardId = Exclude<BoardId, 'saylinx'>;
export type PrimerBoardId = Extract<TangBoardId, `tangprimer${string}`>;
export type MegaBoardId = Extract<TangBoardId, `tangmega${string}` | 'tangconsole138k'>;
export type CarrierBoardId = PrimerBoardId | MegaBoardId;
export type NanoBoardId = Exclude<TangBoardId, CarrierBoardId>;
export function isMega(board: string): board is MegaBoardId {
  return board === 'tangmega138k' || board === 'tangmega138kpro' || board === 'tangconsole138k';
}
export function isCarrier(board: string): board is CarrierBoardId {
  return isPrimer(board) || isMega(board);
}
export const isBga = isCarrier;
export function ledConnector(board: BoardId) {
  return board === 'tangprimer20klite'
    ? 'J8'
    : board === 'tangmega138k'
      ? 'PMOD0'
      : board === 'tangconsole138k'
        ? 'PMOD1'
        : undefined;
}
export function isRgb(board: BoardId) {
  return board === 'tangnano1k' || board === 'tangnano';
}
export function bgaRows(board: TangBoardId): readonly string[] {
  if (isMega(board)) return board === 'tangmega138kpro' ? fpg676 : pg484;
  if (isPrimer(board)) return [...(board === 'tangprimer25k' ? mg121 : pg256)];
  return [];
}
export function isPrimer(board: string): board is PrimerBoardId {
  return board === 'tangprimer20k' || board === 'tangprimer20klite' || board === 'tangprimer25k';
}
export const tangBoardIds: readonly TangBoardId[] = (Object.keys(boards) as BoardId[]).filter(
  (id) => id !== 'saylinx',
);
export const nanoBoardIds = tangBoardIds.filter((b): b is NanoBoardId => !isCarrier(b));
export const megaBoardIds = tangBoardIds.filter(isMega);
export const primerBoardIds = tangBoardIds.filter(isPrimer);
export function pinNumber(board: TangBoardId, location: string): number {
  if (isBga(board)) return ballIndex(bgaRows(board), location);
  return /^\d+$/.test(location) ? Number(location) : NaN;
}
export function pinLocation(board: TangBoardId, number: number): string {
  if (!isBga(board)) return String(number);
  const rows = bgaRows(board);
  if (!Number.isInteger(number) || number < 1 || number > rows.length ** 2) return '';
  return rows[Math.floor((number - 1) / rows.length)] + String(((number - 1) % rows.length) + 1);
}

// Primer 20K banks 4..6 share the DDR3 supply. Listed by ball to keep the
// browser's package database out of the server and the initial JS bundle.
const primer15V = new Set(
  'A2 A3 A4 A5 A8 A10 B1 B3 B4 B5 B6 B7 B9 C1 C2 C4 C5 C7 C8 D1 D2 D3 D6 D7 D8 D9 E1 E2 E3 E6 E7 E8 E9 E11 F1 F2 F3 F4 F5 F7 F8 F9 G1 G2 G3 G4 G5 G6 H1 H2 H3 H4 H5 H6 J1 J2 J3 J4 J5 J6 K1 K2 K3 K4 K5 K6 L1 L2 L3 L4 L5 M1 M2 M3 N1 N2 N3 P1 P2 P4 P5 R1 R3 R4 R5 R6 T2 T3 T4 T5'.split(
    ' ',
  ),
);

/** Default bank voltages on the unmodified Sipeed boards. */
export function tangIoType(board: TangBoardId, pin: string | number) {
  if (
    (board === 'tangprimer20k' || board === 'tangprimer20klite') &&
    primer15V.has(typeof pin === 'number' ? pinLocation(board, pin) : pin.toUpperCase())
  )
    return 'LVCMOS15';
  if (isMega(board)) {
    const bank = (board === 'tangmega138kpro' ? proBanks : pgBanks)[
      (typeof pin === 'number' ? pin : pinNumber(board, pin)) - 1
    ];
    if (bank === '6' || bank === '7') return 'LVCMOS15';
  }
  const n = Number(pin);
  if (board === 'tangnano9k' && ((n >= 3 && n <= 16) || (n >= 79 && n <= 88))) return 'LVCMOS18';
  if (board === 'tangnano4k') {
    if (n >= 13 && n <= 23) return 'LVCMOS18';
    if (n >= 27 && n <= 35) return 'LVCMOS25';
  }
  return 'LVCMOS33';
}

export function isBoardId(value: unknown): value is BoardId {
  return typeof value === 'string' && Object.hasOwn(boards, value);
}

export function isConstraintsFile(name: string, board: BoardId): boolean {
  return board === 'saylinx' ? /\.(qsf|sdc)$/.test(name) : name.endsWith('.cst');
}
