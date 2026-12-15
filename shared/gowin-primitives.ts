import { blankComments } from './text-scan';
import { boards, type TangBoardId } from './boards';

/**
 * Имена примитивов Gowin из библиотеки Yosys (cells_sim.v и cells_xtra_<семейство>.v). Модуль проекта с таким
 * именем подменяет примитив на первой стадии синтеза, а на второй Yosys падает с «Re-definition of
 * module» и указывает в свой файл. Список сверяется с библиотекой в tests/gowin-mapping.integration.test.ts.
 */
const common = [
  'ALU',
  'ALU54D',
  'BANDGAP',
  'BUFG',
  'BUFS',
  'CLKDIV',
  'CLKDIV2',
  'DCS',
  'DFF',
  'DFFC',
  'DFFCE',
  'DFFE',
  'DFFN',
  'DFFNC',
  'DFFNCE',
  'DFFNE',
  'DFFNP',
  'DFFNPE',
  'DFFNR',
  'DFFNRE',
  'DFFNS',
  'DFFNSE',
  'DFFP',
  'DFFPE',
  'DFFR',
  'DFFRE',
  'DFFS',
  'DFFSE',
  'DHCEN',
  'DL',
  'DLC',
  'DLCE',
  'DLE',
  'DLLDLY',
  'DLN',
  'DLNC',
  'DLNCE',
  'DLNE',
  'DLNP',
  'DLNPE',
  'DLP',
  'DLPE',
  'DP',
  'DPB',
  'DPX9',
  'DPX9B',
  'DQCE',
  'DQS',
  'ELVDS_IBUF',
  'ELVDS_IBUF_MIPI',
  'ELVDS_IOBUF',
  'ELVDS_OBUF',
  'ELVDS_TBUF',
  'EMCU',
  'GND',
  'GSR',
  'I3C_IOBUF',
  'IBUF',
  'IDDR',
  'IDDRC',
  'IDES10',
  'IDES16',
  'IDES4',
  'IDES4_MEM',
  'IDES8',
  'IEM',
  'INV',
  'IOBUF',
  'IODELAY',
  'IVIDEO',
  'LUT1',
  'LUT2',
  'LUT3',
  'LUT4',
  'LUT5',
  'LUT6',
  'LUT7',
  'LUT8',
  'MIPI_IBUF',
  'MULT18X18',
  'MULT36X36',
  'MULT9X9',
  'MULTADDALU18X18',
  'MULTALU18X18',
  'MULTALU36X18',
  'MUX2',
  'MUX2_LUT5',
  'MUX2_LUT6',
  'MUX2_LUT7',
  'MUX2_LUT8',
  'OBUF',
  'ODDR',
  'ODDRC',
  'OSC',
  'OSCF',
  'OSCH',
  'OSCO',
  'OSCW',
  'OSCZ',
  'OSER10',
  'OSER16',
  'OSER4',
  'OSER4_MEM',
  'OSER8',
  'OVIDEO',
  'PADD18',
  'PADD9',
  'PLL',
  'PLLVR',
  'RAM16S1',
  'RAM16S2',
  'RAM16S4',
  'RAM16SDP1',
  'RAM16SDP2',
  'RAM16SDP4',
  'ROM',
  'ROM16',
  'ROMX9',
  'SDP',
  'SDPB',
  'SDPX9',
  'SDPX9B',
  'SP',
  'SPX9',
  'TBUF',
  'TLVDS_IBUF',
  'TLVDS_IOBUF',
  'TLVDS_OBUF',
  'TLVDS_TBUF',
  'VCC',
  'pROM',
  'pROMX9',
  'rPLL',
];

export const GOWIN_PRIMITIVES: ReadonlySet<string> = new Set([
  ...common,
  'ELVDS_IBUF_R',
  'ELVDS_IOBUF_R',
  'IBUF_R',
  'IDDR_MEM',
  'IDES8_MEM',
  'IOBUF_R',
  'ODDR_MEM',
  'OSER8_MEM',
  'OTP',
  'SAMB',
]);

const GW1N_PRIMITIVES = new Set([
  ...common,
  'DHCENC',
  'FLASH64K',
  'FLASH64KZ',
  'FLASH96K',
  'FLASH256K',
  'FLASH608K',
  'MIPI_IBUF_HS',
  'MIPI_IBUF_LP',
  'MIPI_OBUF',
  'MIPI_OBUF_A',
]);

// Diff of cells_sim + cells_xtra_gw5a against the GW2A library, checked
// against the installed Yosys resources by the Tang build tests.
const absentOnGW5A = new Set(
  'ALU54D BUFG BUFS DHCEN DQCE ELVDS_IBUF ELVDS_IBUF_MIPI IEM MULT18X18 MULT36X36 MULT9X9 MULTADDALU18X18 MULTALU18X18 MULTALU36X18 PADD18 PADD9 ROM ROMX9 ELVDS_IBUF_R IBUF_R IOBUF_R'.split(
    ' ',
  ),
);
const GW5A_PRIMITIVES = new Set([
  ...[...GOWIN_PRIMITIVES].filter((name) => !absentOnGW5A.has(name)),
  ...'MIPI_OBUF_A TLVDS_IBUF_ADC MIPI_CPHY_IBUF MIPI_CPHY_OBUF SDP36KE SDP136K MULTADDALU12X12 MULTALU27X18 MULT12X12 MULT27X36 MULTACC IDES14 IDES32 OSER14 OSIDES32 OSIDES64 DCE DDRDLL DHCE OSCA OSCB PLLA AE350_SOC AE350_RAM CMSER CMSERA CMSERB SAMBA LICD MIPI_DPHY MIPI_DPHYA MIPI_CPHY GTR12_QUAD GTR12_UPAR GTR12_PMAC GTR12_QUADA GTR12_UPARA GTR12_PMACA GTR12_QUADB ADCLRC ADCULC ADC ADC_SAR ADCA'.split(
    ' ',
  ),
]);

/** Модули проекта, чьи имена заняты примитивами Gowin (с файлом и строкой объявления). */
export function findPrimitiveModules(
  files: readonly { name: string; content: string }[],
  board: TangBoardId = 'tangnano20k',
): { module: string; file: string; line: number }[] {
  const primitives = boards[board].family.startsWith('GW5')
    ? GW5A_PRIMITIVES
    : boards[board].family.startsWith('GW2A')
      ? GOWIN_PRIMITIVES
      : GW1N_PRIMITIVES;
  const found: { module: string; file: string; line: number }[] = [];
  for (const file of files) {
    if (!/\.(v|sv)$/.test(file.name)) continue;
    // Комментарии заменяются пробелами, чтобы номера строк не сдвинулись.
    const text = blankComments(file.content);
    for (const match of text.matchAll(
      /^[ \t]*(?:macro)?module\s+(?:automatic\s+|static\s+)?(\w+)/gm,
    )) {
      if (!primitives.has(match[1])) continue;
      const line = text.slice(0, match.index + match[0].length).split('\n').length;
      found.push({ module: match[1], file: file.name, line });
    }
  }
  return found;
}
