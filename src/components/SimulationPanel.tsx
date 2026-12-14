import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ChevronRight,
  Clock3,
  Equal,
  ListChecks,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Square,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import type { Project, SimulationConfig, SimulationResult, YosysNetlist } from '../../shared/types';
import { downloadText, getProjectSnapshot, validateProject } from '../lib/projects';
import { parseVcd, type VcdTrace, type VcdSignal } from '../lib/vcd';
import { runSimulation } from '../lib/simulation-client';
import { boardPorts, truthTableScenario } from '../lib/virtual-board';
import {
  constantSequence,
  initialSimulationSetup,
  reconcileSimulationSetup,
  simulationRoles,
  type ManualSequence,
} from '../lib/simulation-setup';
import { WaveformViewer } from './WaveformViewer';
import { SimulationChecks } from './SimulationChecks';
import { simulationScenarioSnapshot } from '../../shared/simulation-scenario';
import { bitsLabel, countLabel, language, t } from '../lib/i18n';
import './simulation.css';

type SettingsTab = 'overview' | 'run' | 'inputs' | 'sequence' | 'checks';

export function SimulationPanel({
  project,
  projectSession = 0,
  rtl,
  rtlStale = false,
  onSynthesize,
  synthesisBusy,
  available,
  guidedPreview,
  onRevealSignal,
  canRevealSignal,
}: {
  project: Project;
  projectSession?: number;
  rtl?: YosysNetlist;
  rtlStale?: boolean;
  onSynthesize: () => void;
  synthesisBusy: boolean;
  available: boolean;
  guidedPreview?: { id: string; vcd: string; snapshot: string; name: string } | null;
  onRevealSignal?: (signal: VcdSignal) => void;
  canRevealSignal?: (signal: VcdSignal) => boolean;
}) {
  const currentRtl = rtlStale ? undefined : rtl;
  const rtlPorts = currentRtl?.modules[project.top]?.ports;
  const hasInterface = rtlPorts !== undefined;
  const inputPorts = useMemo(
    () => boardPorts({ top: project.top }, currentRtl).filter((port) => port.direction === 'input'),
    [currentRtl, project.top],
  );
  const portSignature = hasInterface
    ? JSON.stringify(inputPorts.map(({ name, width }) => [name, width]))
    : null;
  const [configured, setConfigured] = useState(() => ({
    session: projectSession,
    signature: portSignature,
    ports: inputPorts,
    setup: initialSimulationSetup(project, inputPorts),
  }));
  if (
    configured.session !== projectSession ||
    (hasInterface && configured.signature !== portSignature)
  ) {
    setConfigured({
      session: projectSession,
      signature: portSignature,
      ports: inputPorts,
      setup:
        configured.session !== projectSession || configured.signature === null
          ? initialSimulationSetup(project, inputPorts)
          : reconcileSimulationSetup(configured.setup, configured.ports, inputPorts),
    });
  }
  const { setup } = configured;
  const [periodNs, setPeriodNs] = useState(10);
  const [expectations, setExpectations] = useState<NonNullable<SimulationConfig['expectations']>>(
    [],
  );
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [trace, setTrace] = useState<VcdTrace | null>(null);
  const [vcd, setVcd] = useState('');
  const [traceName, setTraceName] = useState('');
  const [snapshot, setSnapshot] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('overview');
  const settingsId = useId();
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const focusSettings = useRef(false);
  const [showLogs, setShowLogs] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const runController = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const busy = submitting;
  const sourceSnapshot = getProjectSnapshot(project);
  const stale = !!snapshot && snapshot !== sourceSnapshot;

  useEffect(() => {
    if (!showSettings || !focusSettings.current) return;
    focusSettings.current = false;
    document.getElementById(`${settingsId}-${hasInterface ? settingsTab : 'rebuild'}`)?.focus();
  }, [hasInterface, settingsId, settingsTab, showSettings]);

  useEffect(
    () => () => {
      generation.current++;
      runController.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!guidedPreview || guidedPreview.snapshot !== sourceSnapshot) return;
    generation.current++;
    runController.current?.abort();
    inFlight.current = false;
    setSubmitting(false);
    setResult(null);
    setTrace(parseVcd(guidedPreview.vcd));
    setVcd(guidedPreview.vcd);
    setTraceName(guidedPreview.name);
    setSnapshot(guidedPreview.snapshot);
    setError('');
    setShowSettings(false);
  }, [guidedPreview, sourceSnapshot]);

  useEffect(() => {
    generation.current++;
    runController.current?.abort();
    inFlight.current = false;
    setSubmitting(false);
    setResult(null);
    setTrace(null);
    setVcd('');
    setTraceName('');
    setSnapshot('');
    setError('');
    setExpectations([]);
    setPeriodNs(10);
    setShowSettings(false);
    setSettingsTab('overview');
    setShowLogs(false);
  }, [projectSession]);

  const { clock, reset, resetActiveLow } = simulationRoles(inputPorts, setup);
  const { resetCycles } = setup;
  const singlePorts = inputPorts.filter((port) => port.width === 1);
  const controlledPorts = inputPorts.filter(({ name }) => name !== clock && name !== reset);
  const sweep = truthTableScenario(controlledPorts, 8, reset ? resetCycles : 0);
  const sweepActive = setup.sequence.mode === 'sweep';
  const sweepUnavailable =
    controlledPorts.length > 0 && controlledPorts.reduce((sum, port) => sum + port.width, 0) <= 8
      ? t(
          'Укажите целое число циклов сброса, чтобы сброс и перебор заняли не больше 10 000 циклов.',
        )
      : t('Перебор доступен для 1–8 битов входных данных.');
  const sweepBlocked = hasInterface && sweepActive && !sweep;
  const canRun = hasInterface && available && !sweepBlocked;
  const sequence: ManualSequence =
    setup.sequence.mode === 'manual'
      ? setup.sequence
      : sweep
        ? { ...sweep, mode: 'manual', timeMode: 'cycles' }
        : constantSequence(inputPorts);
  const { cycles, inputs, stimuli, timeMode } = sequence;

  function updateSetup(changes: Partial<typeof setup>) {
    setConfigured((current) => ({ ...current, setup: { ...current.setup, ...changes } }));
  }

  function editSequence(changes: Partial<ManualSequence>) {
    // Manual edits start from the sequence visible at the time of the edit.
    updateSetup({ sequence: { ...sequence, ...changes } });
  }

  function openSettings(tab: SettingsTab = 'overview') {
    focusSettings.current = !showSettings || settingsTab !== tab;
    setSettingsTab(tab);
    setShowSettings(true);
  }

  function closeSettings() {
    setShowSettings(false);
    settingsTrigger.current?.focus();
  }

  function enumerateInputs() {
    if (!hasInterface || !sweep || busy) return;
    updateSetup({ sequence: { mode: 'sweep' } });
    setError('');
  }

  async function start() {
    if (busy || inFlight.current || !canRun) return;
    const run = ++generation.current;
    runController.current?.abort();
    const controller = new AbortController();
    runController.current = controller;
    setError('');
    try {
      const validated = validateProject(project);
      const config = scenarioConfig();
      inFlight.current = true;
      setSubmitting(true);
      let accepted = false;
      const next = await runSimulation(validated, config, controller.signal, (progress) => {
        if (run !== generation.current || controller.signal.aborted) return;
        if (!accepted) {
          accepted = true;
          setSnapshot(sourceSnapshot);
          setTrace(null);
          setVcd('');
          setTraceName(`${validated.top} · RTL`);
        }
        setResult(progress);
      });
      if (run !== generation.current) return;
      setTrace(parseVcd(next.vcd!));
      setVcd(next.vcd!);
      setTraceName(`${next.top} · RTL`);
      const failed = next.checks?.some((check) => !check.passed) ?? false;
      setShowSettings(failed);
      if (failed) setSettingsTab('checks');
    } catch (cause) {
      if (run === generation.current && !controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : t('Не удалось запустить симуляцию.'));
    } finally {
      if (run === generation.current) {
        inFlight.current = false;
        setSubmitting(false);
      }
    }
  }

  function cancel() {
    runController.current?.abort();
    generation.current++;
    inFlight.current = false;
    setSubmitting(false);
    setResult((current) =>
      current ? { ...current, status: 'cancelled', stage: t('Симуляция отменена') } : current,
    );
    setError(t('Симуляция отменена.'));
  }

  async function importVcd(file?: File) {
    if (!file || busy || inFlight.current) return;
    const run = ++generation.current;
    runController.current?.abort();
    if (importRef.current) importRef.current.value = '';
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error(t('Размер VCD превышает 16 МБ.'));
      const text = await file.text();
      if (run !== generation.current) return;
      const parsed = parseVcd(text);
      setResult(null);
      setSnapshot('');
      setTrace(parsed);
      setVcd(text);
      setTraceName(file.name);
      setError('');
      setShowSettings(false);
    } catch (cause) {
      if (run === generation.current)
        setError(cause instanceof Error ? cause.message : t('Не удалось открыть VCD.'));
    }
  }

  function eventInputs(values: Record<string, string>) {
    const names = new Set(controlledPorts.map(({ name }) => name));
    return Object.fromEntries(
      Object.entries(values)
        .filter(([name, value]) => names.has(name) && value.trim())
        .map(([name, value]) => [name, value.trim()]),
    );
  }
  function scenarioConfig(): SimulationConfig {
    return {
      clock: clock || null,
      reset: reset || null,
      resetActiveLow,
      resetCycles: reset ? resetCycles : 0,
      cycles,
      periodNs,
      inputs: Object.fromEntries(
        controlledPorts.map(({ name }) => [name, inputs[name]?.trim() || '0']),
      ),
      ...(timeMode === 'cycles'
        ? {
            stimuli: stimuli.map((entry) => ({
              cycle: entry.cycle,
              inputs: eventInputs(entry.inputs),
            })),
          }
        : {
            timedStimuli: stimuli.map((entry) => ({
              timeNs: entry.cycle,
              inputs: eventInputs(entry.inputs),
            })),
          }),
      expectations: expectations.map((entry) => ({ ...entry, value: entry.value.trim() })),
    };
  }
  const scenarioStale =
    !!result &&
    hasInterface &&
    (sweepBlocked ||
      simulationScenarioSnapshot(result.config) !== simulationScenarioSnapshot(scenarioConfig()));
  const checksCurrent = hasInterface && !stale && !scenarioStale ? result?.checks : undefined;
  const combinationsLabel = countLabel(stimuli.length + 1, [
    'комбинация',
    'комбинации',
    'комбинаций',
  ]);
  const periodsLabel = countLabel(cycles, ['период', 'периода', 'периодов']);
  const scenarioLabel = sweepBlocked
    ? t('Перебор недоступен')
    : !inputPorts.length
      ? t('Модуль без входов')
      : sweepActive
        ? t('Перебор · {count}', { count: combinationsLabel })
        : !stimuli.length
          ? t('Постоянные входы')
          : t('Свои шаги · {count}', { count: stimuli.length });
  const settingsTabs = [
    ['overview', t('Обзор')],
    ['run', t('Запуск')],
    ['inputs', t('Входы')],
    ['sequence', t('События {count}', { count: stimuli.length })],
    ['checks', t('Проверки {count}', { count: expectations.length })],
  ] as const;
  const duration = sweepBlocked
    ? '—'
    : t('{time} нс', { time: (cycles * periodNs).toLocaleString(language()) });
  const runSummary = (
    <dl className="simulation-run-summary" aria-label={t('План запуска')}>
      <div>
        <dt>{t('Входы')}</dt>
        <dd>{scenarioLabel}</dd>
      </div>
      <div>
        <dt>{t('Длительность')}</dt>
        <dd
          title={
            sweepBlocked
              ? undefined
              : t('{periods} по {period} нс', { periods: periodsLabel, period: periodNs })
          }
        >
          {duration}
        </dd>
      </div>
      <div>
        <dt>{t('Такт')}</dt>
        <dd>{clock || t('Без такта')}</dd>
      </div>
    </dl>
  );
  const nextSetting: { tab: SettingsTab; label: string } | null =
    settingsTab === 'run'
      ? { tab: 'inputs', label: t('Задать входы') }
      : settingsTab === 'inputs' && controlledPorts.length
        ? { tab: 'sequence', label: t('Посмотреть шаги') }
        : settingsTab === 'sequence'
          ? { tab: 'checks', label: t('Задать проверки') }
          : null;
  const sourceLabel = traceName || `${project.top} · RTL`;
  const synthesizeLabel = rtlStale ? t('Пересинтезировать RTL') : t('Сначала синтезировать проект');
  const synthesizeNote = rtlStale
    ? t('Исходники изменены. Пересинтезируйте RTL для обновления входов сценария.')
    : t('Синтезируйте проект, чтобы получить его входы. Можно также открыть готовый VCD.');
  const toolbarStatus = busy
    ? { state: 'busy', text: t('Симуляция выполняется…') }
    : synthesisBusy && !hasInterface
      ? { state: 'busy', text: t('Синтез RTL') }
      : rtlStale
        ? { state: 'idle', text: synthesizeLabel }
        : sweepBlocked
          ? { state: 'idle', text: t('Перебор недоступен') }
          : result?.status === 'error'
            ? { state: 'error', text: t('Ошибка симуляции') }
            : result?.status === 'cancelled'
              ? { state: 'idle', text: t('Симуляция отменена') }
              : trace
                ? {
                    state: 'ready',
                    text: countLabel(trace.signals.length, ['сигнал', 'сигнала', 'сигналов']),
                  }
                : synthesisBusy
                  ? { state: 'busy', text: t('Синтез RTL') }
                  : !available
                    ? { state: 'idle', text: t('Для запуска нужен Icarus Verilog на сервере') }
                    : !hasInterface
                      ? { state: 'idle', text: synthesizeLabel }
                      : { state: 'ready', text: t('Готов к запуску') };
  return (
    <div className="simulation-panel">
      <div className="simulation-toolbar">
        <div className="simulation-title">
          <strong title={sourceLabel}>{sourceLabel}</strong>
          <span
            className="simulation-toolbar-status"
            data-state={toolbarStatus.state}
            role="status"
          >
            <span title={toolbarStatus.text}>{toolbarStatus.text}</span>
          </span>
        </div>
        <div className="simulation-actions">
          <button
            ref={settingsTrigger}
            type="button"
            className={`button subtle simulation-scenario-button${showSettings ? ' is-active' : ''}`}
            onClick={() => (showSettings ? closeSettings() : openSettings())}
            aria-label={t('Параметры симуляции')}
            aria-expanded={showSettings}
            aria-controls={settingsId}
            title={t('Настроить запуск, начальные входы и последовательность')}
          >
            <SlidersHorizontal size={15} />
            <span className="simulation-toolbar-scenario">
              <span>{t('Сценарий')}</span>
              {hasInterface && <small>{scenarioLabel}</small>}
            </span>
          </button>
          <div className="simulation-vcd-actions" role="group" aria-label="VCD">
            <button
              type="button"
              className="button subtle simulation-vcd-button"
              disabled={busy}
              aria-label={t('Открыть VCD')}
              title={t('Открыть VCD')}
              onClick={() => importRef.current?.click()}
            >
              <Upload size={15} />
              <span>{t('Открыть VCD')}</span>
            </button>
            <button
              type="button"
              className="button subtle simulation-vcd-download"
              disabled={!vcd}
              aria-label={t('Скачать VCD')}
              title={t('Скачать VCD')}
              onClick={() => downloadText('wave.vcd', vcd, 'text/plain')}
            >
              <ArrowDownToLine size={15} />
            </button>
          </div>
          <input
            ref={importRef}
            type="file"
            accept=".vcd,text/plain"
            hidden
            onChange={(event) => void importVcd(event.target.files?.[0])}
          />
          {busy ? (
            <button type="button" className="button stop simulation-stop-button" onClick={cancel}>
              <Square size={14} />
              <span>{t('Остановить симуляцию')}</span>
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={!canRun}
              title={
                !hasInterface
                  ? synthesizeLabel
                  : sweepBlocked
                    ? sweepUnavailable
                    : available
                      ? t('Запустить функциональную симуляцию')
                      : t('Для запуска нужен Icarus Verilog на сервере')
              }
              onClick={() => void start()}
            >
              <Play size={14} fill="currentColor" />
              {t('Симулировать')}
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="simulation-error" role="alert">
          {error}
        </div>
      )}
      {result?.status === 'error' && (
        <div className="simulation-error" role="alert">
          {result.error || t('Подробности ошибки доступны в журнале симуляции.')}
        </div>
      )}
      {stale && trace && (
        <div className="simulation-stale">
          {t('Исходники изменены. Диаграмма относится к предыдущему запуску.')}
        </div>
      )}
      {rtlStale && trace && !showSettings && (
        <div className="simulation-stale">
          {synthesizeNote}{' '}
          <button
            type="button"
            className="button subtle"
            disabled={synthesisBusy || busy}
            onClick={onSynthesize}
          >
            {synthesizeLabel}
          </button>
        </div>
      )}
      {sweepBlocked && (
        <div className="simulation-error" role="status">
          {sweepUnavailable}
        </div>
      )}
      {!!result?.checks?.length && (
        <button className="simulation-check-summary" onClick={() => openSettings('checks')}>
          {t('Проверки запуска: {passed}/{total} совпало', {
            passed: result.checks.filter((check) => check.passed).length,
            total: result.checks.length,
          })}
          {stale ? t(' · предыдущие исходники') : ''}
          {scenarioStale ? t(' · предыдущий сценарий') : ''}
        </button>
      )}
      <div className="simulation-workspace">
        <div className="simulation-view">
          {trace ? (
            <WaveformViewer
              trace={trace}
              onRevealSignal={onRevealSignal}
              canRevealSignal={(signal) => !!snapshot && !stale && !!canRevealSignal?.(signal)}
            />
          ) : (
            <div className="simulation-empty">
              {busy ? (
                <>
                  <LoaderCircle size={20} className="spin" />
                  <strong>{t('Моделируем RTL…')}</strong>
                  <span>{result?.stage || t('Подготовка проекта')}</span>
                </>
              ) : (
                <>
                  <div className="simulation-empty-icon" aria-hidden="true">
                    <Activity size={26} />
                  </div>
                  <strong>{t('Посмотрите, как меняются сигналы')}</strong>
                  <span>
                    {!available
                      ? t('Для запуска нужен Icarus Verilog. Готовый VCD можно открыть сразу.')
                      : !hasInterface
                        ? synthesizeNote
                        : inputPorts.length
                          ? t(
                              'Запустите текущий сценарий или выберите, как менять входы со временем.',
                            )
                          : t('В модуле нет входов. Симуляция покажет, как ведут себя его выходы.')}
                  </span>
                  {hasInterface && available && !showSettings && runSummary}
                  {!showSettings && (
                    <div className="simulation-empty-actions">
                      {!hasInterface ? (
                        <button
                          type="button"
                          className="button primary"
                          disabled={synthesisBusy}
                          onClick={onSynthesize}
                        >
                          <Play size={13} fill="currentColor" />
                          {synthesizeLabel}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="button subtle"
                            onClick={() => openSettings()}
                          >
                            {t('Настроить сценарий')}
                          </button>
                          {available && (
                            <button
                              type="button"
                              className="button primary"
                              disabled={!canRun}
                              onClick={() => void start()}
                            >
                              <Play size={13} fill="currentColor" />
                              {t('Запустить симуляцию')}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {showSettings && (
          <aside
            className="simulation-configuration"
            id={settingsId}
            aria-label={t('Сценарий симуляции')}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closeSettings();
              }
            }}
          >
            <div className="simulation-configuration-heading">
              <div>
                <h2>{t('Сценарий')}</h2>
                {hasInterface && !sweepBlocked && (
                  <p>{t('{periods} · {period} нс', { periods: periodsLabel, period: periodNs })}</p>
                )}
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={t('Закрыть параметры симуляции')}
                onClick={closeSettings}
              >
                <X size={15} />
              </button>
            </div>
            {hasInterface && (
              <div
                className="simulation-settings-tabs"
                role="tablist"
                aria-label={t('Разделы настроек симуляции')}
              >
                {settingsTabs.map(([id, label], index) => (
                  <button
                    type="button"
                    key={id}
                    id={`${settingsId}-${id}`}
                    role="tab"
                    aria-selected={settingsTab === id}
                    aria-controls={`${settingsId}-content`}
                    tabIndex={settingsTab === id ? 0 : -1}
                    onClick={() => setSettingsTab(id)}
                    onKeyDown={(event) => {
                      const next =
                        event.key === 'ArrowRight'
                          ? (index + 1) % settingsTabs.length
                          : event.key === 'ArrowLeft'
                            ? (index + settingsTabs.length - 1) % settingsTabs.length
                            : event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? settingsTabs.length - 1
                                : null;
                      if (next !== null) {
                        event.preventDefault();
                        setSettingsTab(settingsTabs[next][0]);
                        const tabButtons =
                          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                            '[role="tab"]',
                          );
                        tabButtons?.[next]?.focus();
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div
              className="simulation-settings-content"
              id={`${settingsId}-content`}
              role={hasInterface ? 'tabpanel' : undefined}
              aria-labelledby={hasInterface ? `${settingsId}-${settingsTab}` : undefined}
            >
              {!hasInterface && (
                <div className="simulation-overview">
                  <p className="simulation-settings-note">
                    {rtlStale
                      ? synthesizeNote
                      : t('После синтеза здесь появятся входы, такт и сброс вашего модуля.')}
                  </p>
                  <button
                    id={`${settingsId}-rebuild`}
                    type="button"
                    className="button subtle"
                    onClick={onSynthesize}
                    disabled={synthesisBusy || busy}
                  >
                    {synthesizeLabel}
                  </button>
                </div>
              )}
              {hasInterface && settingsTab === 'overview' && (
                <div className="simulation-overview">
                  {runSummary}
                  <h3>{t('Что хотите проверить?')}</h3>
                  <div className="simulation-options">
                    <button
                      type="button"
                      disabled={busy || !sweep}
                      onClick={() => {
                        enumerateInputs();
                        openSettings('inputs');
                      }}
                    >
                      <Table2 size={17} aria-hidden="true" />
                      <span>
                        <strong>{t('Все комбинации входов')}</strong>
                        <small>
                          {sweep
                            ? t('{count}, по одной за период.', {
                                count: countLabel(sweep.stimuli.length + 1, [
                                  'комбинация',
                                  'комбинации',
                                  'комбинаций',
                                ]),
                              })
                            : sweepUnavailable}
                          {sweep && stimuli.length > 0 && !sweepActive
                            ? ` ${t('Текущие шаги будут заменены.')}`
                            : ''}
                        </small>
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || !singlePorts.length}
                      onClick={() => openSettings('run')}
                    >
                      <Clock3 size={17} aria-hidden="true" />
                      <span>
                        <strong>{t('Работа по тактам')}</strong>
                        <small>
                          {singlePorts.length
                            ? t('Укажите тактовый вход, период и параметры сброса.')
                            : t('Для такта нужен однобитный вход.')}
                        </small>
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || !controlledPorts.length}
                      onClick={() => openSettings('sequence')}
                    >
                      <ListChecks size={17} aria-hidden="true" />
                      <span>
                        <strong>{t('Свои изменения входов')}</strong>
                        <small>
                          {controlledPorts.length
                            ? t('Задайте значения входов в нужные периоды или моменты времени.')
                            : t('Нет входов, которые можно менять вручную.')}
                        </small>
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
              {hasInterface && settingsTab === 'run' && (
                <div className="simulation-settings">
                  <label>
                    {t('Тактовый вход')}
                    <select
                      aria-label={t('Тактовый вход')}
                      value={clock}
                      disabled={busy}
                      onChange={(event) => {
                        const clockChoice = event.target.value;
                        updateSetup(
                          clockChoice && clockChoice === reset
                            ? { clockChoice, resetChoice: '', resetActiveLow: undefined }
                            : { clockChoice },
                        );
                      }}
                    >
                      <option value="">{t('Без тактового входа')}</option>
                      {singlePorts.map(({ name }) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('Сброс')}
                    <select
                      aria-label={t('Сигнал сброса')}
                      value={reset}
                      disabled={busy}
                      onChange={(event) =>
                        updateSetup({ resetChoice: event.target.value, resetActiveLow: undefined })
                      }
                    >
                      <option value="">{t('Без сброса')}</option>
                      {singlePorts
                        .filter(({ name }) => name !== clock)
                        .map(({ name }) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    {t('Период, нс')}
                    <input
                      aria-label={t('Период тактового сигнала, нс')}
                      type="number"
                      min="1"
                      max="1000000"
                      value={periodNs}
                      disabled={busy}
                      onChange={(event) => setPeriodNs(Number(event.target.value))}
                    />
                  </label>
                  <label>
                    {t('Циклов')}
                    <input
                      aria-label={t('Число циклов')}
                      type="number"
                      min="1"
                      max="10000"
                      value={sweepBlocked ? '' : cycles}
                      disabled={busy}
                      onChange={(event) => editSequence({ cycles: Number(event.target.value) })}
                    />
                  </label>
                  {reset && (
                    <>
                      <label>
                        {t('Циклов сброса')}
                        <input
                          aria-label={t('Циклов сброса')}
                          type="number"
                          min="0"
                          max="10000"
                          value={resetCycles}
                          disabled={busy}
                          onChange={(event) =>
                            updateSetup({ resetCycles: Number(event.target.value) })
                          }
                        />
                      </label>
                      <label className="simulation-checkbox">
                        <input
                          type="checkbox"
                          checked={resetActiveLow}
                          disabled={busy}
                          onChange={(event) =>
                            updateSetup({ resetActiveLow: event.target.checked })
                          }
                        />
                        {t('Активный 0')}
                      </label>
                    </>
                  )}
                  <p className="simulation-settings-note">
                    {clock
                      ? t(
                          'Период задаёт полный цикл тактового сигнала. Входы меняются в начале периода.',
                        )
                      : t('Без тактового входа период задаёт интервал между изменениями входов.')}
                  </p>
                </div>
              )}
              {hasInterface && settingsTab === 'inputs' && (
                <div className="simulation-inputs">
                  <h3>{t('Режим входов')}</h3>
                  <div
                    className="simulation-input-modes"
                    role="group"
                    aria-label={t('Режим входных воздействий')}
                  >
                    <button
                      type="button"
                      aria-pressed={sweepActive}
                      disabled={busy || !sweep}
                      title={
                        sweep
                          ? t(
                              'Все комбинации, по одной за период. Заменяет текущую последовательность.',
                            )
                          : sweepUnavailable
                      }
                      onClick={enumerateInputs}
                    >
                      <Table2 size={15} aria-hidden="true" />
                      <span>{t('Перебрать входы')}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={!sweepActive && !stimuli.length}
                      disabled={busy}
                      onClick={() => editSequence({ stimuli: [] })}
                    >
                      <Equal size={15} aria-hidden="true" />
                      <span>{t('Постоянные входы')}</span>
                    </button>
                  </div>
                  <p className="simulation-settings-note">
                    {!sweepBlocked &&
                      (sweepActive
                        ? t(
                            '{combinations}, по одной за период.{reset} Изменить шаги можно во вкладке «События».',
                            {
                              combinations: combinationsLabel,
                              reset: reset && resetCycles ? t(' После периодов сброса.') : '',
                            },
                          )
                        : !stimuli.length
                          ? t(
                              'Эти значения сохраняются весь запуск. Чтобы изменить их со временем, добавьте шаги во вкладке «События».',
                            )
                          : t('Эти значения действуют до первого изменения во вкладке «События».'))}
                  </p>
                  {controlledPorts.length > 0 && <h3>{t('Начальные значения')}</h3>}
                  <div className="simulation-input-values">
                    {controlledPorts.map(({ name, width }) => (
                      <label key={name}>
                        <span>
                          <strong>{name}</strong>
                          <small>{bitsLabel(width)}</small>
                        </span>
                        <input
                          aria-label={t('Значение входа {name}', { name })}
                          value={inputs[name] ?? '0'}
                          placeholder="0, 0xFF, 0b10"
                          disabled={busy}
                          onChange={(event) =>
                            editSequence({ inputs: { ...inputs, [name]: event.target.value } })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  {!controlledPorts.length && (
                    <p className="simulation-settings-note">
                      {t('Свободных входов нет. Такт и сброс задаются в «Запуске».')}
                    </p>
                  )}
                </div>
              )}
              {hasInterface && settingsTab === 'sequence' && (
                <>
                  <p className="simulation-settings-note">
                    {timeMode === 'cycles'
                      ? t('Первый период — 0. Изменение через 0,001 нс после начала периода.')
                      : t(
                          'Время от начала запуска, точность 0,001 нс. На совпавшем фронте регистр прочитает прежний вход.',
                        )}{' '}
                    {t(
                      'Пустое поле сохраняет прежний уровень; начальные уровни заданы во «Входах».',
                    )}
                  </p>
                  <label className="simulation-time-mode">
                    {t('Шкала событий')}
                    <select
                      aria-label={t('Шкала событий')}
                      value={timeMode}
                      disabled={busy}
                      onChange={(e) => {
                        const mode = e.target.value as 'cycles' | 'ns';
                        editSequence({
                          timeMode: mode,
                          stimuli: stimuli.map((entry) => ({
                            ...entry,
                            cycle:
                              mode === 'ns'
                                ? entry.cycle * periodNs + 0.001
                                : Math.round((entry.cycle - 0.001) / periodNs),
                          })),
                        });
                      }}
                    >
                      <option
                        value="cycles"
                        disabled={
                          timeMode === 'ns' &&
                          stimuli.some(
                            (row) =>
                              Math.abs(
                                row.cycle -
                                  (Math.round((row.cycle - 0.001) / periodNs) * periodNs + 0.001),
                              ) > 1e-8,
                          )
                        }
                      >
                        {t('По периодам')}
                      </option>
                      <option value="ns">{t('В наносекундах')}</option>
                    </select>
                  </label>
                  <div className="simulation-stimuli-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>{timeMode === 'cycles' ? t('Период') : t('Время, нс')}</th>
                          {controlledPorts.map(({ name }) => (
                            <th key={name}>{name}</th>
                          ))}
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {stimuli.map((event, index) => (
                          <tr key={index}>
                            <td>
                              <input
                                aria-label={
                                  timeMode === 'cycles'
                                    ? t('Период шага {n}', { n: index + 1 })
                                    : t('Время события {n}, нс', { n: index + 1 })
                                }
                                type="number"
                                min="0"
                                step={timeMode === 'cycles' ? 1 : 0.001}
                                max={timeMode === 'cycles' ? cycles - 1 : cycles * periodNs - 0.001}
                                value={event.cycle}
                                disabled={busy}
                                onChange={(e) => {
                                  editSequence({
                                    stimuli: stimuli.map((row, i) =>
                                      i === index ? { ...row, cycle: Number(e.target.value) } : row,
                                    ),
                                  });
                                }}
                              />
                            </td>
                            {controlledPorts.map(({ name }) => (
                              <td key={name}>
                                <input
                                  aria-label={t('{name}, шаг {n}', { name, n: index + 1 })}
                                  value={event.inputs[name] ?? ''}
                                  placeholder={stimuli
                                    .slice(0, index)
                                    .reduce(
                                      (value, row) => row.inputs[name]?.trim() || value,
                                      inputs[name] ?? '0',
                                    )}
                                  disabled={busy}
                                  onChange={(e) => {
                                    editSequence({
                                      stimuli: stimuli.map((row, i) =>
                                        i === index
                                          ? {
                                              ...row,
                                              inputs: { ...row.inputs, [name]: e.target.value },
                                            }
                                          : row,
                                      ),
                                    });
                                  }}
                                />
                              </td>
                            ))}
                            <td>
                              <button
                                type="button"
                                className="icon-button"
                                disabled={busy}
                                aria-label={t('Удалить шаг {n}', { n: index + 1 })}
                                onClick={() =>
                                  editSequence({ stimuli: stimuli.filter((_, i) => i !== index) })
                                }
                              >
                                <X size={12} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!stimuli.length && (
                    <p className="simulation-settings-note">{t('Изменений пока нет.')}</p>
                  )}
                  <button
                    type="button"
                    className="button subtle"
                    disabled={busy || !controlledPorts.length || stimuli.length >= 2048}
                    onClick={() => {
                      const cycle = stimuli.length
                        ? stimuli[stimuli.length - 1].cycle + (timeMode === 'cycles' ? 1 : periodNs)
                        : 0;
                      editSequence({
                        cycles: Math.min(
                          10000,
                          Math.max(
                            cycles,
                            timeMode === 'cycles' ? cycle + 1 : Math.floor(cycle / periodNs) + 1,
                          ),
                        ),
                        stimuli: [...stimuli, { cycle, inputs: {} }],
                      });
                    }}
                  >
                    {t('Добавить шаг')}
                  </button>
                </>
              )}
              {rtlPorts && settingsTab === 'checks' && (
                <SimulationChecks
                  expectations={expectations}
                  checks={checksCurrent}
                  ports={rtlPorts}
                  durationNs={cycles * periodNs}
                  busy={busy}
                  onChange={setExpectations}
                />
              )}
            </div>
            {hasInterface && (
              <div className="simulation-configuration-actions">
                {nextSetting && (
                  <button
                    type="button"
                    className="button subtle"
                    disabled={busy}
                    onClick={() => openSettings(nextSetting.tab)}
                  >
                    {nextSetting.label}
                    <ChevronRight size={13} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || !canRun}
                  onClick={() => void start()}
                >
                  <Play size={13} fill="currentColor" />
                  {t('Запустить сценарий')}
                </button>
              </div>
            )}
          </aside>
        )}
      </div>
      <div className="simulation-footer">
        <span>
          {t(
            'Функциональная RTL симуляция · изменения входов по периодам · без задержек распространения',
          )}
        </span>
        {result && (
          <button type="button" onClick={() => setShowLogs(!showLogs)}>
            {showLogs ? t('Скрыть журнал симуляции') : t('Показать журнал симуляции')}
          </button>
        )}
      </div>
      {showLogs && result && <pre className="simulation-log">{result.logs}</pre>}
    </div>
  );
}
