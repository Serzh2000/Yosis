import { useRef, useState } from 'react';
import {
  BookOpen,
  CircuitBoard,
  Download,
  Folder,
  Link2,
  Plus,
  Save,
  Upload,
  X,
  CloudUpload,
  FolderOpen,
} from 'lucide-react';
import type { BuildResult, Project } from '../../shared/types';
import { downloadText, type ProjectSummary } from '../lib/projects';
import { Dialog } from './Dialog';
import { ExamplesDialog } from './ExamplesDialog';
import { ProjectLibraryDialog } from './ProjectLibraryDialog';
import { ProjectWizard } from './ProjectWizard';
import { examples } from '../lib/examples';
import { boards } from '../../shared/boards';
import './project-hub.css';
import { t } from '../lib/i18n';

export interface ProjectHubProps {
  /** Saving projects and progress on the server lives with the other project actions. */
  onServer?: () => void;
  serverLabel?: string;
  project: Project;
  projects: ProjectSummary[];
  build: BuildResult | null;
  /** Сразу открыть мастер с этой заготовкой, например `schematic`. */
  initialStart?: string;
  buildFresh: boolean;
  onClose: () => void;
  onCreate: (project: Project) => Promise<void>;
  onOpen: (id: string) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onDuplicate: (id: string, name: string) => Promise<void>;
  onDelete: (id: string, revision: string) => Promise<void>;
  onImport: () => void;
  /** Open a folder with a Gowin EDA project or plain Verilog files. */
  onImportFolder?: () => void;
  onSave: () => Promise<void>;
}

