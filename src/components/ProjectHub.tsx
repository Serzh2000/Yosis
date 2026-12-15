import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  CircuitBoard,
  CloudUpload,
  Download,
  FileCode2,
  Folder,
  FolderOpen,
  Link2,
  Plus,
  Save,
  X,
} from 'lucide-react';
import type { BuildResult, Project } from '../../shared/types';
import { downloadText, type ProjectSummary } from '../lib/projects';
import { projectBackup } from '../lib/project-bench';
import { Dialog } from './Dialog';
import { ExamplesDialog } from './ExamplesDialog';
import { ProjectCreateChoices } from './ProjectCreateChoices';
import { ProjectLibraryDialog } from './ProjectLibraryDialog';
import { ProjectWizard } from './ProjectWizard';
import { boards, tangBoardIds, type TangBoardId } from '../../shared/boards';
import { suggestWizardName } from '../lib/project-wizard';
import { copyToTang } from '../lib/tang-copy';
import './project-hub.css';
import { t } from '../lib/i18n';

export type ProjectHubView = 'create' | 'examples' | 'library';
type ReportSection = 'save' | 'export' | 'backup' | 'board';

export interface ProjectHubProps {
  renderSync: (onBusyChange: (busy: boolean) => void) => ReactNode;
  project: Project;
  projects: ProjectSummary[];
  build: BuildResult | null;
  /** Сразу открыть мастер с этой заготовкой, например `schematic`. */
  initialStart?: string;
  initialView?: ProjectHubView;
  buildFresh: boolean;
  onClose: () => void;
  onCreate: (project: Project) => Promise<void>;
  onOpen: (id: string) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onDuplicate: (id: string, name: string) => Promise<void>;
  onDelete: (project: ProjectSummary) => Promise<void>;
  onImport: () => void;
  /** Open a folder with a Gowin EDA project or plain Verilog files. */
  onImportFolder?: () => void;
  onSave: () => Promise<void>;
}

