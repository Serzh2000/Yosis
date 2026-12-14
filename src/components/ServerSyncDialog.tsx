import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CircuitBoard,
  CloudDownload,
  CloudUpload,
  FolderOpen,
  LogOut,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import type { Project } from '../../shared/types';
import { Dialog } from './Dialog';
import {
  downloadCourse,
  removeServerProject,
  restoreCourse,
  serverProject,
  serverProjects,
  uploadCourse,
  uploadProject,
} from '../lib/server-sync';
import type { CourseBackup, ServerProjectSummary } from '../lib/server-sync';
import { language, t } from '../lib/i18n';
import { ApiError } from '../lib/api';
import './server-sync.css';

function projectDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language(), { dateStyle: 'medium', timeStyle: 'short' }).format(
    date,
  );
}

export function ServerSyncDialog({
  project,
  user,
  onClose,
  onOpenCopy,
  onCourseRestore,
  onLogout,
  canLogout,
  embedded = false,
  onBusyChange,
}: {
  project: Project;
  user: string;
  onClose: () => void;
  onOpenCopy: (load: () => Promise<Project>) => Promise<void>;
  onCourseRestore: () => void;
  onLogout: () => Promise<void>;
  canLogout: boolean;
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [projects, setProjects] = useState<ServerProjectSummary[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<'upload' | 'course-upload' | 'course-restore' | null>(
    null,
  );
  const [course, setCourse] = useState<CourseBackup | null>(null);
  const [deleting, setDeleting] = useState<ServerProjectSummary | null>(null);
  const headingId = useId();
  const projectsId = useId();
  const courseId = useId();
  const confirmationId = useId();
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const confirming = !!(confirm || deleting);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => {
      if (busy) onBusyChange?.(false);
    };
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (confirming) confirmHeading.current?.focus();
  }, [confirming]);

  function showError(cause: unknown) {
    setError(
      cause instanceof Error ? cause.message : t('Не удалось обменяться данными с сервером.'),
    );
  }

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await operation();
    } catch (cause) {
      showError(cause);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let live = true;
    setBusy(true);
    setProjects(null);
    setError('');
    setMessage('');
    void serverProjects()
      .then((value) => {
        if (live) setProjects(value);
      })
      .catch((cause) => {
        if (live) showError(cause);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [user]);
  const title = t('Проекты и прогресс на сервере');
  const remote = projects?.find((item) => item.id === project.id);
  const contents = (
    <>
      <header className="server-sync-intro">
        {embedded && <h3 id={headingId}>{title}</h3>}
        <p>{t('Выберите, какие проекты и учебный прогресс сохранить на сервере.')}</p>
      </header>
      <div className="server-sync-session">
        <Server size={22} aria-hidden="true" />
        <div>
          <span>{t('Сеанс на сервере')}</span>
          <strong>{user}</strong>
        </div>
        {canLogout && (
          <button
            type="button"
            className="button subtle"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await onLogout();
                onClose();
              })
            }
          >
            <LogOut size={16} aria-hidden="true" />
            {t('Завершить сеанс')}
          </button>
        )}
      </div>
      {confirming ? (
        <section className="server-sync-confirm" aria-labelledby={confirmationId}>
          <h4 id={confirmationId} ref={confirmHeading} tabIndex={-1}>
            {deleting
              ? t('Удалить «{name}» с сервера?', { name: deleting.name })
              : confirm === 'upload'
                ? t('Обновить серверную версию «{name}»?', { name: remote?.name ?? '' })
                : confirm === 'course-upload'
                  ? t('Сохранить текущий прогресс курса?')
                  : t('Восстановить прогресс курса с сервера?')}
          </h4>
          <p>
            {confirm === 'course-restore'
              ? t(
                  'Текущий прогресс и черновики уроков в этом браузере будут заменены выбранной серверной копией.',
                )
              : confirm === 'course-upload'
                ? t(
                    'Серверная копия прогресса будет заменена текущими результатами и черновиками этого браузера.',
                  )
                : deleting
                  ? t('Локальная копия останется в браузере.')
                  : t(
                      'На сервер будут записаны текущие исходники и стол лаборатории. Изменения других сеансов проверяются перед записью.',
                    )}
          </p>
          <div className="server-sync-actions">
            <button
              type="button"
              className="button subtle"
              disabled={busy}
              onClick={() => {
                setConfirm(null);
                setDeleting(null);
                setCourse(null);
              }}
            >
              {t('Отмена')}
            </button>
            <button
              type="button"
              className={deleting ? 'button subtle server-sync-danger' : 'button primary'}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (deleting) {
                    try {
                      await removeServerProject(deleting.id, deleting.revision);
                    } catch (cause) {
                      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
                        setDeleting(null);
                        setProjects(await serverProjects().catch(() => projects));
                      }
                      throw cause;
                    }
                    setProjects(
                      (previous) => previous?.filter((item) => item.id !== deleting.id) ?? null,
                    );
                    setDeleting(null);
                  } else if (confirm === 'upload') {
                    await uploadProject(project, remote?.revision);
                    setProjects(await serverProjects());
                    setMessage(t('Проект сохранён на сервере.'));
                  } else if (confirm === 'course-upload') {
                    await uploadCourse();
                    setMessage(t('Прогресс курса сохранён на сервере.'));
                  } else if (course) {
                    restoreCourse(course);
                    onCourseRestore();
                    setMessage(t('Прогресс курса восстановлен.'));
                  }
                  setConfirm(null);
                  setCourse(null);
                })
              }
            >
              {deleting
                ? t('Удалить с сервера')
                : confirm === 'course-restore'
                  ? t('Восстановить')
                  : t('Сохранить')}
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="server-sync-projects" aria-labelledby={projectsId}>
            <header className="server-sync-section-heading">
              <h4 id={projectsId}>{t('Проекты на сервере')}</h4>
              <button
                type="button"
                className="button subtle"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setProjects(await serverProjects());
                    setMessage(t('Список обновлён.'));
                  })
                }
              >
                <RefreshCw size={15} aria-hidden="true" />
                {t('Обновить список')}
              </button>
            </header>
            <div className="server-sync-current">
              <CircuitBoard size={21} aria-hidden="true" />
              <div>
                <span>{t('Текущий проект')}</span>
                <strong>{project.name}</strong>
              </div>
              <button
                type="button"
                className="button primary"
                aria-label={t('Сохранить «{name}» на сервере', { name: project.name })}
                disabled={busy}
                onClick={() =>
                  remote
                    ? setConfirm('upload')
                    : void run(async () => {
                        await uploadProject(project);
                        setProjects(await serverProjects());
                        setMessage(t('Проект сохранён на сервере.'));
                      })
                }
              >
                <CloudUpload size={16} aria-hidden="true" />
                {t('Сохранить на сервере')}
              </button>
            </div>
            {projects?.length ? (
              <ul className="server-sync-project-list">
                {projects.map((item) => {
                  const date = projectDate(item.updatedAt);
                  return (
                    <li className="server-sync-project-row" key={item.id}>
                      <button
                        type="button"
                        className="server-sync-project-open"
                        disabled={busy}
                        aria-label={t('Открыть локальную копию «{name}»', { name: item.name })}
                        onClick={() =>
                          void run(async () => {
                            await onOpenCopy(async () => (await serverProject(item.id)).project);
                            onClose();
                          })
                        }
                      >
                        <FolderOpen size={19} aria-hidden="true" />
                        <span>
                          <strong>{item.name}</strong>
                          <small>{t('Верхний модуль {top}', { top: item.top })}</small>
                        </span>
                        {date && <time dateTime={item.updatedAt}>{date}</time>}
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button server-sync-remove"
                        aria-label={t('Удалить «{name}» с сервера', { name: item.name })}
                        title={t('Удалить с сервера')}
                        disabled={busy}
                        onClick={() => setDeleting(item)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : projects ? (
              <div className="server-sync-empty">
                <FolderOpen size={24} aria-hidden="true" />
                <div>
                  <strong>{t('Серверная библиотека пока пуста.')}</strong>
                  <p>{t('Сохраните текущий проект, чтобы он появился в этом списке.')}</p>
                </div>
              </div>
            ) : busy ? (
              <p className="server-sync-loading" role="status">
                {t('Загружаем проекты с сервера…')}
              </p>
            ) : null}
          </section>
          <section className="server-sync-course" aria-labelledby={courseId}>
            <div>
              <h4 id={courseId}>{t('Прогресс курса')}</h4>
              <p>
                {t(
                  'Копия включает результаты и черновики курса в студии. Прогресс и черновики учебника /learn хранятся отдельно.',
                )}
              </p>
            </div>
            <div className="server-sync-actions">
              <button
                type="button"
                className="button subtle"
                disabled={busy}
                onClick={() => setConfirm('course-upload')}
              >
                <CloudUpload size={16} aria-hidden="true" />
                {t('Сохранить прогресс курса')}
              </button>
              <button
                type="button"
                className="button subtle"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setCourse(await downloadCourse());
                    setConfirm('course-restore');
                  })
                }
              >
                <CloudDownload size={16} aria-hidden="true" />
                {t('Восстановить прогресс курса')}
              </button>
            </div>
          </section>
        </>
      )}
      {error && (
        <div className="dialog-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <p className="server-sync-status" role="status">
          {message}
        </p>
      )}
    </>
  );

  if (embedded)
    return (
      <section className="server-sync" aria-labelledby={headingId} aria-busy={busy}>
        {contents}
      </section>
    );

  return (
    <Dialog
      title={title}
      className="dialog server-sync-dialog"
      onClose={onClose}
      closeDisabled={busy}
      busy={busy}
    >
      <div className="server-sync">{contents}</div>
      <div className="server-sync-actions server-sync-footer">
        <button type="button" className="button subtle" disabled={busy} onClick={onClose}>
          {t('Закрыть')}
        </button>
      </div>
    </Dialog>
  );
}
