import { mobile } from './en-mobile';
import { shell } from './en-shell';
import { designer } from './en-designer';
import { chip } from './en-chip';
import { run } from './en-run';
import { lab } from './en-lab';
import { learn } from './en-learn';
import { examples } from './en-examples';
import { server } from './en-server';

/**
 * Английские тексты интерфейса. Ключ — русская фраза, как она написана в коде (`t('…')`).
 * Чего здесь нет, показывается по-русски: перевод добавляется по частям, по файлу на область.
 *
 * Перевода учебника (`en-content`) здесь нет: это больше половины словаря, и он грузится своим
 * куском, когда открывают учебник или урок (см. `loadTextbookEnglish` в `src/lib/i18n.ts`).
 */
export const english: Record<string, string> = {
  ...designer,
  ...chip,
  ...run,
  ...lab,
  ...learn,
  ...examples,
  ...server,
  // Общие названия (вкладки, меню) заданы оболочкой и не должны переопределяться областями.
  ...mobile,
  ...shell,
};
