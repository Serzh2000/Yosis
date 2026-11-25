import { boards } from '../../shared/boards';
import { validateProject } from '../../shared/project-validation';
import { materializeCircuitProject } from '../../shared/schematic';
import type { Project } from '../../shared/types';
import { t } from '../../shared/i18n';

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

export const saylinxPinStatement =
  /^set_location_assignment\s+PIN_([A-Z]{1,2}[1-9][0-9]?)\s+-to\s+(?:\{([\w$]+(?:\[\d+\])?)\}|"([\w$]+(?:\[\d+\])?)"|([\w$]+(?:\[\d+\])?))$/;

/** In Yosis .qsf files contain pin assignments. Quartus project settings are generated at export. */
export function readSaylinxConstraints(files: Project['files']) {
  const pins: { pin: string; signal: string }[] = [];
  const issues: string[] = [];
  const usedPins = new Set<string>();
  const usedSignals = new Set<string>();
  for (const file of files.filter(({ name }) => name.endsWith('.qsf'))) {
    for (const [index, line] of file.content.split(/\r?\n/).entries()) {
      const statement = line.trim();
      if (!statement || statement.startsWith('#')) continue;
      const match = saylinxPinStatement.exec(statement);
      const location = `${file.name}:${index + 1}`;
      if (!match) {
        issues.push(
          t('{location} — ожидается set_location_assignment PIN_… -to {port}.', { location }),
        );
        continue;
      }
      const pin = match[1];
      const signal = match[2] ?? match[3] ?? match[4];
      if (usedPins.has(pin) || usedSignals.has(signal)) {
        issues.push(
          t('{location} — вывод {pin} или порт {signal} уже назначен.', { location, pin, signal }),
        );
        continue;
      }
      pins.push({ pin, signal });
      usedPins.add(pin);
      usedSignals.add(signal);
    }
  }
  return { pins, issues };
}

export function quartusProjectFiles(input: Project): Record<string, string> {
  const project = materializeCircuitProject(validateProject(input));
  if (project.board !== 'saylinx') throw new Error(t('Выберите проект Saylinx Cyclone IV.'));
  const { pins, issues } = readSaylinxConstraints(project.files);
  if (issues.length) throw new Error(issues.join('\n'));
  if (!pins.length) throw new Error(t('Добавьте назначения выводов в файл .qsf.'));
  if (project.top.includes('$') || pins.some(({ signal }) => signal.includes('$')))
    throw new Error(t('Имена верхнего модуля и выводов Saylinx должны быть без символа $.'));

  const files: Record<string, string> = {};
  const assignments = [
    'set_global_assignment -name FAMILY "Cyclone IV E"',
    `set_global_assignment -name DEVICE ${boards.saylinx.device}`,
    `set_global_assignment -name TOP_LEVEL_ENTITY ${project.top}`,
    'set_global_assignment -name PROJECT_OUTPUT_DIRECTORY output_files',
    'set_global_assignment -name NUM_PARALLEL_PROCESSORS 2',
    'set_global_assignment -name ON_CHIP_BITSTREAM_DECOMPRESSION OFF',
    'set_global_assignment -name RESERVE_ALL_UNUSED_PINS_WEAK_PULLUP "AS INPUT TRI-STATED"',
    'set_global_assignment -name STRATIX_DEVICE_IO_STANDARD "3.3-V LVTTL"',
  ];
  const searchPaths = new Set<string>();
  for (const { name, content } of project.files) {
    if (!/\.(v|sv|vh|svh|hex|mem|sdc)$/.test(name)) continue;
    if (/^(output_files|db|incremental_db|yosis\.qsf|yosis\.qpf)\//i.test(name))
      throw new Error(t('Выберите другую папку для файла {name}. Это папка Quartus.', { name }));
    files[name] = content;
    const directory = name.slice(0, name.lastIndexOf('/'));
    if (directory && /\.(v|sv|vh|svh)$/.test(name)) searchPaths.add(directory);
    const type = name.endsWith('.sv')
      ? 'SYSTEMVERILOG_FILE'
      : name.endsWith('.v')
        ? 'VERILOG_FILE'
        : name.endsWith('.sdc')
          ? 'SDC_FILE'
          : null;
    if (type) assignments.push(`set_global_assignment -name ${type} ${name}`);
  }
  for (const directory of searchPaths)
    assignments.push(`set_global_assignment -name SEARCH_PATH ${directory}`);
  for (const { pin, signal } of pins) {
    assignments.push(`set_location_assignment PIN_${pin} -to ${signal}`);
    assignments.push(`set_instance_assignment -name IO_STANDARD "3.3-V LVTTL" -to ${signal}`);
  }
  files['yosis.qpf'] = 'PROJECT_REVISION = "yosis"\n';
  files['yosis.qsf'] = `${assignments.join('\n')}\n`;
  return files;
}
