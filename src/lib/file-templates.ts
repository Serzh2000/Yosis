import { emptyCircuit } from '../../shared/schematic';
import { isConstraintsFile, type BoardId } from '../../shared/boards';
import type { WorkTab } from './studio-tabs';

export function isMemoryFile(name: string): boolean {
  return /\.(hex|mem)$/.test(name);
}

export function isCodeFile(name: string): boolean {
  return /\.(v|sv|vh|svh)$/.test(name) || isMemoryFile(name);
}

/** Вкладка, в которой открывается файл: выводы, конструктор схем или код. */
export function workTabForFile(name: string, board: BoardId = 'tangnano20k'): WorkTab {
  return isConstraintsFile(name, board)
    ? 'constraints'
    : name.endsWith('.ysch')
      ? 'design'
      : 'code';
}

/** Имя модуля для нового файла: последний сегмент пути без расширения, лишние символы -> «_». */
export function moduleNameForFile(name: string): string {
  return name
    .split('/')
    .at(-1)!
    .replace(/\.(v|sv)$/, '')
    .replace(/[^A-Za-z0-9_]/g, '_');
}

/** Содержимое нового файла по расширению. */
export function newFileContent(name: string): string {
  if (isMemoryFile(name)) return '';
  if (name.endsWith('.ysch')) return JSON.stringify(emptyCircuit(), null, 2);
  if (name.endsWith('.cst'))
    return '// IO_LOC "port_name" номер_вывода_FPGA;\n// IO_PORT "port_name" IO_TYPE=LVCMOS33;\n';
  if (name.endsWith('.qsf')) return '# set_location_assignment PIN_E1 -to clk\n';
  if (name.endsWith('.sdc')) return '# create_clock -name clk -period 20 [get_ports {clk}]\n';
  if (name.endsWith('.vh')) return '// Общие параметры и определения Verilog\n';
  if (name.endsWith('.svh')) return '// Общие параметры и определения SystemVerilog\n';
  // В файле .sv порты объявляют так же, как в уроках на SystemVerilog: через logic.
  if (name.endsWith('.sv'))
    return `module ${moduleNameForFile(name)} (\n    // Добавьте входы и выходы: input logic a, output logic y\n);\n\nendmodule\n`;
  return `module ${moduleNameForFile(name)} (\n    // Добавьте входы и выходы\n);\n\nendmodule\n`;
}

/** Можно ли удалить файл: в проекте остаётся хотя бы один файл и один исходник (.v, .sv, .ysch). */
export function canDeleteFile(
  files: readonly { name: string }[],
  target: { name: string },
): boolean {
  if (files.length <= 1) return false;
  const isSource = (name: string) => /\.(v|sv|ysch)$/.test(name);
  return !(isSource(target.name) && files.filter((file) => isSource(file.name)).length === 1);
}
