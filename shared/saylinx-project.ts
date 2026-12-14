import { boards } from './boards';
import { t } from './i18n';
import { validateProject } from './project-validation';
import { readSaylinxConstraints, SAYLINX_DIAGNOSTIC_LIMIT } from './saylinx-constraints';
import { checkSaylinxPins } from './saylinx-pins';
import { materializeCircuitProject } from './schematic';
import type { Project } from './types';

export function quartusProjectFiles(input: Project): Record<string, string> {
  const project = materializeCircuitProject(validateProject(input));
  if (project.board !== 'saylinx') throw new Error(t('Выберите проект Saylinx Cyclone IV.'));
  const { pins, issues } = readSaylinxConstraints(project.files);
  if (issues.length) throw new Error(issues.join('\n'));
  if (!pins.length) throw new Error(t('Добавьте назначения выводов в файл .qsf.'));
  if (project.top.includes('$') || pins.some(({ signal }) => signal.includes('$')))
    throw new Error(t('Имена верхнего модуля и выводов Saylinx должны быть без символа $.'));

  const pinErrors = checkSaylinxPins(project, pins).filter(({ level }) => level === 'error');
  if (pinErrors.length)
    throw new Error(
      pinErrors
        .slice(0, SAYLINX_DIAGNOSTIC_LIMIT)
        .map(({ message }) => message)
        .join('\n'),
    );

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
    const slash = name.lastIndexOf('/');
    if (slash > 0 && /\.(v|sv|vh|svh)$/.test(name)) searchPaths.add(name.slice(0, slash));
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
