import { mobile } from './en-mobile';
import { shell } from './en-shell';
import { designer } from './en-designer';
import { chip } from './en-chip';
import { run } from './en-run';
import { labModels } from './en-lab-models';
import { lab } from './en-lab';
import { learn } from './en-learn';
import { examples } from './en-examples';
import { server } from './en-server';
import { enTangProjects } from './en-tang-projects';
import { enTangPins } from './en-tang-pins';
import { primerModels } from './en-primer-models';
import { primerPins } from './en-primer-pins';
import { primerLab } from './en-primer-lab';
import { morePins } from './en-more-pins';
import { moreLab } from './en-more-lab';
import { moreModels } from './en-more-models';
import { moreBoards } from './en-more-boards';
import { primer } from './en-primer';
import { tang } from './en-tang';

/**
 * Английские тексты интерфейса. Ключ — русская фраза, как она написана в коде (`t('…')`).
 * Чего здесь нет, показывается по-русски: перевод добавляется по частям, по файлу на область.
 *
 * Перевода учебника (`en-content`) здесь нет: это больше половины словаря, и он грузится своим
 * куском, когда открывают учебник или урок (см. `loadTextbookEnglish` в `src/lib/i18n.ts`).
 */
export const english: Record<string, string> = {
  ...morePins,
  ...moreModels,
  ...moreLab,
  ...moreBoards,
  ...primerLab,
  ...primerModels,
  ...primerPins,
  ...primer,
  ...designer,
  ...chip,
  ...run,
  ...lab,
  ...labModels,
  ...learn,
  ...examples,
  ...server,
  ...enTangProjects,
  ...enTangPins,
  ...tang,
  // Общие названия (вкладки, меню) заданы оболочкой и не должны переопределяться областями.
  ...mobile,
  ...shell,
};
