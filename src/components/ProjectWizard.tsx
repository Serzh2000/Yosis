import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CircuitBoard,
  FileCode2,
  Plus,
  Workflow,
  X,
} from 'lucide-react';
import type { Project } from '../../shared/types';
import { boards, isConstraintsFile } from '../../shared/boards';
import {
  createWizardProject,
  suggestWizardName,
  validateWizardFields,
  wizardStartingPoints,
} from '../lib/project-wizard';
import type { WizardErrors } from '../lib/project-wizard';
import { parseCstPins } from '../lib/physical';
import { isSvExample, svExampleId } from '../lib/examples';
import { useHdl } from '../hooks/useHdl';
import { readSaylinxConstraints, saylinxPins } from '../lib/saylinx';
import {
  compareCurriculumExamples,
  curriculumLevels,
  getExampleLesson,
} from '../lib/example-curriculum';
import { Dialog } from './Dialog';
import './project-wizard.css';
import { t } from '../lib/i18n';

export interface ProjectWizardProps {
  onCreate: (project: Project) => void | Promise<void>;
  onClose: () => void;
  existingNames: readonly string[];
  initialName?: string;
  disabled?: boolean;
  error?: string;
  embedded?: boolean;
  initialStart?: string;
  initialStep?: number;
  onBusyChange?: (busy: boolean) => void;
}

const steps = [t('Начало'), t('Проект и плата'), t('Проверка')];
const beginnerIds = ['blank', 'blank-sv', 'schematic', 'button', 'logic', 'counter', 'saylinx'];
const pinLabels: Record<string, string> = {
  '4': t('Генератор 27 МГц'),
  '87': t('Кнопка на выводе 87 · нажата = 1'),
  '88': t('Кнопка на выводе 88 · нажата = 1'),
  '70': t('UART_RX от USB-UART'),
};
function pinLabel(pin: string): string {
  return (
    pinLabels[pin] ||
    (Number(pin) >= 15 && Number(pin) <= 20
      ? t('LED{n} · светится при 0', { n: Number(pin) - 15 })
      : t('Вывод FPGA'))
  );
}

