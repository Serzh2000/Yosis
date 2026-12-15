import { t } from '../../shared/i18n';
import { boards, tangBoardIds, type BoardId, type TangBoardId } from '../../shared/boards';
import { reservedWords } from '../../shared/verilog-identifiers';
import type { Project } from '../../shared/types';
import { examples, type Example } from './examples';
import { moduleDeclarations } from './verilog-modules';
import { cloneProject, validateProject } from './projects';
import { markExampleOrigin } from './example-origin';
import { emptyCircuit } from '../../shared/schematic';
import { assignSchematicPins } from './circuit-board';
import { saylinxDemo } from './saylinx';
import { tangStarter } from './tang-starter';

export interface WizardSettings {
  start: string;
  board?: BoardId;
  name: string;
  top: string;
}
export interface WizardErrors {
  start?: string;
  name?: string;
  top?: string;
}

function schematicProject(board: TangBoardId): Project {
  const content = JSON.stringify(emptyCircuit(), null, 2);
  return assignSchematicPins(
    {
      name: 'my-circuit',
      top: 'top',
      board,
      files: [
        { name: 'top.ysch', content },
        {
          name: 'board.cst',
          content: `// ${t('Выводы платы для элементов схемы назначает Конструктор: правьте их во вкладке «Выводы».')}\n`,
        },
      ],
    },
    content,
  );
}

/** Only templates generated for a board may switch models. Examples carry fixed wiring. */
type WizardStarter = Example & { forBoard?: (board: TangBoardId) => Project };

function tangTemplate(
  id: string,
  title: string,
  description: string,
  forBoard: (board: TangBoardId) => Project,
): WizardStarter {
  return { id, title, description, forBoard, project: forBoard('tangnano20k') };
}

export const wizardStartingPoints: WizardStarter[] = [
  tangTemplate(
    'schematic',
    t('Конструктор логических элементов'),
    t('Чистое поле: берите элементы из библиотеки и соединяйте их без ручного Verilog.'),
    schematicProject,
  ),
  tangTemplate(
    'blank',
    t('Своя схема'),
    t('Заготовка Verilog. Выводы платы назначаете сами.'),
    (board) => tangStarter(board, 'verilog', false),
  ),
  tangTemplate(
    'blank-sv',
    t('Своя схема на SystemVerilog'),
    t('Заготовка SystemVerilog. Выводы платы назначаете сами.'),
    (board) => tangStarter(board, 'systemverilog', false),
  ),
  ...(['verilog', 'systemverilog'] as const).map((hdl) =>
    tangTemplate(
      hdl === 'verilog' ? 'tang-blink' : 'sv-tang-blink',
      t('Мигание светодиодов'),
      t('Светодиоды меняют состояние каждые полсекунды.'),
      (board) => tangStarter(board, hdl, true),
    ),
  ),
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
  else if (
    settings.board !== undefined &&
    settings.board !== start.project.board &&
    (!start.forBoard || settings.board === 'saylinx' || !tangBoardIds.includes(settings.board))
  )
    errors.start = t('Эта заготовка рассчитана на плату {name}.', {
      name: boards[start.project.board].name,
    });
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
  const template = wizardStartingPoints.find((item) => item.id === settings.start)!;
  const project =
    template.forBoard && settings.board && settings.board !== 'saylinx'
      ? template.forBoard(settings.board)
      : cloneProject(template.project);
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
