import type { BuildResult, ToolchainStatus } from '../../../shared/types';
import { boards, type BoardId } from '../../../shared/boards';
import { t } from '../../lib/i18n';
import type { BenchSaveState } from '../../lib/project-bench';

const stages: Record<string, string> = {
  queued: t('Подготовка'),
  preparing: t('Подготовка проекта'),
  rtl: t('RTL-представление'),
  technology: t('Синтез Gowin'),
  synthesis: t('Синтез Gowin'),
  complete: t('Завершено'),
  finished: t('Завершено'),
};

/** Нижняя строка: готовность инструментов, ход синтеза или состояние сохранения. */
export function StudioStatusBar({
  health,
  healthLoading,
  busy,
  build,
  saveState,
  benchSaveState,
  top,
  board,
}: {
  health: ToolchainStatus | null;
  healthLoading: boolean;
  busy: boolean;
  build: BuildResult | null;
  saveState: 'saving' | 'saved' | 'error';
  benchSaveState?: BenchSaveState;
  top: string;
  board: BoardId;
}) {
  return (
    <footer className="app-statusbar">
      <div>
        <span className={`status-dot ${health?.yosys.available ? 'online' : 'pending'}`} />
        <span>
          {healthLoading
            ? t('Проверяем инструменты…')
            : health?.yosys.available
              ? t('Yosys готов')
              : t('Тулчейн недоступен')}
        </span>
        <span className="statusbar-separator" />
        <span>
          {busy
            ? `${stages[build?.stage || 'queued'] || build?.stage || t('Синтез')}…`
            : benchSaveState === 'conflict' || benchSaveState === 'error'
              ? t('Стол лаборатории не сохранён')
              : saveState === 'error'
                ? t('Ошибка сохранения')
                : saveState === 'saving' || benchSaveState === 'saving'
                  ? t('Сохраняем…')
                  : benchSaveState === 'loading'
                    ? t('Открываем стол лаборатории…')
                    : t('Изменения сохранены в браузере')}
        </span>
      </div>
      <div>
        <span>
          {health?.capabilities.simulation ? t('Icarus Verilog готов') : t('Симулятор недоступен')}
        </span>
        <span className="statusbar-separator" />
        <span>
          {boards[board].name} · {top}
        </span>
      </div>
    </footer>
  );
}