export function ProjectWizard({
  onCreate,
  onClose,
  existingNames,
  initialName,
  disabled = false,
  error,
  embedded = false,
  initialStart = 'button',
  initialStep = 0,
  onBusyChange,
}: ProjectWizardProps) {
  const [step, setStep] = useState(initialStep);
  const [start, setStart] = useState(initialStart);
  const [name, setName] = useState(() => suggestWizardName(existingNames, initialName));
  const [top, setTop] = useState('top');
  const [fieldErrors, setFieldErrors] = useState<WizardErrors>({});
  const [creationError, setCreationError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const busy = submitting || disabled;
  const settings = { start, name, top };
  const [hdl] = useHdl();
  const sv = hdl === 'systemverilog';
  // The quick starts and the list of examples follow the language of the studio: an example has a
  // twin in the other language under the id `sv-…`.
  const baseOf = (id: string) => (isSvExample(id) ? id.slice(3) : id);
  const inHdl = (id: string) => {
    const twin = sv ? svExampleId(baseOf(id)) : baseOf(id);
    return wizardStartingPoints.some((item) => item.id === twin) ? twin : id;
  };
  const isQuick = (id: string) => beginnerIds.includes(baseOf(id));
  const selected = wizardStartingPoints.find((item) => item.id === start)!;
  const board = selected.project.board;
  const isSaylinx = board === 'saylinx';
  // Either empty starter: the pins are chosen after the project exists.
  const blank = start === 'blank' || start === 'blank-sv';
  const preview = useMemo(() => {
    if (step !== 2) return { project: null, error: '' };
    try {
      return { project: createWizardProject({ start, name, top }, existingNames), error: '' };
    } catch (value) {
      return {
        project: null,
        error: value instanceof Error ? value.message : t('Проверьте настройки проекта.'),
      };
    }
  }, [step, start, name, top, existingNames]);
  const pins = preview.project
    ? isSaylinx
      ? readSaylinxConstraints(preview.project.files).pins
      : parseCstPins(preview.project.files)
    : [];
  const hasClock = pins.some((pin) => pin.signal === 'clk' && pin.pin === '4');

  useEffect(() => {
    if (step > 0) headingRef.current?.focus();
  }, [step]);
  useEffect(() => {
    onBusyChange?.(submitting);
  }, [submitting, onBusyChange]);

  async function next() {
    if (busy) return;
    setCreationError('');
    if (step === 0) {
      setStep(1);
      return;
    }
    const errors = validateWizardFields(settings, existingNames);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      const id = errors.name ? 'wizard-project-name' : 'wizard-top-name';
      dialogRef.current?.querySelector<HTMLInputElement>(`#${id}`)?.focus();
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }
    setSubmitting(true);
    try {
      await onCreate(createWizardProject(settings, existingNames));
    } catch (value) {
      setCreationError(
        value instanceof Error
          ? value.message
          : t('Не удалось создать проект. Попробуйте ещё раз.'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      embedded={embedded}
      className={embedded ? 'project-wizard project-wizard--embedded' : 'project-wizard'}
      backdropClassName="wizard-backdrop"
      labelledBy="wizard-title"
      busy={submitting}
      closeDisabled={submitting}
      initialFocus="[aria-pressed='true']"
      onClose={onClose}
    >
      <form
        className="wizard-form"
        ref={dialogRef}
        onSubmit={(event) => {
          event.preventDefault();
          void next();
        }}
      >
        {!embedded && (
          <header className="wizard-heading">
            <h2 id="wizard-title">{t('Новый проект')}</h2>
            <button
              type="button"
              className="icon-button"
              aria-label={t('Закрыть мастер проекта')}
              onClick={onClose}
              disabled={submitting}
            >
              <X size={18} />
            </button>
          </header>
        )}
        <ol className="wizard-steps" aria-label={t('Шаги создания проекта')}>
          {steps.slice(initialStep).map((title, displayIndex) => {
            const index = displayIndex + initialStep;
            return (
              <li
                key={title}
                className={step === index ? 'current' : step > index ? 'complete' : ''}
                aria-current={step === index ? 'step' : undefined}
              >
                <span aria-hidden="true">
                  {step > index ? <Check size={13} /> : displayIndex + 1}
                </span>
                {title}
              </li>
            );
          })}
        </ol>
        <section className="wizard-body" aria-labelledby="wizard-step-title">
          <h3 id="wizard-step-title" ref={headingRef} tabIndex={-1}>
            {
              [
                t('С чего начнём?'),
                t('Как назовём устройство?'),
                t('Всё готово для первого эксперимента'),
              ][step]
            }
          </h3>
          {step === 0 && (
            <>
              <p className="wizard-description">
                {t('Выберите небольшую схему с объяснениями или заготовку для своей идеи.')}
              </p>
              <div className="wizard-starts" role="group" aria-label={t('Начальная схема')}>
                {beginnerIds.map((id) => {
                  const item = wizardStartingPoints.find((value) => value.id === inHdl(id))!;
                  const Icon =
                    id === 'counter'
                      ? Activity
                      : id === 'blank' || id === 'blank-sv'
                        ? FileCode2
                        : id === 'schematic'
                          ? Workflow
                          : CircuitBoard;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={start === inHdl(id)}
                      disabled={busy}
                      className={start === inHdl(id) ? 'selected' : ''}
                      onClick={() => setStart(inHdl(id))}
                    >
                      <Icon size={21} aria-hidden="true" />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.description}</small>
                      </span>
                      <span className="wizard-selection" aria-hidden="true">
                        {start === inHdl(id) && <Check size={13} />}
                      </span>
                    </button>
                  );
                })}
              </div>
              <label className="wizard-field-label" htmlFor="wizard-example">
                <BookOpen size={14} />
                {t('Ещё примеры')}
              </label>
              <select
                id="wizard-example"
                value={isQuick(start) ? '' : start}
                disabled={busy}
                onChange={(event) => {
                  if (event.target.value) setStart(event.target.value);
                }}
              >
                <option value="">{t('Выберите пример по уровню сложности…')}</option>
                {curriculumLevels.map((level) => (
                  <optgroup key={level.id} label={`${level.id}. ${level.title}`}>
                    {wizardStartingPoints
                      .filter(
                        (item) =>
                          !isQuick(item.id) &&
                          isSvExample(item.id) === sv &&
                          getExampleLesson(item.id)?.level === level.id,
                      )
                      .sort(compareCurriculumExamples)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title} — {item.description}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </>
          )}
          {step === 1 && (
            <>
              <p className="wizard-description">{selected.title}</p>
              <div className="wizard-setup-grid">
                <section className="wizard-card" aria-labelledby="wizard-card-project">
                  <header className="wizard-card-heading">
                    <span className="wizard-card-icon" aria-hidden="true">
                      <FileCode2 size={18} />
                    </span>
                    <div>
                      <h4 id="wizard-card-project">{t('Проект')}</h4>
                    </div>
                  </header>
                  <div className="wizard-fields">
                    <div>
                      <label htmlFor="wizard-project-name">{t('Название проекта')}</label>
                      <input
                        id="wizard-project-name"
                        value={name}
                        maxLength={100}
                        disabled={busy}
                        aria-invalid={Boolean(fieldErrors.name)}
                        aria-describedby={
                          fieldErrors.name ? 'wizard-name-error' : 'wizard-name-hint'
                        }
                        onChange={(event) => {
                          setName(event.target.value);
                          setFieldErrors((current) => ({ ...current, name: undefined }));
                        }}
                      />
                      <small id="wizard-name-hint">
                        {t('Любое понятное название, например «Светофор».')}
                      </small>
                      {fieldErrors.name && (
                        <span id="wizard-name-error" className="wizard-field-error" role="alert">
                          {fieldErrors.name}
                        </span>
                      )}
                    </div>
                    <div>
                      <label htmlFor="wizard-top-name">{t('Верхний модуль Verilog')}</label>
                      <input
                        id="wizard-top-name"
                        value={top}
                        maxLength={128}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        disabled={busy}
                        aria-invalid={Boolean(fieldErrors.top)}
                        aria-describedby={fieldErrors.top ? 'wizard-top-error' : 'wizard-top-hint'}
                        onChange={(event) => {
                          setTop(event.target.value);
                          setFieldErrors((current) => ({ ...current, top: undefined }));
                        }}
                      />
                      <small id="wizard-top-hint">
                        {t('Имя модуля устройства. Оно используется при сборке схемы.')}
                      </small>
                      {fieldErrors.top && (
                        <span id="wizard-top-error" className="wizard-field-error" role="alert">
                          {fieldErrors.top}
                        </span>
                      )}
                    </div>
                  </div>
                </section>
                <section className="wizard-card" aria-labelledby="wizard-card-board">
                  <header className="wizard-card-heading">
                    <span className="wizard-card-icon" aria-hidden="true">
                      <CircuitBoard size={18} />
                    </span>
                    <div>
                      <h4 id="wizard-card-board">{t('Плата')}</h4>
                      <p>
                        {blank
                          ? t('Назначения выводов выбираются после создания проекта')
                          : t('Для неё готовы выводы и параметры сборки')}
                      </p>
                    </div>
                  </header>
                  <label className="wizard-field-label" htmlFor="wizard-board">
                    {t('Модель платы')}
                  </label>
                  <select
                    id="wizard-board"
                    value={board}
                    disabled={busy}
                    onChange={(event) => {
                      setStart(event.target.value === 'saylinx' ? 'saylinx' : 'blank');
                      setFieldErrors({});
                    }}
                  >
                    <option value="tangnano20k">Sipeed Tang Nano 20K</option>
                    {(blank || isSaylinx) && <option value="saylinx">{boards.saylinx.name}</option>}
                  </select>
                  <div className="wizard-board-info">
                    <div className="wizard-board-device">
                      <span>{t('ПЛИС')}</span>
                      <strong>{boards[board].device}</strong>
                    </div>
                    <ul className="wizard-spec-chips" aria-label={t('Параметры платы')}>
                      <li>{isSaylinx ? t('50 МГц') : t('27 МГц')}</li>
                      <li>{isSaylinx ? t('4 светодиода') : t('6 светодиодов')}</li>
                      <li>{isSaylinx ? t('4 кнопки') : t('2 кнопки')}</li>
                      <li>{t('уровни 3,3 В')}</li>
                    </ul>
                    {isSaylinx && <small>{t('PIAX301-V2 · сборка в Quartus Prime Lite')}</small>}
                  </div>
                </section>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              {preview.project ? (
                <>
                  <dl className="wizard-review-title">
                    <div>
                      <dt>{t('Проект')}</dt>
                      <dd>{preview.project.name}</dd>
                    </div>
                    <div>
                      <dt>{t('Верхний модуль')}</dt>
                      <dd>
                        <code>{preview.project.top}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>{t('Модель платы')}</dt>
                      <dd>{boards[board].name}</dd>
                    </div>
                  </dl>
                  <div className="wizard-review-grid">
                    <div className="wizard-review-files">
                      <div className="wizard-card">
                        <h4>{t('Файлы проекта')}</h4>
                        <ul className="wizard-file-list">
                          {preview.project.files.map((file) => (
                            <li key={file.name}>
                              <FileCode2 size={15} />
                              <code>{file.name}</code>
                              <small>
                                {isConstraintsFile(file.name, board)
                                  ? blank
                                    ? t('Файл для будущих назначений')
                                    : t('Выводы и электрические уровни')
                                  : t('Схема с комментариями')}
                              </small>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {!blank && start !== 'schematic' && (
                        <div className="wizard-clock-note">
                          <Activity size={19} />
                          <strong>
                            {isSaylinx
                              ? t('Такт 50 МГц → clk')
                              : hasClock
                                ? t('Такт 27 МГц → clk')
                                : t('Схема без тактового сигнала')}
                          </strong>
                          <p>
                            {isSaylinx
                              ? t('Генератор платы подключён к E1. В board.sdc задан период 20 нс.')
                              : hasClock
                                ? t(
                                    'Генератор платы подключён к выводу 4. В .cst задан глобальный буфер BUFG.',
                                  )
                                : t(
                                    'Выход меняется вслед за входами. Такт для этого примера не нужен.',
                                  )}
                          </p>
                          <small>{isSaylinx ? '3.3-V LVTTL' : t('Уровни LVCMOS33 · 3,3 В')}</small>
                        </div>
                      )}
                    </div>
                    <section className="wizard-card wizard-ports-card">
                      <h4>{t('Порты → физические выводы')}</h4>
                      {pins.length > 0 ? (
                        <>
                          <p className="wizard-pin-help">
                            {isSaylinx
                              ? t('Мастер сохранит назначения выводов корпуса FPGA в board.qsf.')
                              : t(
                                  'Номера ниже относятся к корпусу FPGA. Мастер уже включит эти назначения в .cst.',
                                )}
                          </p>
                          <div className="wizard-pin-table-wrap">
                            <table className="wizard-pin-table">
                              <thead>
                                <tr>
                                  <th scope="col">{t('Порт схемы')}</th>
                                  <th scope="col">{t('Вывод')}</th>
                                  <th scope="col">{t('На плате')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pins.map((pin) => (
                                  <tr key={pin.signal}>
                                    <td>
                                      <code>{pin.signal}</code>
                                    </td>
                                    <td>{pin.pin}</td>
                                    <td>
                                      {isSaylinx
                                        ? saylinxPins.find((item) => item.pin === pin.pin)?.label
                                        : pinLabel(pin.pin)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </>
                      ) : (
                        <div className="wizard-pin-empty">
                          <span className="wizard-pin-empty-icon" aria-hidden="true">
                            <CircuitBoard size={20} />
                          </span>
                          <p className="wizard-pin-help">
                            {t(
                              'Физические выводы пока не назначены. Их можно выбрать во вкладке «Выводы».',
                            )}
                          </p>
                        </div>
                      )}
                    </section>
                  </div>
                  <p className="wizard-final-note">
                    {isSaylinx
                      ? t(
                          'В «Подключении» можно скачать проект Quartus и загрузить его через USB-Blaster.',
                        )
                      : start === 'schematic'
                        ? t(
                            'После создания откроется конструктор. Затем можно синтезировать схему, запустить диаграммы или виртуальную плату.',
                          )
                        : t(
                            'После создания откроется код. Затем можно синтезировать схему, запустить диаграммы или виртуальную плату.',
                          )}
                  </p>
                </>
              ) : (
                <div className="wizard-alert" role="alert">
                  {preview.error}
                </div>
              )}
            </>
          )}
        </section>
        {(creationError || error) && (
          <div className="wizard-alert" role="alert">
            {creationError || error}
          </div>
        )}
        <footer className="wizard-footer">
          <button
            type="button"
            className="button subtle"
            disabled={submitting}
            onClick={() => {
              if (step > initialStep) {
                setStep((value) => value - 1);
                setCreationError('');
              } else onClose();
            }}
          >
            {step > initialStep ? (
              <>
                <ArrowLeft size={14} />
                {t('Назад')}
              </>
            ) : (
              t('Отмена')
            )}
          </button>
          <button
            type="submit"
            className="button primary"
            disabled={busy || (step === 2 && !preview.project)}
          >
            {submitting ? (
              t('Создаём…')
            ) : step === 2 ? (
              <>
                <Plus size={15} />
                {t('Создать проект')}
              </>
            ) : (
              <>
                {t('Далее')}
                <ArrowRight size={14} />
              </>
            )}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
