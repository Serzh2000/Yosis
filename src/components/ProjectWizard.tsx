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
const beginnerIds = ['button', 'logic', 'counter', 'blank', 'saylinx'];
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
  const selected = wizardStartingPoints.find((item) => item.id === start)!;
  const board = selected.project.board;
  const isSaylinx = board === 'saylinx';
  const preview = useMemo(() => {
    try {
      return { project: createWizardProject({ start, name, top }, existingNames), error: '' };
    } catch (value) {
      return {
        project: null,
        error: value instanceof Error ? value.message : t('Проверьте настройки проекта.'),
      };
    }
  }, [start, name, top, existingNames]);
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
      className="project-wizard"
      backdropClassName="wizard-backdrop"
      labelledBy="wizard-title"
      descriptionId="wizard-intro"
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
        <header className="wizard-heading">
          <div className="wizard-heading-icon">
            <CircuitBoard size={23} />
          </div>
          <div>
            <h2 id="wizard-title">{t('Новый проект')}</h2>
            <p id="wizard-intro">{t('От идеи к схеме и выводам платы')}</p>
          </div>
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
        <ol className="wizard-steps" aria-label={t('Шаги создания проекта')}>
          {steps.slice(initialStep).map((title, displayIndex) => {
            const index = displayIndex + initialStep;
            return (
              <li
                key={title}
                className={step === index ? 'current' : step > index ? 'complete' : ''}
                aria-current={step === index ? 'step' : undefined}
              >
                <span>{step > index ? <Check size={13} /> : displayIndex + 1}</span>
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
                  const item = wizardStartingPoints.find((value) => value.id === id)!;
                  const Icon =
                    id === 'counter' ? Activity : id === 'blank' ? FileCode2 : CircuitBoard;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={start === id}
                      disabled={busy}
                      className={start === id ? 'selected' : ''}
                      onClick={() => setStart(id)}
                    >
                      <Icon size={23} />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.description}</small>
                        {id === 'button' && <em>{t('Для первого знакомства')}</em>}
                      </span>
                      <span className="wizard-selection">
                        {start === id && <Check size={13} />}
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
                value={beginnerIds.includes(start) ? '' : start}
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
                          !beginnerIds.includes(item.id) &&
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
              <div className="wizard-choice-note">
                <Check size={15} />
                <span>
                  {t('Выбрано:')} <strong>{selected.title}</strong>
                </span>
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <p className="wizard-description">
                {t(
                  'Название видно в списке проектов. Верхний модуль — точка входа вашей схемы; обычно его называют top.',
                )}
              </p>
              <div className="wizard-cards">
                <section className="wizard-card" aria-labelledby="wizard-card-project">
                  <header className="wizard-card-heading">
                    <span className="wizard-card-icon" aria-hidden="true">
                      <FileCode2 size={18} />
                    </span>
                    <div>
                      <h4 id="wizard-card-project">{t('Проект')}</h4>
                      <p>{t('Как он называется и с какого модуля начинается схема')}</p>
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
                        aria-describedby="wizard-name-hint wizard-name-error"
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
                        aria-describedby="wizard-top-hint wizard-top-error"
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
                      <p>{t('Для неё готовы выводы и параметры сборки')}</p>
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
                    {(start === 'blank' || isSaylinx) && (
                      <option value="saylinx">{boards.saylinx.name}</option>
                    )}
                  </select>
                  <div className="wizard-board-info">
                    <strong>{boards[board].device}</strong>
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
                  <div className="wizard-review-title wizard-card">
                    <div>
                      <span>{t('Проект')}</span>
                      <strong>{preview.project.name}</strong>
                    </div>
                    <div>
                      <span>{t('Верхний модуль')}</span>
                      <code>{preview.project.top}</code>
                    </div>
                    <div>
                      <span>{t('Старт')}</span>
                      <strong>{selected.title}</strong>
                    </div>
                  </div>
                  <div className="wizard-review-grid">
                    <div className="wizard-card">
                      <h4>{t('Файлы проекта')}</h4>
                      <ul className="wizard-file-list">
                        {preview.project.files.map((file) => (
                          <li key={file.name}>
                            <FileCode2 size={15} />
                            <code>{file.name}</code>
                            <small>
                              {isConstraintsFile(file.name, board)
                                ? t('Выводы и электрические уровни')
                                : t('Схема с комментариями')}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </div>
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
                  </div>
                  <section className="wizard-card wizard-ports-card">
                    <h4>{t('Порты → физические выводы')}</h4>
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
                  </section>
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
          <span>
            {t('Шаг {n} из {total}', {
              n: step - initialStep + 1,
              total: steps.length - initialStep,
            })}
          </span>
          <div>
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
          </div>
        </footer>
      </form>
    </Dialog>
  );
}