/** One project window owns creation, examples, the library and current-project actions. */
export function ProjectHub(props: ProjectHubProps) {
  const [page, setPage] = useState<'create' | 'library' | 'current' | 'sync'>(
    props.initialView === 'library' ? 'library' : 'create',
  );
  const [start, setStart] = useState<string | null>(props.initialStart ?? null);
  const [catalog, setCatalog] = useState(props.initialView === 'examples');
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<TangBoardId | ''>('');
  const [name, setName] = useState<string | null>(null);
  // A report stays in the section whose button caused it, under that button.
  const [report, setReport] = useState<{
    section: ReportSection;
    text: string;
    failed: boolean;
  } | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const names = useMemo(() => props.projects.map((project) => project.name), [props.projects]);
  const copy = useMemo(() => {
    if (!target || page !== 'current' || target === props.project.board) return;
    try {
      const base = props.project.name.slice(0, 80) + '-' + target;
      return copyToTang(props.project, target, suggestWizardName(names, base));
    } catch (error) {
      return error instanceof Error ? error.message : t('Не удалось выполнить действие.');
    }
  }, [names, props.project, target, page]);
  const exportName = props.project.name.replace(/[^A-Za-z0-9_-]/g, '_') || 'project';
  useLayoutEffect(() => {
    const pane = content.current;
    if (!pane || !restoreFocus.current) return;
    const heading = pane.querySelector<HTMLElement>(
      '.project-hub-main:not([hidden]) h2, .project-hub-main:not([hidden]) h3',
    );
    // The server section arrives after the switch; the choice waits for its heading.
    if (!heading && page === 'sync') return;
    restoreFocus.current = false;
    pane.scrollTo({ top: 0 });
    heading?.setAttribute('tabindex', '-1');
    (heading ?? pane).focus({ preventScroll: true });
  });
  function navigate(next: typeof page) {
    if (page === next) return;
    restoreFocus.current = true;
    setPage(next);
    setReport(null);
    setName(null);
  }
  function chooseStart(next: string | null) {
    restoreFocus.current = true;
    setStart(next);
  }
  function showCatalog(visible: boolean) {
    restoreFocus.current = true;
    setCatalog(visible);
  }
  async function run(action: () => Promise<void>, success: string, section: ReportSection) {
    setBusy(true);
    setReport(null);
    try {
      await action();
      setReport({ section, text: success, failed: false });
    } catch (cause) {
      setReport({
        section,
        text: cause instanceof Error ? cause.message : t('Не удалось выполнить действие.'),
        failed: true,
      });
    } finally {
      setBusy(false);
    }
  }
  const reportOf = (section: ReportSection) =>
    report?.section === section && (
      <p
        className={report.failed ? 'dialog-error' : 'hub-message'}
        role={report.failed ? 'alert' : 'status'}
      >
        {report.text}
      </p>
    );
  return (
    <Dialog
      className="project-hub"
      backdropClassName="project-hub-backdrop"
      labelledBy="project-hub-heading"
      onClose={props.onClose}
      closeDisabled={busy}
      busy={busy}
      initialFocus={
        props.initialView === 'examples'
          ? '.examples-search input'
          : props.initialView === 'library' || props.initialStart
            ? '[aria-pressed="true"]'
            : '[data-create-choice]'
      }
    >
      <header className="project-hub-heading">
        <span className="project-hub-heading-icon">
          <Folder size={19} aria-hidden="true" />
        </span>
        <h2 id="project-hub-heading">{t('Проекты')}</h2>
        <button
          type="button"
          className="button subtle project-hub-close"
          aria-label={t('Закрыть проекты')}
          disabled={busy}
          onClick={props.onClose}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{t('Назад в студию')}</span>
          <X size={19} aria-hidden="true" />
        </button>
      </header>
      <div className="project-hub-rail">
        <nav className="project-hub-nav" aria-label={t('Разделы проектов')}>
          {(
            [
              ['create', t('Создание'), Plus],
              ['library', t('Мои проекты'), FolderOpen],
              ['current', t('Текущий проект'), CircuitBoard],
              ['sync', t('Синхронизация'), CloudUpload],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={page === id}
              disabled={busy}
              onClick={() => navigate(id)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="project-hub-open-project">
          <small>{t('Открыт в студии')}</small>
          <strong title={props.project.name}>{props.project.name}</strong>
          <span>{boards[props.project.board].name}</span>
        </div>
      </div>
      <div className="project-hub-content" ref={content} tabIndex={-1}>
        {/* An open wizard stays mounted, so a walk to another section keeps its draft. */}
        {(page === 'create' || !!start) && (
          <div
            className="project-hub-main"
            hidden={page !== 'create'}
            data-catalog={(page === 'create' && catalog && !start) || undefined}
          >
            {start ? (
              <ProjectWizard
                key={start}
                embedded
                initialStart={start}
                initialTang={props.project.board === 'saylinx' ? undefined : props.project.board}
                initialStep={1}
                existingNames={names}
                initialName={
                  start === 'blank'
                    ? undefined
                    : start === 'tang-blink'
                      ? 'my-blink'
                      : `my-${start}`
                }
                onBusyChange={setBusy}
                onCreate={props.onCreate}
                onClose={() => chooseStart(null)}
              />
            ) : catalog ? (
              <ExamplesDialog
                embedded
                chooseLabel={t('Выбрать этот пример')}
                onClose={() => showCatalog(false)}
                onChoose={chooseStart}
              />
            ) : (
              <ProjectCreateChoices
                onBlank={() => chooseStart('blank')}
                onSchematic={() => chooseStart('schematic')}
                onExamples={() => showCatalog(true)}
                onTang={() => chooseStart('tang-blink')}
                onSaylinx={() => chooseStart('saylinx')}
                onImport={() => {
                  props.onClose();
                  props.onImport();
                }}
                onImportFolder={
                  props.onImportFolder &&
                  (() => {
                    props.onClose();
                    props.onImportFolder?.();
                  })
                }
              />
            )}
          </div>
        )}
        {page !== 'create' && (
          <div className="project-hub-main">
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
                <h3 className="project-hub-title">{t('Текущий проект')}</h3>
                <div className="project-hub-project">
                  <div className="project-hub-project-name">
                    <span className="project-hub-project-icon">
                      <CircuitBoard size={24} aria-hidden="true" />
                    </span>
                    <strong>{props.project.name}</strong>
                  </div>
                  <dl>
                    <div>
                      <dt>{t('Плата')}</dt>
                      <dd>{boards[props.project.board].name}</dd>
                    </div>
                    <div>
                      <dt>{t('Верхний модуль')}</dt>
                      <dd>
                        <code>{props.project.top}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>{t('Файлы')}</dt>
                      <dd>{props.project.files.length}</dd>
                    </div>
                  </dl>
                </div>
                <section
                  className="project-hub-project-section"
                  aria-labelledby="project-save-heading"
                >
                  <h4 id="project-save-heading">{t('Сохранение проекта')}</h4>
                  <form
                    className="hub-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!name?.trim() || !props.project.id || name.trim() === props.project.name)
                        return;
                      const next = name.trim();
                      const id = props.project.id;
                      void run(
                        async () => {
                          await props.onRename(id, next);
                          setName(null);
                        },
                        t('Название сохранено.'),
                        'save',
                      );
                    }}
                  >
                    <label htmlFor="project-rename-name">{t('Название проекта')}</label>
                    <div className="hub-rename-row">
                      <input
                        id="project-rename-name"
                        required
                        maxLength={100}
                        value={name ?? props.project.name}
                        disabled={busy}
                        onChange={(event) => setName(event.target.value)}
                      />
                      <button
                        type="submit"
                        className="button subtle"
                        disabled={busy || !name?.trim() || name.trim() === props.project.name}
                      >
                        {t('Сохранить название')}
                      </button>
                    </div>
                  </form>
                  <div className="project-hub-autosave">
                    <p>
                      {t(
                        'Изменения сохраняются автоматически. Проекты этого браузера доступны в разделе «Мои проекты».',
                      )}
                    </p>
                    <button
                      type="button"
                      className="button subtle"
                      disabled={busy}
                      onClick={() =>
                        void run(props.onSave, t('Проект сохранён в браузере.'), 'save')
                      }
                    >
                      <Save size={16} aria-hidden="true" />
                      {t('Сохранить сейчас')}
                    </button>
                  </div>
                  {reportOf('save')}
                </section>
                {props.project.board !== 'saylinx' && (
                  <section
                    className="project-hub-project-section hub-board-copy"
                    aria-labelledby="copy-board-heading"
                  >
                    <h4 id="copy-board-heading">{t('Копия для другой платы')}</h4>
                    <div className="hub-rename-row">
                      <select
                        aria-label={t('Плата для копии')}
                        value={target}
                        disabled={busy}
                        onChange={(event) => {
                          setTarget(event.target.value as TangBoardId | '');
                          setReport(null);
                        }}
                      >
                        <option value="">{t('Выберите плату')}</option>
                        {tangBoardIds
                          .filter((id) => id !== props.project.board)
                          .map((id) => (
                            <option key={id} value={id}>
                              {boards[id].name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="button subtle"
                        disabled={busy || !copy || typeof copy === 'string'}
                        onClick={() => {
                          if (copy && typeof copy !== 'string')
                            void run(
                              () => props.onCreate(copy.project),
                              t('Копия создана'),
                              'board',
                            );
                        }}
                      >
                        {t('Создать копию')}
                      </button>
                    </div>
                    {typeof copy === 'string' ? (
                      <p role="alert">{copy}</p>
                    ) : (
                      copy && (
                        <div role="status">
                          <p>
                            <strong>{copy.project.name}</strong> ·{' '}
                            {boards[copy.project.board].device}
                          </p>
                          <p>
                            {t(
                              'Код и схема сохранятся. Ограничения и макет останутся в оригинале. Проверьте назначения и полярность кнопок и светодиодов.',
                            )}
                          </p>
                          <p>
                            {copy.project.board !== 'saylinx' &&
                              boards[props.project.board].clockMHz !==
                                boards[copy.project.board].clockMHz && (
                                <strong>
                                  {t(
                                    'Частота изменится с {from} до {to} МГц. Проверьте делители частоты в коде.',
                                    {
                                      from: boards[props.project.board].clockMHz,
                                      to: boards[copy.project.board].clockMHz,
                                    },
                                  )}{' '}
                                </strong>
                              )}
                            {copy.assigned.length
                              ? copy.assigned.join(' · ')
                              : t('Назначьте выводы вручную.')}
                          </p>
                          {copy.review.length > 0 && (
                            <p className="hub-board-review">
                              {t('Проверьте вручную')} — {copy.review.slice(0, 12).join(', ')}
                              {copy.review.length > 12 && ` … (+${copy.review.length - 12})`}
                            </p>
                          )}
                        </div>
                      )
                    )}
                    {reportOf('board')}
                  </section>
                )}
                <section
                  className="project-hub-project-section"
                  aria-labelledby="project-export-heading"
                >
                  <h4 id="project-export-heading">{t('Экспорт и ссылки')}</h4>
                  <div className="hub-actions">
                    <button
                      type="button"
                      className="hub-action"
                      aria-label={t('Экспорт проекта JSON')}
                      disabled={busy}
                      onClick={() =>
                        void run(
                          async () =>
                            downloadText(
                              `${exportName}.json`,
                              JSON.stringify(await projectBackup(props.project)),
                            ),
                          t('Копия проекта скачана.'),
                          'backup',
                        )
                      }
                    >
                      <span className="hub-action-icon" aria-hidden="true">
                        <Download size={17} />
                      </span>
                      <span className="hub-action-text">
                        <strong>{t('Экспорт проекта JSON')}</strong>
                        <small>
                          {t(
                            'Исходники, назначения выводов, настройки и стол лаборатории в одном файле.',
                          )}
                        </small>
                      </span>
                      <ChevronRight size={17} className="hub-action-arrow" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="hub-action"
                      aria-label={t('Ссылка на вкладку')}
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => navigator.clipboard.writeText(window.location.href),
                          t(
                            'Ссылка скопирована. Для передачи исходников используйте экспорт проекта.',
                          ),
                          'export',
                        )
                      }
                    >
                      <span className="hub-action-icon" aria-hidden="true">
                        <Link2 size={17} />
                      </span>
                      <span className="hub-action-text">
                        <strong>{t('Ссылка на вкладку')}</strong>
                        <small>{t('Копирует адрес открытой вкладки студии.')}</small>
                      </span>
                      <ChevronRight size={17} className="hub-action-arrow" aria-hidden="true" />
                    </button>
                  </div>
                  {reportOf('backup')}
                  {report?.section === 'backup' && report.failed && (
                    <button
                      type="button"
                      className="button subtle"
                      disabled={busy}
                      onClick={() =>
                        downloadText(
                          `${exportName}-sources.json`,
                          JSON.stringify(props.project, null, 2),
                        )
                      }
                    >
                      <Download size={16} aria-hidden="true" />
                      {t('Скачать исходники без стола лаборатории')}
                    </button>
                  )}
                  <div className="hub-group">
                    <p className="hub-group-title">
                      <FileCode2 size={17} aria-hidden="true" />
                      {t('Файлы синтеза')}
                    </p>
                    <div className="hub-actions">
                      <button
                        type="button"
                        className="hub-action"
                        aria-label={t('Нетлист RTL')}
                        disabled={busy || !props.buildFresh || !props.build?.rtl}
                        onClick={() =>
                          downloadText('rtl.json', JSON.stringify(props.build?.rtl, null, 2))
                        }
                      >
                        <span className="hub-action-icon" aria-hidden="true">
                          <Download size={17} />
                        </span>
                        <span className="hub-action-text">
                          <strong>{t('Нетлист RTL')}</strong>
                          <small>
                            {t('Схема из логических элементов и связей — результат синтеза.')}
                          </small>
                        </span>
                        <ChevronRight size={17} className="hub-action-arrow" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="hub-action"
                        aria-label={t('Нетлист Gowin')}
                        disabled={busy || !props.buildFresh || !props.build?.technology}
                        onClick={() =>
                          downloadText(
                            'technology.json',
                            JSON.stringify(props.build?.technology, null, 2),
                          )
                        }
                      >
                        <span className="hub-action-icon" aria-hidden="true">
                          <Download size={17} />
                        </span>
                        <span className="hub-action-text">
                          <strong>{t('Нетлист Gowin')}</strong>
                          <small>{t('Та же схема из элементов, которые есть в этой FPGA.')}</small>
                        </span>
                        <ChevronRight size={17} className="hub-action-arrow" aria-hidden="true" />
                      </button>
                    </div>
                    {(!props.buildFresh || !props.build?.rtl) && (
                      <small className="hub-note">
                        {t('Файлы появятся после успешного синтеза этого проекта.')}
                      </small>
                    )}
                  </div>
                  {reportOf('export')}
                </section>
              </section>
            )}
            {page === 'sync' && props.renderSync(setBusy)}
          </div>
        )}
      </div>
    </Dialog>
  );
}