/** One project window owns creation, examples, the library and current-project actions. */
export function ProjectHub(props: ProjectHubProps) {
  const [page, setPage] = useState<'create' | 'library' | 'current'>('create');
  const [start, setStart] = useState<string | null>(props.initialStart ?? null);
  const [catalog, setCatalog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(props.project.name);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const names = props.projects.map((project) => project.name);
  const exportName = props.project.name.replace(/[^A-Za-z0-9_-]/g, '_') || 'project';
  function navigate(next: typeof page) {
    setPage(next);
    setMessage('');
    setError('');
    heading.current?.focus();
  }
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError('');
    try {
      await action();
      setMessage(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Не удалось выполнить действие.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      className="project-hub"
      backdropClassName="project-hub-backdrop"
      labelledBy="project-hub-heading"
      onClose={props.onClose}
      closeDisabled={busy}
      busy={busy}
      initialFocus="[data-create-choice]"
    >
      <header className="project-hub-heading">
        <Folder size={22} />
        <div>
          <h2 id="project-hub-heading" ref={heading} tabIndex={-1}>
            {t('Проекты')}
          </h2>
          <p>{t('Создайте своё устройство или продолжите сохранённое')}</p>
        </div>
        <nav className="project-hub-nav" aria-label={t('Разделы проектов')}>
          {(
            [
              ['create', t('Создание'), Plus],
              ['library', t('Мои проекты'), Folder],
              ['current', t('Текущий проект'), Save],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              aria-pressed={page === id}
              disabled={busy}
              onClick={() => navigate(id)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
          {props.onServer && (
            <button disabled={busy} onClick={props.onServer}>
              <CloudUpload size={16} aria-hidden="true" />
              {props.serverLabel ?? t('Синхронизация')}
            </button>
          )}
        </nav>
        <button
          className="icon-button"
          aria-label={t('Закрыть проекты')}
          disabled={busy}
          onClick={props.onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="project-hub-content">
        {page === 'create' &&
          (start ? (
            <ProjectWizard
              key={start}
              embedded
              initialStart={start}
              initialStep={1}
              existingNames={names}
              initialName={start === 'blank' ? undefined : `my-${start}`}
              onBusyChange={setBusy}
              onCreate={props.onCreate}
              onClose={() => {
                setStart(null);
                heading.current?.focus();
              }}
            />
          ) : catalog ? (
            <ExamplesDialog
              embedded
              chooseLabel={t('Выбрать этот пример')}
              onClose={() => setCatalog(false)}
              onChoose={setStart}
            />
          ) : (
            <section className="project-hub-start">
              <h3>{t('С чего начнём?')}</h3>
              <p>
                {t(
                  'Все варианты создают отдельный проект. Текущие исходники сохранятся в библиотеке.',
                )}
              </p>
              <div className="project-hub-choices">
                <button data-create-choice onClick={() => setStart('blank')}>
                  <Plus size={28} />
                  <strong>{t('С нуля')}</strong>
                  <span>{t('Напишите Verilog и назначьте физические выводы платы.')}</span>
                </button>
                <button onClick={() => setStart('schematic')}>
                  <CircuitBoard size={28} />
                  <strong>{t('Из логических элементов')}</strong>
                  <span>
                    {t('Соберите схему на холсте. Приложение создаст Verilog для сборки.')}
                  </span>
                </button>
                <button onClick={() => setCatalog(true)}>
                  <BookOpen size={28} />
                  <strong>{t('На основе примера')}</strong>
                  <span>
                    {t('{count} проектов с комментариями, заданиями и назначенными выводами.', {
                      count: examples.length,
                    })}
                  </span>
                </button>
                <button onClick={() => setStart('saylinx')}>
                  <CircuitBoard size={28} />
                  <strong>{boards.saylinx.name}</strong>
                  <span>{t('Проверка кнопок, светодиодов, зуммера и четырёх разрядов.')}</span>
                </button>
                <button
                  onClick={() => {
                    props.onClose();
                    props.onImport();
                  }}
                >
                  <Upload size={28} />
                  <strong>{t('Импорт проекта')}</strong>
                  <span>{t('Продолжите работу из сохранённого файла JSON.')}</span>
                </button>
                {props.onImportFolder && (
                  <button
                    onClick={() => {
                      props.onClose();
                      props.onImportFolder!();
                    }}
                  >
                    <FolderOpen size={28} />
                    <strong>{t('Папка проекта Gowin')}</strong>
                    <span>
                      {t('Откройте папку с файлом .gprj или просто с файлами Verilog и .cst.')}
                    </span>
                  </button>
                )}
              </div>
            </section>
          ))}
        {page === 'library' && (
          <ProjectLibraryDialog
            embedded
            onBusyChange={setBusy}
            projects={props.projects}
            currentId={props.project.id}
            onClose={props.onClose}
            onOpen={props.onOpen}
            onRename={props.onRename}
            onDuplicate={props.onDuplicate}
            onDelete={props.onDelete}
            onImport={() => {
              props.onClose();
              props.onImport();
            }}
            onCreate={() => {
              setStart(null);
              setCatalog(false);
              navigate('create');
            }}
          />
        )}
        {page === 'current' && (
          <section className="project-hub-current">
            <h3>{props.project.name}</h3>
            <p>
              {t('{count} файлов · верхний модуль', { count: props.project.files.length })}{' '}
              <code>{props.project.top}</code> · {boards[props.project.board].name}
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => props.onRename(props.project.id!, name), t('Название сохранено.'));
              }}
            >
              <label>
                {t('Название проекта')}
                <input
                  required
                  maxLength={100}
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <button type="submit" className="button subtle" disabled={busy}>
                {t('Сохранить название')}
              </button>
            </form>
            <div className="project-hub-actions">
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => void run(props.onSave, t('Проект сохранён в браузере.'))}
              >
                <Save size={16} />
                {t('Сохранить сейчас')}
              </button>
              <button
                className="button subtle"
                onClick={() =>
                  downloadText(`${exportName}.json`, JSON.stringify(props.project, null, 2))
                }
              >
                <Download size={16} />
                {t('Экспорт проекта JSON')}
              </button>
              <button
                className="button subtle"
                onClick={() =>
                  void run(
                    () => navigator.clipboard.writeText(window.location.href),
                    t('Ссылка скопирована. Для передачи исходников используйте экспорт проекта.'),
                  )
                }
              >
                <Link2 size={16} />
                {t('Ссылка на вкладку')}
              </button>
              <button
                className="button subtle"
                disabled={!props.buildFresh || !props.build?.rtl}
                onClick={() => downloadText('rtl.json', JSON.stringify(props.build?.rtl, null, 2))}
              >
                <Download size={16} />
                {t('Нетлист RTL')}
              </button>
              <button
                className="button subtle"
                disabled={!props.buildFresh || !props.build?.technology}
                onClick={() =>
                  downloadText('technology.json', JSON.stringify(props.build?.technology, null, 2))
                }
              >
                <Download size={16} />
                {t('Нетлист Gowin')}
              </button>
            </div>
            <p>
              {t(
                'Изменения сохраняются автоматически. Проекты этого браузера доступны в разделе «Мои проекты».',
              )}
            </p>
          </section>
        )}
      </div>
      {message && (
        <p className="hub-message" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
