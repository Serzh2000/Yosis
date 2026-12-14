import { useEffect, useId, useRef, useState } from 'react';
import { Check, CircuitBoard, Copy, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type { ProjectSummary } from '../lib/projects';
import { language, t } from '../lib/i18n';
import { Dialog } from './Dialog';
import './project-library.css';

const actions = [
  { kind: 'rename', title: 'Переименовать', label: 'Переименовать {name}', Icon: Pencil },
  { kind: 'duplicate', title: 'Создать копию', label: 'Создать копию {name}', Icon: Copy },
  { kind: 'delete', title: 'Удалить', label: 'Удалить {name}', Icon: Trash2 },
] as const;
type ActionKind = (typeof actions)[number]['kind'];

const fileLabels: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: '{count} файл',
  few: '{count} файла',
};

export function ProjectLibraryDialog({
  projects,
  currentId,
  onOpen,
  onClose,
  onImport,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  embedded = false,
  onBusyChange,
}: {
  projects: ProjectSummary[];
  currentId?: string;
  onOpen: (id: string) => Promise<void>;
  onClose: () => void;
  onImport: () => void;
  onCreate: () => void;
  onRename: (id: string, name: string) => Promise<void>;
  onDuplicate: (id: string, name: string) => Promise<void>;
  onDelete: (project: ProjectSummary) => Promise<void>;
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const headingId = useId();
  const Heading = embedded ? 'h3' : 'h2';
  const [action, setAction] = useState<{ kind: ActionKind; project: ProjectSummary } | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement | 'create' | null>(null);
  const create = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (action || trigger.current === null) return;
    const target = trigger.current;
    (target !== 'create' && target.isConnected ? target : create.current)?.focus();
    trigger.current = null;
  }, [action]);

  const locale = language();
  const filePlural = new Intl.PluralRules(locale);
  const shortDate = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    try {
      await operation();
      // A subscription may refresh the list after the form closes. Do not focus
      // a deleted row even when React has not removed it from the DOM yet.
      if (action?.kind === 'delete') trigger.current = 'create';
      setAction(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Не удалось изменить проект.'));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <Dialog
      embedded={embedded}
      className={embedded ? 'project-library' : 'dialog project-library'}
      labelledBy={headingId}
      onClose={onClose}
      closeDisabled={busy}
      busy={busy}
    >
      <header className="project-library-heading">
        <div>
          <Heading id={headingId}>{embedded ? t('Мои проекты') : t('Ваши проекты')}</Heading>
          <p>{t('В этой библиотеке хранятся проекты, сохранённые в браузере.')}</p>
        </div>
        {!embedded && (
          <button
            type="button"
            className="icon-button project-library-close"
            aria-label={t('Закрыть проекты')}
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
        {!action && (
          <div className="project-library-controls">
            <button type="button" className="button subtle" disabled={busy} onClick={onImport}>
              <Upload size={16} aria-hidden="true" />
              {t('Импорт JSON')}
            </button>
            <button
              type="button"
              className="button primary"
              ref={create}
              disabled={busy}
              onClick={onCreate}
            >
              <Plus size={17} aria-hidden="true" />
              {t('Новый проект')}
            </button>
          </div>
        )}
      </header>
      {action && (
        <form
          className="project-library-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              action.kind === 'delete'
                ? onDelete(action.project)
                : action.kind === 'rename'
                  ? onRename(action.project.id, name)
                  : onDuplicate(action.project.id, name),
            );
          }}
        >
          <h4>
            {action.kind === 'delete'
              ? t('Удалить «{name}»?', { name: action.project.name })
              : action.kind === 'rename'
                ? t('Переименовать проект')
                : t('Создать копию проекта')}
          </h4>
          {action.kind === 'delete' ? (
            <p>{t('Исходники и стол лаборатории этого проекта будут удалены из браузера.')}</p>
          ) : (
            <label>
              {t('Название')}
              <input
                autoFocus
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                disabled={busy}
              />
            </label>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              className="button subtle"
              autoFocus={action.kind === 'delete'}
              disabled={busy}
              onClick={() => {
                setAction(null);
                setError('');
              }}
            >
              {t('Отмена')}
            </button>
            <button
              className={`button ${action.kind === 'delete' ? 'project-library-danger' : 'primary'}`}
              type="submit"
              disabled={busy}
            >
              {action.kind === 'delete'
                ? t('Удалить проект')
                : action.kind === 'rename'
                  ? t('Сохранить название')
                  : t('Создать копию')}
            </button>
          </div>
        </form>
      )}
      <div className="project-library-content" hidden={!!action} aria-busy={busy}>
        {projects.length > 0 ? (
          <>
            <div className="project-library-columns" aria-hidden="true">
              <span>{t('Проект')}</span>
              <span>{t('Изменён')}</span>
              <span>{t('Действия')}</span>
            </div>
            <ul className="saved-project-list" aria-labelledby={headingId}>
              {projects.map((saved) => {
                const active = saved.id === currentId;
                const updated = new Date(saved.updatedAt);
                const fieldsId = `${headingId}-${saved.id}`;
                return (
                  <li
                    className="saved-project-row"
                    data-current={active || undefined}
                    key={saved.id}
                  >
                    <button
                      type="button"
                      title={saved.name}
                      aria-label={t('Открыть {name}', { name: saved.name })}
                      aria-current={active ? true : undefined}
                      aria-describedby={fieldsId}
                      disabled={busy}
                      onClick={() => void run(() => onOpen(saved.id))}
                    >
                      <CircuitBoard size={20} aria-hidden="true" />
                      <span>
                        <strong>{saved.name}</strong>
                        <small id={fieldsId}>
                          {t(fileLabels[filePlural.select(saved.fileCount)] ?? '{count} файлов', {
                            count: saved.fileCount,
                          })}{' '}
                          <span aria-hidden="true">·</span> <code>{saved.top}</code>
                        </small>
                      </span>
                      {active && (
                        <span className="project-library-active" aria-hidden="true">
                          <Check size={15} />
                          <span>{t('Текущий проект')}</span>
                        </span>
                      )}
                    </button>
                    <span className="project-library-date">
                      {Number.isFinite(updated.valueOf()) && (
                        <time dateTime={updated.toISOString()}>{shortDate.format(updated)}</time>
                      )}
                    </span>
                    <div className="saved-project-actions">
                      {actions.map(({ kind, title, label, Icon }) => (
                        <button
                          className="icon-button"
                          type="button"
                          data-action={kind}
                          disabled={busy}
                          key={kind}
                          title={t(title)}
                          aria-label={t(label, { name: saved.name })}
                          onClick={(event) => {
                            trigger.current = event.currentTarget;
                            setAction({ kind, project: saved });
                            setName(
                              kind === 'duplicate'
                                ? t('{name} — копия', { name: saved.name }).slice(0, 100)
                                : saved.name,
                            );
                            setError('');
                          }}
                        >
                          <Icon size={17} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="project-library-empty">{t('Создайте первый проект.')}</p>
        )}
      </div>
      {error && (
        <div className="dialog-error" role="alert">
          {error}
        </div>
      )}
    </Dialog>
  );
}
