import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { Project, SimulationConfig, SimulationResult, YosysNetlist } from '../../shared/types';
import { downloadText, getProjectSnapshot, validateProject } from '../lib/projects';
import { parseVcd, type VcdTrace, type VcdSignal } from '../lib/vcd';
import { runSimulation } from '../lib/simulation-client';
import { boardPorts, simulationDefaults, truthTableScenario } from '../lib/virtual-board';
import { builtinTruthTableScenario } from '../lib/builtin-scenarios';
import { WaveformViewer } from './WaveformViewer';
import { SimulationChecks } from './SimulationChecks';
import { simulationScenarioSnapshot } from '../../shared/simulation-scenario';
import { bitsLabel, countLabel, t } from '../lib/i18n';
import './simulation.css';

export function SimulationPanel({
  project,
  projectSession = 0,
  rtl,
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
  onSynthesize: () => void;
  synthesisBusy: boolean;
  available: boolean;
  guidedPreview?: { id: string; vcd: string; snapshot: string; name: string } | null;
  onRevealSignal?: (signal: VcdSignal) => void;
  canRevealSignal?: (signal: VcdSignal) => boolean;
}) {
  const inputPorts = useMemo(
    () =>
      Object.entries(rtl?.modules[project.top]?.ports ?? {}).filter(
        ([, port]) => port.direction === 'input',
      ),
    [rtl, project.top],
  );
  const portSignature = inputPorts.map(([name, port]) => `${name}:${port.bits.length}`).join('|');
  const [clock, setClock] = useState('');
  const [reset, setReset] = useState('');
  const [resetActiveLow, setResetActiveLow] = useState(false);
  const [cycles, setCycles] = useState(32);
  const [periodNs, setPeriodNs] = useState(10);
  const [resetCycles, setResetCycles] = useState(2);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [stimuli, setStimuli] = useState<Array<{ cycle: number; inputs: Record<string, string> }>>(
    [],
  );
  const [scenario, setScenario] = useState<'prepared' | 'truth-table' | 'constant' | 'manual'>(
    'constant',
  );
  const [timeMode, setTimeMode] = useState<'cycles' | 'ns'>('cycles');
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
  const [settingsTab, setSettingsTab] = useState<'run' | 'inputs' | 'sequence' | 'checks'>(
    'inputs',
  );
  const settingsId = useId();
  const [showLogs, setShowLogs] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const runController = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const configuredPorts = useRef('');
  const busy = submitting;
  const stale = !!snapshot && snapshot !== getProjectSnapshot(project);

  useEffect(
    () => () => {
      generation.current++;
      runController.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!guidedPreview || guidedPreview.snapshot !== getProjectSnapshot(project)) return;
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
  }, [guidedPreview, project]);

  useEffect(() => {
    generation.current++;
    runController.current?.abort();
    inFlight.current = false;
    configuredPorts.current = '';
    setSubmitting(false);
    setResult(null);
    setTrace(null);
    setVcd('');
    setTraceName('');
    setSnapshot('');
    setError('');
    setClock('');
    setReset('');
    setInputs({});
    setStimuli([]);
    setTimeMode('cycles');
    setExpectations([]);
    setScenario('constant');
    setCycles(32);
    setPeriodNs(10);
    setResetCycles(2);
    setShowSettings(false);
    setSettingsTab('inputs');
    setShowLogs(false);
  }, [projectSession]);

  useEffect(() => {
    if (!portSignature || portSignature === configuredPorts.current) return;
    const firstConfiguration = !configuredPorts.current;
    configuredPorts.current = portSignature;
    const ports = boardPorts(project, rtl);
    const defaults = simulationDefaults(ports);
    if (firstConfiguration) {
      const prepared = builtinTruthTableScenario(project, ports);
      setClock(defaults.clock ?? '');
      setReset(defaults.reset ?? '');
      setResetActiveLow(defaults.resetActiveLow);
      setResetCycles(defaults.resetCycles);
      setInputs(prepared?.inputs ?? defaults.inputs);
      setStimuli(prepared?.stimuli ?? []);
      setTimeMode('cycles');
      setCycles(prepared?.cycles ?? 32);
      setScenario(prepared ? 'prepared' : 'constant');
    } else {
      // Keep the user's values and sequence when editing adds or removes ports.
      const names = new Set(inputPorts.map(([name]) => name));
      setClock((current) => (names.has(current) ? current : ''));
      setReset((current) => (names.has(current) ? current : ''));
      setInputs((previous) =>
        Object.fromEntries(
          inputPorts.map(([name]) => [name, previous[name] ?? defaults.inputs[name] ?? '0']),
        ),
      );
      setStimuli((previous) =>
        previous.map((event) => ({
          ...event,
          inputs: Object.fromEntries(
            Object.entries(event.inputs).filter(([name]) => names.has(name)),
          ),
        })),
      );
      setScenario('manual');
    }
    // Keep settings while a new build temporarily has no netlist.
  }, [portSignature, projectSession, project, rtl, inputPorts]);

  function editScenario() {
    setScenario('manual');
  }

  function enumerateInputs() {
    const next = truthTableScenario(
      boardPorts(project, rtl).filter((port) => port.name !== clock && port.name !== reset),
      8,
      reset ? resetCycles : 0,
    );
    if (!next || busy) return;
    setInputs(next.inputs);
    setStimuli(next.stimuli);
    setTimeMode('cycles');
    setCycles(next.cycles);
    setScenario('truth-table');
    setShowSettings(true);
    setError('');
  }

  async function start() {
    if (busy || inFlight.current || !rtl || !available) return;
    const run = ++generation.current;
    runController.current?.abort();
    const controller = new AbortController();
    runController.current = controller;
    const sourceSnapshot = getProjectSnapshot(project);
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

  const singlePorts = inputPorts.filter(([, port]) => port.bits.length === 1);
  const controlledPorts = inputPorts.filter(([name]) => name !== clock && name !== reset);
  function eventInputs(values: Record<string, string>) {
    const names = new Set(controlledPorts.map(([name]) => name));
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
      resetCycles,
      cycles,
      periodNs,
      inputs: Object.fromEntries(
        controlledPorts.map(([name]) => [name, inputs[name]?.trim() || '0']),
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
    simulationScenarioSnapshot(result.config) !== simulationScenarioSnapshot(scenarioConfig());
  const checksCurrent = !stale && !scenarioStale ? result?.checks : undefined;
  const canEnumerate = !!truthTableScenario(
    controlledPorts.map(([name, port]) => ({ name, width: port.bits.length, direction: 'input' })),
    8,
    reset ? resetCycles : 0,
  );
  const combinationsLabel = countLabel(stimuli.length + 1, [
    'комбинация',
    'комбинации',
    'комбинаций',
  ]);
  const periodsLabel = countLabel(cycles, ['период', 'периода', 'периодов']);
  const scenarioLabel =
    scenario === 'prepared' || scenario === 'truth-table'
      ? t('Перебор · {count}', { count: combinationsLabel })
      : scenario === 'constant'
        ? t('Постоянные входы')
        : t('Свои шаги · {count}', { count: stimuli.length });
  const settingsTabs = [
    ['run', t('Запуск')],
    ['inputs', t('Входы')],
    ['sequence', t('События {count}', { count: stimuli.length })],
    ['checks', t('Проверки {count}', { count: expectations.length })],
  ] as const;
  return (
    <div className="simulation-panel">
      <div className="simulation-toolbar">
        <div className="simulation-title">
          <strong>{traceName || `${project.top} · RTL`}</strong>
          <span>
            {busy
              ? t('Симуляция выполняется…')
              : result?.status === 'error'
                ? t('Ошибка симуляции')
                : result?.status === 'cancelled'
                  ? t('Симуляция отменена')
                  : trace
                    ? countLabel(trace.signals.length, ['сигнал', 'сигнала', 'сигналов'])
                    : t('Готов к запуску')}
          </span>
        </div>
        <div className="simulation-actions">
          <button
            type="button"
            className={`button subtle simulation-scenario-button${showSettings ? ' is-active' : ''}`}
            onClick={() => setShowSettings(!showSettings)}
            aria-label={t('Параметры симуляции')}
            aria-expanded={showSettings}
            aria-controls={settingsId}
            title={t('Настроить запуск, начальные входы и последовательность')}
          >
            <SlidersHorizontal size={13} />
            <span>{inputPorts.length ? scenarioLabel : t('Параметры')}</span>
          </button>
          <button
            type="button"
            className="button subtle simulation-vcd-button"
            disabled={busy}
            aria-label={t('Открыть VCD')}
            title={t('Открыть VCD')}
            onClick={() => importRef.current?.click()}
          >
            <Upload size={13} />
            <span>{t('Открыть VCD')}</span>
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".vcd,text/plain"
            hidden
            onChange={(event) => void importVcd(event.target.files?.[0])}
          />
          <button
            type="button"
            className="icon-button"
            disabled={!vcd}
            aria-label={t('Скачать VCD')}
            onClick={() => downloadText('wave.vcd', vcd, 'text/plain')}
          >
            <ArrowDownToLine size={15} />
          </button>
          {busy ? (
            <button type="button" className="button stop simulation-stop-button" onClick={cancel}>
              <Square size={12} />
              <span>{t('Остановить симуляцию')}</span>
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={!rtl || !available}
              title={
                available
                  ? t('Запустить функциональную симуляцию')
                  : t('Для запуска нужен Icarus Verilog на сервере')
              }
              onClick={() => void start()}
            >
              <Play size={13} fill="currentColor" />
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
      {!!result?.checks?.length && (
        <button
          className="simulation-check-summary"
          onClick={() => {
            setShowSettings(true);
            setSettingsTab('checks');
          }}
        >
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
                    {available
                      ? inputPorts.length
                        ? t(
                            '{scenario}. {periods} по {period} нс. Запустите симуляцию или настройте входы.',
                            {
                              scenario: scenarioLabel,
                              periods: periodsLabel,
                              period: periodNs,
                            },
                          )
                        : t(
                            'Синтезируйте проект, чтобы получить его входы. Можно также открыть готовый VCD.',
                          )
                      : t('Для запуска нужен Icarus Verilog. Готовый VCD можно открыть сразу.')}
                  </span>
                  {/* The run button is named unlike the toolbar one, so both stay reachable by name. */}
                  <div className="simulation-empty-actions">
                    {!rtl ? (
                      <button
                        type="button"
                        className="button primary"
                        disabled={synthesisBusy}
                        onClick={onSynthesize}
                      >
                        <Play size={13} fill="currentColor" />
                        {t('Сначала синтезировать проект')}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="button subtle"
                          onClick={() => setShowSettings(true)}
                        >
                          {t('Настроить сценарий')}
                        </button>
                        {available && (
                          <button
                            type="button"
                            className="button primary"
                            onClick={() => void start()}
                          >
                            <Play size={13} fill="currentColor" />
                            {t('Запустить симуляцию')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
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
                setShowSettings(false);
                document
                  .querySelector<HTMLButtonElement>(`[aria-controls="${settingsId}"]`)
                  ?.focus();
              }
            }}
          >
            <div className="simulation-configuration-heading">
              <strong>{t('Сценарий')}</strong>
              <span>
                {t('{periods} · {period} нс', { periods: periodsLabel, period: periodNs })}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-label={t('Закрыть параметры симуляции')}
                onClick={() => setShowSettings(false)}
              >
                <X size={15} />
              </button>
            </div>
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
            <div
              className="simulation-settings-content"
              id={`${settingsId}-content`}
              role="tabpanel"
              aria-labelledby={`${settingsId}-${settingsTab}`}
            >
              {settingsTab === 'run' && (
                <div className="simulation-settings">
                  <label>
                    {t('Тактовый вход')}
                    <select
                      aria-label={t('Тактовый вход')}
                      value={clock}
                      disabled={busy}
                      onChange={(event) => {
                        editScenario();
                        setClock(event.target.value);
                        if (event.target.value === reset) setReset('');
                      }}
                    >
                      <option value="">{t('Без тактового входа')}</option>
                      {singlePorts.map(([name]) => (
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
                      onChange={(event) => {
                        editScenario();
                        setReset(event.target.value);
                        setResetActiveLow(/(?:_n|rstn|resetn)$/i.test(event.target.value));
                      }}
                    >
                      <option value="">{t('Без сброса')}</option>
                      {singlePorts
                        .filter(([name]) => name !== clock)
                        .map(([name]) => (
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
                      onChange={(event) => {
                        editScenario();
                        setPeriodNs(Number(event.target.value));
                      }}
                    />
                  </label>
                  <label>
                    {t('Циклов')}
                    <input
                      aria-label={t('Число циклов')}
                      type="number"
                      min="1"
                      max="10000"
                      value={cycles}
                      disabled={busy}
                      onChange={(event) => {
                        editScenario();
                        setCycles(Number(event.target.value));
                      }}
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
                          onChange={(event) => setResetCycles(Number(event.target.value))}
                        />
                      </label>
                      <label className="simulation-checkbox">
                        <input
                          type="checkbox"
                          checked={resetActiveLow}
                          disabled={busy}
                          onChange={(event) => setResetActiveLow(event.target.checked)}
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
              {settingsTab === 'inputs' && (
                <>
                  <div
                    className="simulation-input-modes"
                    role="group"
                    aria-label={t('Режим входных воздействий')}
                  >
                    <button
                      type="button"
                      className="button subtle"
                      aria-pressed={scenario === 'prepared' || scenario === 'truth-table'}
                      disabled={busy || !canEnumerate}
                      title={
                        canEnumerate
                          ? t(
                              'Все комбинации, по одной за период. Заменяет текущую последовательность.',
                            )
                          : t('Перебор доступен для 1–8 битов входных данных.')
                      }
                      onClick={enumerateInputs}
                    >
                      {t('Перебрать входы')}
                    </button>
                    <button
                      type="button"
                      className="button subtle"
                      aria-pressed={scenario === 'constant'}
                      disabled={busy}
                      onClick={() => {
                        setStimuli([]);
                        setScenario('constant');
                      }}
                    >
                      {t('Постоянные входы')}
                    </button>
                  </div>
                  <p className="simulation-settings-note">
                    {scenario === 'prepared' || scenario === 'truth-table'
                      ? t(
                          'Все сочетания от нулей до единиц: {combinations}.{reset} Каждый шаг можно изменить в «Последовательности».',
                          {
                            combinations: combinationsLabel,
                            reset: reset && resetCycles ? t(' После периодов сброса.') : '',
                          },
                        )
                      : !stimuli.length
                        ? t(
                            'Эти уровни сохраняются весь запуск. Для изменений добавьте шаги в «Последовательности».',
                          )
                        : t(
                            'Начальные уровни действуют до первого изменения в «Последовательности».',
                          )}
                  </p>
                  <div className="simulation-input-values">
                    {controlledPorts.map(([name, port]) => (
                      <label key={name}>
                        <span>
                          <strong>{name}</strong>
                          <small>{bitsLabel(port.bits.length)}</small>
                        </span>
                        <input
                          aria-label={t('Значение входа {name}', { name })}
                          value={inputs[name] ?? '0'}
                          placeholder="0, 0xFF, 0b10"
                          disabled={busy}
                          onChange={(event) => {
                            editScenario();
                            setInputs((previous) => ({ ...previous, [name]: event.target.value }));
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {!controlledPorts.length && (
                    <p className="simulation-settings-note">
                      {t('Свободных входов нет. Такт и сброс задаются в «Запуске».')}
                    </p>
                  )}
                </>
              )}
              {settingsTab === 'sequence' && (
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
                        setStimuli((previous) =>
                          previous.map((entry) => ({
                            ...entry,
                            cycle:
                              mode === 'ns'
                                ? entry.cycle * periodNs + 0.001
                                : Math.round((entry.cycle - 0.001) / periodNs),
                          })),
                        );
                        setTimeMode(mode);
                        editScenario();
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
                          {controlledPorts.map(([name]) => (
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
                                  editScenario();
                                  setStimuli((previous) =>
                                    previous.map((row, i) =>
                                      i === index ? { ...row, cycle: Number(e.target.value) } : row,
                                    ),
                                  );
                                }}
                              />
                            </td>
                            {controlledPorts.map(([name]) => (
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
                                    editScenario();
                                    setStimuli((previous) =>
                                      previous.map((row, i) =>
                                        i === index
                                          ? {
                                              ...row,
                                              inputs: { ...row.inputs, [name]: e.target.value },
                                            }
                                          : row,
                                      ),
                                    );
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
                                onClick={() => {
                                  editScenario();
                                  setStimuli((previous) => previous.filter((_, i) => i !== index));
                                }}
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
                      editScenario();
                      const cycle = stimuli.length
                        ? stimuli[stimuli.length - 1].cycle + (timeMode === 'cycles' ? 1 : periodNs)
                        : 0;
                      setCycles((previous) =>
                        Math.min(
                          10000,
                          Math.max(
                            previous,
                            timeMode === 'cycles' ? cycle + 1 : Math.floor(cycle / periodNs) + 1,
                          ),
                        ),
                      );
                      setStimuli((previous) => [...previous, { cycle, inputs: {} }]);
                    }}
                  >
                    {t('Добавить шаг')}
                  </button>
                </>
              )}
              {settingsTab === 'checks' && (
                <SimulationChecks
                  expectations={expectations}
                  checks={checksCurrent}
                  ports={rtl?.modules[project.top]?.ports ?? {}}
                  durationNs={cycles * periodNs}
                  busy={busy}
                  onChange={(values) => {
                    setExpectations(values);
                    editScenario();
                  }}
                />
              )}
            </div>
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
