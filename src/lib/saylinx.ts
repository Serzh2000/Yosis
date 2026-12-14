import { t } from '../../shared/i18n';
import type { Project } from '../../shared/types';

export { quartusProjectFiles } from '../../shared/saylinx-project';
export { readSaylinxConstraints, saylinxPinStatement } from '../../shared/saylinx-constraints';

export const saylinxSchematic =
  'https://github.com/yuri-panchul/basics-graphics-music/blob/main/boards/saylinx/PIAX301-V2%20SCH.pdf';

function bus(signal: string, pins: string[], labels: string[]) {
  return pins.map((pin, bit) => ({ signal: `${signal}[${bit}]`, pin, label: labels[bit] }));
}

/** PIAX301-V2 schematic, pages 1–8. Port bit order follows the silk-screen and the schematic. */
export const saylinxPins = [
  { signal: 'clk', pin: 'E1', label: t('Генератор 50 МГц') },
  ...bus('key_n', ['N13', 'M15', 'M16', 'E16'], ['K1 / RESET', 'K2', 'K3', 'K4']),
  ...bus('led', ['E10', 'F9', 'C9', 'D9'], ['LED0', 'LED1', 'LED2', 'LED3']),
  ...bus(
    'seg_n',
    ['R14', 'N16', 'P16', 'T15', 'P15', 'N12', 'N15', 'R16'],
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'],
  ),
  ...bus(
    'digit_n',
    ['N9', 'P9', 'M10', 'N11', 'P11', 'M11', 'E6', 'D1'],
    ['SEL0', 'SEL1', 'SEL2', 'SEL3', 'SEL4', 'SEL5', 'SEL6', 'SEL7'],
  ),
  { signal: 'buzzer_n', pin: 'C11', label: t('Зуммер') },
  { signal: 'uart_rx', pin: 'M2', label: 'USB-UART → FPGA' },
  { signal: 'uart_tx', pin: 'N1', label: 'FPGA → USB-UART' },
];

export const saylinxDemo: Project = {
  name: 'saylinx-demo',
  top: 'top',
  board: 'saylinx',
  files: [
    {
      name: 'top.v',
      content: `// Saylinx PIAX301-V2 · EP4CE6F17C8
module top #(
    parameter CLK_HZ = 50000000
) (
    input wire clk,
    input wire [3:0] key_n,
    output wire [3:0] led,
    output reg [7:0] seg_n,
    output reg [7:0] digit_n,
    output wire buzzer_n,
    input wire uart_rx,
    output wire uart_tx
);
    reg [3:0] buttons_meta = 4'b0000;
    reg [3:0] buttons = 4'b0000;

    always @(posedge clk) begin
        buttons_meta <= ~key_n;
        buttons <= buttons_meta;
    end

    assign led = buttons;
    assign uart_tx = uart_rx;

    // One digit at a time. 1 kHz per digit at a 50 MHz board clock.
    localparam DIGIT_CYCLES = CLK_HZ / 4000;
    reg [$clog2(DIGIT_CYCLES)-1:0] scan_count = 0;
    reg [1:0] digit = 0;

    always @(posedge clk) begin
        if (scan_count == DIGIT_CYCLES - 1) begin
            scan_count <= 0;
            digit <= digit + 1'b1;
        end else begin
            scan_count <= scan_count + 1'b1;
        end
    end

    always @* begin
        // seg_n[7:0] = {dp, g, f, e, d, c, b, a}. Both buses are active low.
        case (digit)
            2'd0: seg_n[6:0] = 7'h79; // 1
            2'd1: seg_n[6:0] = 7'h24; // 2
            2'd2: seg_n[6:0] = 7'h30; // 3
            2'd3: seg_n[6:0] = 7'h19; // 4
        endcase
        seg_n[7] = ~buttons[digit];
        // Blank before changing digits. SEL4–SEL7 stay off on the second module.
        digit_n = scan_count == 0 ? 8'hff : ~(8'h01 << digit);
    end

    // Press K4 for a 2 kHz tone. C11 drives a high-side PNP transistor.
    localparam TONE_HALF_CYCLES = CLK_HZ / 4000;
    reg [$clog2(TONE_HALF_CYCLES)-1:0] tone_count = 0;
    reg tone = 1'b0;
    assign buzzer_n = ~(buttons[3] && tone);

    always @(posedge clk) begin
        if (!buttons[3]) begin
            tone_count <= 0;
            tone <= 1'b0;
        end else if (tone_count == TONE_HALF_CYCLES - 1) begin
            tone_count <= 0;
            tone <= ~tone;
        end else begin
            tone_count <= tone_count + 1'b1;
        end
    end
endmodule
`,
    },
    {
      name: 'board.qsf',
      content: `# Saylinx PIAX301-V2 · EP4CE6F17C8\n# ${saylinxSchematic}\n${saylinxPins
        .map(({ pin, signal }) => `set_location_assignment PIN_${pin} -to ${signal}`)
        .join('\n')}\n`,
    },
    { name: 'board.sdc', content: 'create_clock -name clk -period 20.000 [get_ports {clk}]\n' },
  ],
};
