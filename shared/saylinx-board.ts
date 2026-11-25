/**
 * Resources of the Saylinx PIAX301-V2 (EP4CE6F17C8) that are wired to FPGA pins.
 * Sources: the board schematic and boards/saylinx/board_specific.qsf of basics-graphics-music.
 */
export type SaylinxGroup =
  'clock' | 'button' | 'led' | 'segment' | 'digit' | 'buzzer' | 'uart' | 'vga' | 'gpio0' | 'gpio1';
export type PinDirection = 'input' | 'output' | 'inout';

export interface SaylinxResource {
  id: string;
  group: SaylinxGroup;
  label: string;
  pin: string;
  direction: PinDirection;
  /** The name used by the BGM lab project, when it differs from the label. */
  alias?: string;
}

const res = (
  id: string,
  group: SaylinxGroup,
  label: string,
  pin: string,
  direction: PinDirection,
  alias?: string,
): SaylinxResource => ({ id, group, label, pin, direction, alias });

const indexed = (
  group: SaylinxGroup,
  prefix: string,
  pins: string[],
  direction: PinDirection,
  label: (index: number) => string,
  alias?: (index: number) => string,
) => pins.map((pin, i) => res(`${prefix}${i}`, group, label(i), pin, direction, alias?.(i)));

const segments = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];

export const saylinxResources: readonly SaylinxResource[] = [
  res('clk', 'clock', 'Генератор 50 МГц', 'E1', 'input', 'CLK'),
  res('k1', 'button', 'K1 / RESET', 'N13', 'input', 'RST_N'),
  res('k2', 'button', 'K2', 'M15', 'input', 'KEY2'),
  res('k3', 'button', 'K3', 'M16', 'input', 'KEY3'),
  res('k4', 'button', 'K4', 'E16', 'input', 'KEY4'),
  ...indexed(
    'led',
    'led',
    ['E10', 'F9', 'C9', 'D9'],
    'output',
    (i) => `LED${i}`,
    (i) => `LED[${3 - i}]`,
  ),
  ...indexed(
    'segment',
    'seg',
    ['R14', 'N16', 'P16', 'T15', 'P15', 'N12', 'N15', 'R16'],
    'output',
    (i) => segments[i],
    (i) => `SEG_DATA[${7 - i}]`,
  ),
  ...indexed(
    'digit',
    'sel',
    ['N9', 'P9', 'M10', 'N11', 'P11', 'M11', 'E6', 'D1'],
    'output',
    (i) => `SEL${i}`,
    (i) => `SEG_SEL[${7 - i}]`,
  ),
  res('buzzer', 'buzzer', 'Зуммер', 'C11', 'output'),
  res('uart_rx', 'uart', 'USB-UART → FPGA', 'M2', 'input', 'UART_RXD'),
  res('uart_tx', 'uart', 'FPGA → USB-UART', 'N1', 'output', 'UART_TXD'),
  res('vga_hs', 'vga', 'VGA HS', 'L6', 'output', 'VGA_OUT_HS'),
  res('vga_vs', 'vga', 'VGA VS', 'N3', 'output', 'VGA_OUT_VS'),
  ...indexed(
    'vga',
    'vga_r',
    ['K6', 'K5', 'L7', 'L3', 'L4'],
    'output',
    (i) => `VGA R${i}`,
    (i) => `VGA_OUT_R[${i}]`,
  ),
  ...indexed(
    'vga',
    'vga_g',
    ['F5', 'G5', 'F7', 'K8', 'L8', 'J6'],
    'output',
    (i) => `VGA G${i}`,
    (i) => `VGA_OUT_G[${i}]`,
  ),
  ...indexed(
    'vga',
    'vga_b',
    ['C3', 'D4', 'D3', 'E5', 'F6'],
    'output',
    (i) => `VGA B${i}`,
    (i) => `VGA_OUT_B[${i}]`,
  ),
  ...indexed(
    'gpio0',
    'gpio0_',
    [
      'N2',
      'P1',
      'P2',
      'R1',
      'P8',
      'K9',
      'L9',
      'L10',
      'M9',
      'T2',
      'P3',
      'T3',
      'R3',
      'T4',
      'R4',
      'T5',
      'R5',
      'T6',
      'R6',
      'T7',
      'R7',
      'T8',
      'R8',
      'T9',
      'R9',
      'T10',
      'R10',
      'T11',
      'R11',
      'T12',
      'R12',
      'T13',
      'R13',
      'T14',
    ],
    'inout',
    (i) => `GPIO0[${i}]`,
    (i) => `GPIO_0[${i}]`,
  ),
  ...indexed(
    'gpio1',
    'gpio1_',
    [
      'B1',
      'C2',
      'B3',
      'A2',
      'B4',
      'A3',
      'B5',
      'A4',
      'B6',
      'A5',
      'B7',
      'A6',
      'B8',
      'A7',
      'B9',
      'A8',
      'B10',
      'A9',
      'B11',
      'A10',
      'B12',
      'A11',
      'B13',
      'A12',
      'D5',
      'A13',
      'C6',
      'D6',
      'F8',
      'E7',
      'D8',
      'C8',
      'E9',
      'E8',
    ],
    'inout',
    (i) => `GPIO1[${i}]`,
    (i) => `GPIO_1[${i}]`,
  ),
];

const byPin = new Map(saylinxResources.map((resource) => [resource.pin, resource]));
export const saylinxResourceByPin = (pin: string) => byPin.get(pin);

/** Configuration pins of the EP4CE6F17C8: never usable as user I/O (schematic page 4). */
export const saylinxDedicatedPins: Readonly<Record<string, string>> = {
  H4: 'TDI',
  J4: 'TDO',
  H3: 'TCK',
  J5: 'TMS',
  H13: 'MSEL0',
  H12: 'MSEL1',
  G12: 'MSEL2',
  J3: 'nCE',
  H1: 'DCLK',
  H14: 'CONF_DONE',
  H5: 'nCONFIG',
  F4: 'nSTATUS',
};

/** User I/O that the configuration also uses: free after configuration, with extra settings. */
export const saylinxConfigurationPins: Readonly<Record<string, string>> = {
  G15: 'CRC_ERROR',
  G16: 'INIT_DONE',
  F16: 'nCEO',
  F15: 'CLKUSR',
};

/** Can a top-level port with this direction use a board resource with that direction? */
export function directionFits(port: PinDirection, resource: PinDirection): boolean {
  return port === 'inout' ? resource === 'inout' : resource === port || resource === 'inout';
}
