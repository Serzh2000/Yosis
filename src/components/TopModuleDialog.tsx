import { useId, useState } from 'react';
import { t } from '../lib/i18n';
import { Dialog } from './Dialog';
import './top-module-dialog.css';

interface TopModuleOption {
  name: string;
  file: string;
  line: number;
  recommended?: boolean;
}

interface TopModuleDialogProps {
  currentTop: string;
  modules: readonly TopModuleOption[];
  onSelect: (name: string) => void;
  onOpenSource: () => void;
  onClose: () => void;
  resumeSynthesis?: boolean;
}

export function TopModuleDialog({
  currentTop,
  modules,
  onSelect,
  onOpenSource,
  onClose,
  resumeSynthesis = false,
}: TopModuleDialogProps) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const [selected, setSelected] = useState(() => {
    if (modules.length === 1) return modules[0].name;
    const recommended = modules.filter((module) => module.recommended);
    return recommended.length === 1 ? recommended[0].name : '';
  });
  const canSelect = modules.some((module) => module.name === selected);

  return (
    <Dialog
      title={t('Выберите верхний модуль')}
      descriptionId={descriptionId}
      className="dialog top-module-dialog"
      initialFocus={modules.length ? 'input:checked' : '.top-module-open-source'}
      onClose={onClose}
    >
      <p id={descriptionId} className="top-module-description">
        {currentTop.trim()
          ? t('Модуль «{name}» не найден в проекте.', { name: currentTop })
          : t('В проекте не выбран верхний модуль.')}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSelect) onSelect(selected);
        }}
      >
        {modules.length ? (
          <fieldset className="top-module-options">
            <legend>{t('Модули Verilog в проекте')}</legend>
            {modules.map((module, index) => {
              const detailId = `${id}-module-${index}`;
              return (
                <label className="top-module-option" key={module.name}>
                  <input
                    type="radio"
                    name={id}
                    aria-label={module.name}
                    aria-describedby={detailId}
                    checked={selected === module.name}
                    onChange={() => setSelected(module.name)}
                  />
                  <span className="top-module-option-text">
                    <code className="top-module-name">{module.name}</code>
                    <span id={detailId} className="top-module-detail">
                      <code>{`${module.file}:${module.line}`}</code>
                      {module.recommended && (
                        <span className="top-module-recommended">{t('Рекомендуемый модуль')}</span>
                      )}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : (
          <p className="top-module-empty">
            {t('Добавьте объявление module … endmodule в файл .v или .sv.')}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button subtle" onClick={onClose}>
            {t('Отмена')}
          </button>
          {modules.length ? (
            <button type="submit" className="button primary" disabled={!canSelect}>
              {resumeSynthesis ? t('Выбрать и синтезировать') : t('Выбрать модуль')}
            </button>
          ) : (
            <button
              type="button"
              className="button primary top-module-open-source"
              onClick={onOpenSource}
            >
              {t('Открыть код')}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
