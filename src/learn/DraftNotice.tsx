import { t } from '../lib/i18n';
import { downloadText } from '../lib/projects';
import type { DraftIssue, exerciseDraft } from './drafts';

export function DraftNotice({
  draft,
  issue,
  onReload,
  onRetry,
  disabled,
}: {
  draft: ReturnType<typeof exerciseDraft>;
  issue: DraftIssue | null;
  onReload: () => void;
  onRetry: () => void;
  disabled: boolean;
}) {
  if (!issue) return null;
  const text = draft.open();
  return (
    <div className="learn-sim-bar" role="alert">
      <span className="learn-note">
        {issue === 'conflict'
          ? t('В другой вкладке черновик изменился. Ваши правки остались в этой вкладке.')
          : issue === 'too-large'
            ? t('Черновик слишком большой. Новая версия не сохранена.')
            : t('Не удалось сохранить черновик в браузере.')}
      </span>
      {text !== null && (
        <button
          type="button"
          className="button subtle"
          onClick={() => downloadText(draft.filename, text, 'text/plain')}
        >
          {t('Скачать мои правки')}
        </button>
      )}
      {issue === 'unavailable' && text !== null && (
        <button type="button" className="button subtle" disabled={disabled} onClick={onRetry}>
          {t('Повторить сохранение')}
        </button>
      )}
      <button
        type="button"
        className="button subtle"
        disabled={disabled}
        onClick={() => {
          if (
            text === null ||
            window.confirm(t('Отбросить местные правки и открыть сохранённый черновик?'))
          )
            onReload();
        }}
      >
        {t('Открыть сохранённую версию')}
      </button>
    </div>
  );
}
