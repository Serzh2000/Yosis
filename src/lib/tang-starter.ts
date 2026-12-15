import { boards, tangIoType, type TangBoardId } from '../../shared/boards';
import { t } from '../../shared/i18n';
import type { Project } from '../../shared/types';
import { topFile, type Hdl } from './hdl';

function blinkConstraints(board: TangBoardId): string {
  const { name, device, clock, leds, ledsActiveLow } = boards[board];
  const output = ledsActiveLow ? 'led_n' : 'led';
  function assign(signal: string, pin: string): string {
    return `IO_LOC "${signal}" ${pin};\nIO_PORT "${signal}" IO_TYPE=${tangIoType(board, pin)} PULL_MODE=NONE;`;
  }
  return [
    `// ${name} · ${device}`,
    assign('clk', clock),
    'CLOCK_LOC "clk" BUFG;',
    ...leds.map((pin, bit) => assign(leds.length === 1 ? output : `${output}[${bit}]`, pin)),
    '',
  ].join('\n');
}

/** Адаптируем ширину шины в HDL и каждое назначение в CST по одному профилю платы. */
export function tangStarter(board: TangBoardId, hdl: Hdl, blink: boolean): Project {
  const { name, leds, ledsActiveLow, clockMHz } = boards[board];
  const output = ledsActiveLow ? 'led_n' : 'led';
  const off = ledsActiveLow ? '1' : '0';
  const on = ledsActiveLow ? '~state' : 'state';
  const cycles = clockMHz * 500_000;
  const bits = Math.ceil(Math.log2(cycles));
  const limit = String(cycles - 1).replace(/\B(?=(\d{3})+(?!\d))/g, '_');
  const sv = hdl === 'systemverilog';
  const width = leds.length;
  const input = sv ? 'input  logic' : 'input wire';
  const range = width === 1 ? '' : `[${width - 1}:0] `;
  const pinsHint = t('Назначьте физические выводы портам во вкладке «Выводы».');
  const source = [
    `// ${name} · ${t('Генератор {mhz} МГц', { mhz: clockMHz })}`,
    blink
      ? `// ${t('{count} тактов за полсекунды. Светодиод включается уровнем {level}.', { count: cycles, level: ledsActiveLow ? 0 : 1 })}`
      : `// ${pinsHint}`,
    'module top (',
    `    ${input} clk,`,
    ...(!blink && board === 'tangnano20k' ? [`    ${input} reset,`] : []),
    `    output ${sv ? 'logic' : 'wire'} ${range}${output}`,
    ');',
    ...(blink
      ? [
          `    ${sv ? 'logic' : 'reg'} [${bits - 1}:0] count = 0;`,
          `    ${sv ? 'logic' : 'reg'} state = 1'b0;`,
          '',
          `    ${sv ? 'always_ff' : 'always'} @(posedge clk) begin`,
          `        if (count == ${bits}'d${limit}) begin`,
          '            count <= 0;',
          '            state <= ~state;',
          '        end else begin',
          "            count <= count + 1'b1;",
          '        end',
          '    end',
          '',
          `    assign ${output} = ${width === 1 ? on : `{${width}{${on}}}`};`,
        ]
      : [
          `    // ${
            sv
              ? t(
                  'Комбинационную логику пишут через assign или в always_comb, память — в always_ff.',
                )
              : t('Начните с комбинационной связи assign или добавьте регистр с always.')
          }`,
          `    assign ${output} = ${sv ? "'" + off : `${width}'b${off.repeat(width)}`};`,
        ]),
    'endmodule',
    '',
  ].join('\n');
  return {
    name: blink ? 'my-blink' : 'my-first-fpga',
    top: 'top',
    board,
    files: [
      { name: topFile(hdl), content: source },
      { name: 'board.cst', content: blink ? blinkConstraints(board) : `// ${pinsHint}\n` },
    ],
  };
}
