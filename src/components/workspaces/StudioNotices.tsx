import { ArrowRight, Circle, GraduationCap, RotateCcw, X } from 'lucide-react';
import type { SourceFile } from '../../../shared/types';
import type { StaleExampleCopy } from '../../lib/example-origin';
import type { LearningGuide } from '../../lib/learning-types';
import type { WorkTab } from '../../lib/studio-tabs';
import { t } from '../../lib/i18n';

/** Сообщения под навигацией: ошибки, информация, устаревший пример, отмена удаления, наставник. */
export function StudioNotices({
  workTab,
  error,
  healthError,
  pollError,
  saveFailed,
  storageError,
  onCloseError,
  onReconnect,
  missingTop,
  onChooseTop,
  info,
  onCloseInfo,
  staleExample,
  onOpenFreshExample,
  onDismissStaleExample,
  deletedFile,
  onRestoreFile,
  onCloseDeletedFile,
  learningGuide,
  onBackToLesson,
  onHideGuide,
}: {
  workTab: WorkTab;
  error: string;
  healthError: string;
  pollError: string;
  saveFailed: boolean;
  storageError: string;
  onCloseError: () => void;
  onReconnect: () => void;
  missingTop?: string;
  onChooseTop: () => void;
  info: string;
  onCloseInfo: () => void;
  staleExample: StaleExampleCopy | null;
  onOpenFreshExample: () => void;
  onDismissStaleExample: () => void;
  deletedFile: SourceFile | null;
  onRestoreFile: () => void;
  onCloseDeletedFile: () => void;
  learningGuide: LearningGuide | null;
  onBackToLesson: () => void;
  onHideGuide: () => void;
}) {
  return (
    <>
      {(error || healthError || pollError || saveFailed) && (
        <div className="notice error-notice" role="alert">
          <Circle size={12} />
          <span>
            {error ||
              (healthError
                ? t('Сервис сборки недоступен: {error}', { error: healthError })
                : pollError
                  ? t('Связь со сборкой прервана: {error} Повторяем подключение…', {
                      error: pollError,
                    })
                  : storageError || t('Не удалось сохранить проект в браузере.'))}
          </span>
          {healthError && (
            <button onClick={onReconnect}>
              <RotateCcw size={13} />
              {t('Подключиться')}
            </button>
          )}
          {error && (
            <button
              className="notice-close"
              aria-label={t('Закрыть сообщение')}
              onClick={onCloseError}
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}
      {missingTop !== undefined && workTab !== 'lessons' && (
        <div className="notice undo-notice" role="status">
          <span>{t('Модуль «{name}» не найден в проекте.', { name: missingTop })}</span>
          <button onClick={onChooseTop}>{t('Выбрать модуль')}</button>
        </div>
      )}
      {info && (
        <div className="notice" role="status">
          <span>{info}</span>
          <button
            className="notice-close"
            aria-label={t('Закрыть сообщение')}
            onClick={onCloseInfo}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {staleExample && (
        <div className="notice" role="status" data-testid="stale-example-notice">
          <span>
            {t(
              t(
                '{prefix} примера «{title}», а в библиотеке пример с тех пор исправлен. Ваш проект не изменён.',
              ),
              {
                prefix:
                  staleExample.certainty === 'guess' ? t('Похоже, это копия') : t('Это копия'),
                title: staleExample.example.title,
              },
            )}
          </span>
          <button onClick={onOpenFreshExample}>{t('Открыть свежую копию')}</button>
          <button
            className="notice-close"
            aria-label={t('Скрыть напоминание об обновлении примера')}
            onClick={onDismissStaleExample}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {deletedFile && (
        <div className="notice undo-notice">
          <span>{t('Файл {name} удалён.', { name: deletedFile.name })}</span>
          <button onClick={onRestoreFile}>
            <RotateCcw size={13} />
            {t('Восстановить')}
          </button>
          <button
            className="notice-close"
            aria-label={t('Закрыть сообщение об удалении')}
            onClick={onCloseDeletedFile}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {learningGuide && workTab !== 'lessons' && (
        <aside className="learning-tutor-dock" aria-label={t('Наставник')}>
          <GraduationCap size={18} />
          <div>
            <strong>{learningGuide.title}</strong>
            <span title={learningGuide.tip}>{learningGuide.tip}</span>
          </div>
          <button className="button subtle" onClick={onBackToLesson}>
            {t('Вернуться к уроку')}
            <ArrowRight size={13} />
          </button>
          <button className="icon-button" aria-label={t('Скрыть наставника')} onClick={onHideGuide}>
            <X size={13} />
          </button>
        </aside>
      )}
    </>
  );
}
