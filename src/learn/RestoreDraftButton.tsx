import { t } from '../lib/i18n';
import { downloadText } from '../lib/projects';
import type { exerciseDraft } from './drafts';

export function RestoreDraftButton({
  draft,
  onRestore,
  disabled,
}: {
  draft: ReturnType<typeof exerciseDraft>;
  onRestore: (value: string) => void;
  disabled: boolean;
}) {
  if (!draft.hasRecovery()) return null;
  const hasDraft = draft.open() !== null;
  return (
    <button
      type="button"
      className="button subtle"
      disabled={disabled}
      onClick={() => {
        if (
          !window.confirm(
            t(
              'У старого черновика нет подтверждённого владельца. Восстанавливайте его, только если это ваша работа.',
            ),
          )
        )
          return;
        const value = draft.recover();
        if (value === null) return;
        if (draft.open() === null && draft.load() === null) onRestore(value);
        else downloadText(draft.recoveryFilename, value, 'text/plain');
      }}
    >
      {hasDraft
        ? t('Скачать старый черновик этого компьютера')
        : t('Восстановить старый черновик этого компьютера')}
    </button>
  );
}
