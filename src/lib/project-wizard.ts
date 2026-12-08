import { t } from '../../shared/i18n';
import { reservedWords } from '../../shared/verilog-identifiers';
import type { Project } from '../../shared/types';
import { examples } from './examples';
import { moduleDeclarations } from './verilog-modules';
import { cloneProject, validateProject } from './projects';
import { markExampleOrigin } from './example-origin';
import { emptyCircuit } from '../../shared/schematic';
import { assignSchematicPins } from './circuit-board';
import { saylinxDemo } from './saylinx';

export interface WizardSettings {
  start: string;
  name: string;
  top: string;
}
export interface WizardErrors {
  start?: string;
  name?: string;
  top?: string;
}

const blankProject: Project = {
  name: 'my-first-fpga',
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'top.v',
      content: `// ${t('Заготовка для своего устройства на Tang Nano 20K.')}
// ${t('Назначьте физические выводы портам во вкладке «Выводы».')}
// ${t('Начните с комбинационной связи assign или добавьте регистр с always.')}
module top (
    input wire clk,
    input wire reset,
    output wire [5:0] led_n
);
    // ${t('Начальное значение всех шести выходов — 1.')}
    assign led_n = 6'b111111;
endmodule
`,
    },
    {
      name: 'board.cst',
      content: `// ${t('Назначьте физические выводы портам во вкладке «Выводы».')}\n`,
    },
  ],
};

/** То же устройство на SystemVerilog: `logic` вместо `wire` и `reg`, регистр — в `always_ff`. */
const blankSvProject: Project = {
  name: 'my-first-fpga',
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'top.sv',
      content: `// ${t('Заготовка для своего устройства на Tang Nano 20K на SystemVerilog.')}
// ${t('В SystemVerilog и провода, и регистры объявляют одинаково: logic.')}
// ${t('Комбинационную логику пишут через assign или в always_comb, память — в always_ff.')}
module top (
    input  logic clk,
    input  logic reset,
    output logic [5:0] led_n
);
    // ${t('Начальное значение всех шести выходов — 1.')}
    assign led_n = '1;
endmodule
`,
    },
    {
      name: 'board.cst',
      content: `// ${t('Назначьте физические выводы портам во вкладке «Выводы».')}\n`,
    },
  ],
};

export const wizardStartingPoints = [
  {
    id: 'schematic',
    title: t('Конструктор логических элементов'),
    description: t(
      'Чистое поле: берите элементы из библиотеки и соединяйте их без ручного Verilog.',
    ),
    project: assignSchematicPins(
      {
        name: 'my-circuit',
        top: 'top',
        board: 'tangnano20k',
        files: [
          { name: 'top.ysch', content: JSON.stringify(emptyCircuit(), null, 2) },
          {
            name: 'board.cst',
            content: `// ${t('Выводы платы для элементов схемы назначает Конструктор: правьте их во вкладке «Выводы».')}\n`,
          },
        ],
      } as Project,
      JSON.stringify(emptyCircuit()),
    ),
  },
  {
    id: 'blank',
    title: t('Своя схема'),
    description: t('Заготовка Verilog. Выводы платы назначаете сами.'),
    project: blankProject,
  },
  {
    id: 'blank-sv',
    title: t('Своя схема на SystemVerilog'),
    description: t('Заготовка SystemVerilog. Выводы платы назначаете сами.'),
    project: blankSvProject,
  },
  {
    id: 'saylinx',
    title: 'Saylinx Cyclone IV',
    description: t('Проверка кнопок, светодиодов, зуммера и четырёх разрядов.'),
    project: saylinxDemo,
  },
  ...examples,
];

export function validateWizardFields(
  settings: WizardSettings,
  existingNames: readonly string[] = [],
): WizardErrors {
  const errors: WizardErrors = {};
  const name = settings.name.trim(),
    top = settings.top.trim();
  const start = wizardStartingPoints.find((item) => item.id === settings.start);
  if (!start) errors.start = t('Выберите заготовку или встроенный пример.');
  if (!name || name.length > 100) errors.name = t('Введите название от 1 до 100 символов.');
  else if (
    existingNames.some(
      (existing) => existing.trim().toLocaleLowerCase() === name.toLocaleLowerCase(),
    )
  )
    errors.name = t('Проект «{name}» уже есть. Выберите другое название.', { name });
  if (!/^[A-Za-z_][A-Za-z0-9_$]{0,127}$/.test(top) || reservedWords.has(top)) {
    errors.top = t(
      'Используйте латинские буквы, цифры и _. Начните с буквы или _. Имя не должно быть словом Verilog.',
    );
  } else if (
    start &&
    top !== start.project.top &&
    start.project.files.some(
      (file) =>
        /\.(?:v|sv)$/.test(file.name) &&
        moduleDeclarations(file.content).some((item) => item.name === top),
    )
  ) {
    errors.top = t('Модуль «{top}» уже есть внутри примера. Выберите другое имя верхнего модуля.', {
      top,
    });
  }
  return errors;
}

export function suggestWizardName(
  existingNames: readonly string[],
  base = 'my-first-fpga',
): string {
  const names = new Set(existingNames.map((name) => name.trim().toLocaleLowerCase()));
  const cleanBase = base.trim().slice(0, 96) || 'my-first-fpga';
  if (!names.has(cleanBase.toLocaleLowerCase())) return cleanBase;
  let suffix = 2;
  while (names.has(`${cleanBase}-${suffix}`.toLocaleLowerCase())) suffix++;
  return `${cleanBase}-${suffix}`;
}

export function createWizardProject(
  settings: WizardSettings,
  existingNames: readonly string[] = [],
): Project {
  const errors = validateWizardFields(settings, existingNames);
  const error = errors.start || errors.name || errors.top;
  if (error) throw new Error(error);
  const project = cloneProject(
    wizardStartingPoints.find((item) => item.id === settings.start)!.project,
  );
  const top = settings.top.trim();
  if (top !== project.top && !project.files.some((file) => file.name.endsWith('.ysch'))) {
    const declarations = project.files.flatMap((file, fileIndex) =>
      /\.(?:v|sv)$/.test(file.name)
        ? moduleDeclarations(file.content)
            .filter((item) => item.name === project.top)
            .map((item) => ({ ...item, fileIndex }))
        : [],
    );
    if (declarations.length !== 1)
      throw new Error(t('В заготовке должен быть один верхний модуль. Выберите другой пример.'));
    const { fileIndex, start, name } = declarations[0];
    const file = project.files[fileIndex];
    file.content = file.content.slice(0, start) + top + file.content.slice(start + name.length);
  }
  project.name = settings.name.trim();
  project.top = top;
  const example = examples.find((item) => item.id === settings.start);
  return validateProject(example ? markExampleOrigin(project, example) : project);
}
