import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  MapPin,
  Play,
  Search,
  X,
} from 'lucide-react';
import type { Project, SourceFile, YosysNetlist } from '../../shared/types';
import { useIsMobile } from '../hooks/useIsMobile';
import { boards, pinLocation, pinNumber, tangIoType, type TangBoardId } from '../../shared/boards';
import {
  packagePinsFor,
  pinName,
  cstHeader,
  defaultPull,
  tangBoard,
  standardForPin,
  packageLabel,
} from '../lib/tang-pins';
import { mergeConstraints, withActiveConstraints } from '../lib/physical-config';
import { t } from '../lib/i18n';
import { explainPin } from '../lib/pin-glossary';
import { applySuggestions, ledBusPlan, quickSuggestions } from '../lib/pin-hints';
import {
  applyCstPinEdit,
  applyPinEdit,
  assignedPins,
  constraintPort,
  pinCompatibility,
  plannerIssues,
  plannerSignals,
  plannerSourceSignals,
  readCst,
  readPinProperties,
  removeObsoletePinAssignment,
  type CstDirective,
  type PinEdit,
  type PlannerSignal,
} from '../lib/pin-planner';
import { Dialog } from './Dialog';
import { PinPackageMap, pinMapFocus } from './PinPackageMap';
import { PinPickerSheet, type PinChoice } from './PinPickerSheet';
import './pin-planner.css';

const directions = { input: t('Вход'), output: t('Выход'), inout: 'I/O' };
const none: CstDirective[] = [];
const pageSize = 200;

type PullMode = PinEdit['pull'];
type Draft = { signal: string; pin: number; pull: PullMode; pullEdited?: boolean };
type VisualSignal = PlannerSignal | { name: string; direction: null };

function indexAssignments(
  directives: CstDirective[],
  signals: ReadonlyMap<string, PlannerSignal>,
  board: TangBoardId,
) {
  const bySignal = new Map<string, CstDirective[]>();
  const byPin = new Map<number, string[]>();
  const records = new Map<string, CstDirective>();
  const unmatchedOwners = new Set<string>();
  for (const directive of directives) {
    if (directive.kind === 'CLOCK_LOC') continue;
    const signal = constraintPort(directive.signal, signals);
    const name = signal?.name ?? directive.signal;
    const record = records.get(name);
    if (!record || (record.kind === 'IO_PORT' && directive.kind === 'IO_LOC')) {
      records.set(name, directive);
    }
    if (directive.kind !== 'IO_LOC') continue;
    if (!signal) unmatchedOwners.add(name);
    const locations = bySignal.get(name) ?? [];
    locations.push(directive);
    bySignal.set(name, locations);
    for (const number of assignedPins([directive], board)) {
      const owners = byPin.get(number) ?? [];
      owners.push(directive.signal);
      byPin.set(number, owners);
    }
  }
  return { bySignal, byPin, records, unmatchedOwners };
}

function otherOwners(
  names: readonly string[] | undefined,
  current: string,
  signals: ReadonlyMap<string, PlannerSignal>,
) {
  return [...new Set(names)].filter(
    (name) => (constraintPort(name, signals)?.name ?? name) !== current,
  );
}

function singlePin(locations: CstDirective[], board: TangBoardId) {
  if (locations.length !== 1) return null;
  const pin = pinNumber(board, locations[0].value);
  return Number.isInteger(pin) ? pin : null;
}

function pullOf(
  directives: CstDirective[],
  signal: string,
  port?: PlannerSignal,
  fallback: PullMode = 'NONE',
): PullMode {
  const mode = readPinProperties(directives, signal, port).PULL_MODE?.toUpperCase();
  if (mode === 'UP' || mode === 'DOWN' || mode === 'NONE') return mode;
  return fallback;
}

function requiresText(
  board: TangBoardId,
  locations: CstDirective[],
  directives: CstDirective[],
  signal: string,
  port?: PlannerSignal,
  cstOnly = false,
) {
  const standard = cstOnly ? undefined : readPinProperties(directives, signal, port).IO_TYPE;
  return (
    (locations.length > 0 && singlePin(locations, board) === null) ||
    !standardForPin(board, standard, singlePin(locations, board))
  );
}

const SignalTable = memo(function SignalTable({
  board,
  signals,
  assignments,
  records,
  current,
  drafting,
  busy,
  onSelect,
  onPick,
  onOpenRecord,
}: {
  board: TangBoardId;
  signals: VisualSignal[];
  assignments: ReadonlyMap<string, CstDirective[]>;
  records: ReadonlyMap<string, CstDirective>;
  current?: string;
  drafting: boolean;
  busy: boolean;
  onSelect: (signal: string) => void;
  onPick: (signal: string) => void;
  onOpenRecord: (record: CstDirective) => void;
}) {
  return (
    <table className="pin-signal-table">
      <thead>
        <tr>
          <th scope="col">{t('Сигнал')}</th>
          <th scope="col">{t('Направление')}</th>
          <th scope="col">{t('Вывод')}</th>
        </tr>
      </thead>
      <tbody>
        {signals.map((signal) => {
          const locations = assignments.get(signal.name) ?? none;
          const record = records.get(signal.name);
          const number = singlePin(locations, board);
          const manual = locations.length > 0 && number === null;
          return (
            <tr key={signal.name} className={current === signal.name ? 'selected' : undefined}>
              <td>
                <button
                  type="button"
                  className="pin-signal-name"
                  aria-pressed={current === signal.name}
                  title={signal.name}
                  onClick={() => onSelect(signal.name)}
                >
                  <code>{signal.name}</code>
                </button>
                {current === signal.name && drafting && (
                  <small className="pin-row-draft">{t('Черновик')}</small>
                )}
              </td>
              <td>
                <div className="pin-row-source">
                  {signal.direction === null ? (
                    <span className="pin-cst-label">{t('Из .cst')}</span>
                  ) : (
                    <span>{directions[signal.direction]}</span>
                  )}
                  {record && (
                    <button
                      type="button"
                      className="pin-record-link"
                      title={`${record.file}:${record.line}`}
                      onClick={() => onOpenRecord(record)}
                    >
                      {record.file}:{record.line}
                    </button>
                  )}
                </div>
              </td>
              <td>
                {manual ? (
                  <span
                    className="pin-manual"
                    title={locations.map((item) => item.value).join(', ')}
                  >
                    {locations.map((item) => item.value).join(', ')}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="pin-row-pick"
                    data-unassigned={number === null || undefined}
                    aria-label={t('Вывод для {name}', { name: signal.name })}
                    disabled={busy}
                    onClick={() => onPick(signal.name)}
                  >
                    <span>{number === null ? t('Выбрать') : pinName(board, number)}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});

export function PinPlanner({
  project: sourceProject,
  rtl,
  busy,
  activeFile,
  onSelectFile,
  initialSignal,
  onChange: updateProject,
  onSynthesize,
  renderEditor,
}: {
  project: Project;
  rtl?: YosysNetlist;
  busy: boolean;
  activeFile?: string;
  onSelectFile: (file: string) => void;
  initialSignal?: string;
  onChange: (project: Project) => void;
  onSynthesize: () => void;
  renderEditor: (file: SourceFile, line?: number) => ReactNode;
}) {
  const mobile = useIsMobile();
  const board = tangBoard(sourceProject.board);
  const profile = boards[board];
  const packagePins = packagePinsFor(board);
  const banks = useMemo(
    () => [...new Set(packagePins.flatMap((pin) => pin.bank ?? []))].sort((a, b) => a - b),
    [packagePins],
  );
  const [view, setView] = useState<'planner' | 'text'>('planner');
  const [query, setQuery] = useState('');
  const [portFilter, setPortFilter] = useState<'all' | 'unassigned' | 'cst'>('all');
  const [page, setPage] = useState<number>();
  const [selected, setSelected] = useState(initialSignal ?? '');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [textTarget, setTextTarget] = useState<{ file: string; line?: number }>();
  const [bank, setBank] = useState<number | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [inspected, setInspected] = useState<number | null>(null);
  const [mapFocus, setMapFocus] = useState<ReturnType<typeof pinMapFocus>>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const portSearch = useRef<HTMLInputElement>(null);
  const signalScroll = useRef<HTMLDivElement>(null);
  const editPanel = useRef<HTMLElement>(null);
  const mapPanel = useRef<HTMLElement>(null);
  const project = useMemo(
    () => withActiveConstraints(sourceProject, activeFile),
    [sourceProject, activeFile],
  );
  const onChange = (edited: Project) => updateProject(mergeConstraints(sourceProject, edited));
  const signals = useMemo(
    () => (rtl ? plannerSignals(project, rtl) : (plannerSourceSignals(project) ?? [])),
    [project, rtl],
  );
  const signalsByName = useMemo(
    () => new Map(signals.map((signal) => [signal.name, signal])),
    [signals],
  );
  const directives = useMemo(() => readCst(project), [project]);
  const {
    bySignal,
    byPin,
    records: activeRecords,
    unmatchedOwners,
  } = useMemo(
    () => indexAssignments(directives, signalsByName, board),
    [directives, signalsByName, board],
  );
  // Keep links to obsolete names in other files for review, without occupying pins
  // or supplying assignments for the active module from a different constraint set.
  const records = useMemo(() => {
    if (sourceProject === project) return activeRecords;
    const result = new Map(activeRecords);
    for (const item of readCst(sourceProject)) {
      if (
        item.kind !== 'CLOCK_LOC' &&
        !result.has(item.signal) &&
        !constraintPort(item.signal, signalsByName)
      )
        result.set(item.signal, item);
    }
    return result;
  }, [sourceProject, project, activeRecords, signalsByName]);
  const cstSignals = useMemo(
    () =>
      [...records.keys()]
        .filter((name) => !signalsByName.has(name))
        .map((name) => ({ name, direction: null })),
    [records, signalsByName],
  );
  const activeFilter = portFilter === 'cst' && !cstSignals.length ? 'all' : portFilter;
  const visiblePorts: VisualSignal[] = useMemo(
    () => [...signals, ...cstSignals],
    [signals, cstSignals],
  );
  const portsByName = useMemo(
    () => new Map(visiblePorts.map((signal) => [signal.name, signal])),
    [visiblePorts],
  );
  const portsVerified = !!rtl;
  const unassigned = useMemo(
    () => visiblePorts.reduce((count, signal) => count + Number(!bySignal.has(signal.name)), 0),
    [bySignal, visiblePorts],
  );
  const issues = useMemo(
    () => (rtl ? plannerIssues(project, signals) : []),
    [project, signals, rtl],
  );
  const suggestions = useMemo(
    () => quickSuggestions(signals, directives, board),
    [signals, directives, board],
  );
  const ledPlan = useMemo(
    () =>
      ledBusPlan(signals, directives, board).filter(
        (item) => singlePin(bySignal.get(item.signal) ?? none, board) !== item.pin,
      ),
    [bySignal, directives, signals, board],
  );
  const files = sourceProject.files.filter((file) => file.name.endsWith('.cst'));
  const matching = useMemo(() => {
    const term = query.trim().toLowerCase();
    return visiblePorts.filter((signal) => {
      const locations = bySignal.get(signal.name);
      if (activeFilter === 'unassigned' && locations) return false;
      if (activeFilter === 'cst' && signal.direction !== null) return false;
      if (!term || signal.name.toLowerCase().includes(term)) return true;
      const record = records.get(signal.name);
      if (record?.file.toLowerCase().includes(term) || record?.signal.toLowerCase().includes(term))
        return true;
      return locations?.some(({ value }) => {
        const pin = pinNumber(board, value);
        return (
          value.toLowerCase().includes(term) ||
          (Number.isInteger(pin) && pinName(board, pin).toLowerCase().includes(term))
        );
      });
    });
  }, [activeFilter, bySignal, query, records, visiblePorts, board]);
  // An orphan in an alternative file is a navigation target. Only an explicit
  // click on it can switch the destination of a pin edit.
  const editable = (item: VisualSignal) => item.direction !== null || activeRecords.has(item.name);
  const selectedPort = portsByName.get(selected);
  const current =
    (selectedPort && editable(selectedPort) ? selectedPort : undefined) ??
    (selected
      ? visiblePorts.find((item) => editable(item) && item.name.startsWith(`${selected}[`))
      : undefined) ??
    matching.find((item) => editable(item) && !bySignal.has(item.name)) ??
    matching.find(editable);
  const locations = current ? (bySignal.get(current.name) ?? none) : none;
  const record = current ? records.get(current.name) : undefined;
  const constraintName = record?.signal ?? current?.name;
  const file = files.find((item) => item.name === activeFile) ?? files[0];
  const fileName = file?.name ?? 'board.cst';
  const textFile = files.find((item) => item.name === textTarget?.file) ?? file;
  const shownFileName = view === 'text' ? (textFile?.name ?? fileName) : fileName;
  const cstOnly = current?.direction === null;
  const currentPort = current?.direction ? current : undefined;
  const oldPin = singlePin(locations, board);
  const originalPull = constraintName ? pullOf(directives, constraintName, currentPort) : 'NONE';
  const pending = draft?.signal === current?.name ? draft : null;
  const selectedPin = pending?.pin ?? oldPin;
  const pull = pending?.pull ?? originalPull;
  const contact = selectedPin === null ? undefined : packagePins[selectedPin - 1];
  const manual =
    !!constraintName &&
    requiresText(board, locations, directives, constraintName, currentPort, cstOnly);
  const dirty =
    !!pending &&
    (pending.pin !== oldPin ||
      (!cstOnly && pending.pull !== originalPull) ||
      locations[0]?.file !== fileName);
  const holders =
    contact && current ? otherOwners(byPin.get(contact.number), current.name, signalsByName) : [];
  const holder = holders[0];
  const holderSignal = holder ? constraintPort(holder, signalsByName) : undefined;
  const holderLocations = holder ? (bySignal.get(holderSignal?.name ?? holder) ?? none) : none;
  const staleHolder = portsVerified && !!holder && unmatchedOwners.has(holder);
  const oldContact = oldPin === null ? undefined : packagePins[oldPin - 1];
  const swapPin =
    current &&
    holderSignal &&
    oldContact &&
    oldPin !== selectedPin &&
    !pinCompatibility(holderSignal, oldContact) &&
    !otherOwners(byPin.get(oldContact.number), current.name, signalsByName).length
      ? oldContact.number
      : null;
  const holderConflict =
    contact && holder
      ? holders.length > 1 || requiresText(board, holderLocations, directives, holder, holderSignal)
        ? t('Конфликт на выводе {pin}. Исправьте назначения в тексте .cst.', {
            pin: contact.location,
          })
        : !holderSignal && !staleHolder
          ? t('В .cst указан {holder}. Нажмите «Прочитать порты», чтобы проверить запись.', {
              holder,
            })
          : null
      : null;
  const conflict =
    holderConflict ??
    (current && contact ? pinCompatibility(signalsByName.get(current.name), contact) : null);
  const selectedIndex = matching.findIndex((item) => item.name === current?.name);
  const currentPage = Math.min(
    page ?? Math.floor(Math.max(0, selectedIndex) / pageSize),
    Math.max(0, Math.ceil(matching.length / pageSize) - 1),
  );
  const pageStart = currentPage * pageSize;
  const visibleSignals = useMemo(
    () => matching.slice(pageStart, pageStart + pageSize),
    [matching, pageStart],
  );

  const pickContact = useCallback(
    (number: number) => {
      if (busy) return;
      if (!current || manual) {
        setInspected(number);
        return;
      }
      setSelected(current.name);
      setDraft((previous) =>
        previous?.signal === current.name && previous.pullEdited
          ? { ...previous, pin: number }
          : {
              signal: current.name,
              pin: number,
              pull: pullOf(
                directives,
                constraintName ?? current.name,
                currentPort,
                current.direction !== null ? defaultPull(board, number) : 'NONE',
              ),
            },
      );
      setFeedback(undefined);
      if (mobile)
        requestAnimationFrame(() => editPanel.current?.scrollIntoView({ block: 'nearest' }));
    },
    [busy, constraintName, current, currentPort, directives, manual, mobile, board],
  );

  const chooseSignal = useCallback(
    (name: string) => {
      const source = records.get(name)?.file;
      if (source && source !== activeFile) {
        onSelectFile(source);
        setTextTarget(undefined);
      }
      setSelected(name);
      setDraft((previous) => (previous?.signal === name ? previous : null));
      setFeedback(undefined);
    },
    [activeFile, onSelectFile, records],
  );

  const selectRow = useCallback(
    (name: string) => {
      chooseSignal(name);
      if (mobile)
        requestAnimationFrame(() => editPanel.current?.scrollIntoView({ block: 'nearest' }));
    },
    [chooseSignal, mobile],
  );

  const openPicker = useCallback(
    (name: string) => {
      const locations = bySignal.get(name) ?? none;
      if (
        requiresText(
          board,
          locations,
          directives,
          records.get(name)?.signal ?? name,
          signalsByName.get(name),
          !signalsByName.has(name),
        )
      ) {
        selectRow(name);
        return;
      }
      chooseSignal(name);
      setPicking(name);
    },
    [bySignal, chooseSignal, directives, records, selectRow, signalsByName, board],
  );

  const pickingSignal = picking ? portsByName.get(picking) : undefined;
  const choices = useMemo(
    () =>
      pickingSignal
        ? packagePins
            .filter((item) => !pinCompatibility(signalsByName.get(pickingSignal.name), item))
            .map((item): PinChoice => {
              const owners = byPin.get(item.number);
              const others = otherOwners(owners, pickingSignal.name, signalsByName);
              const holder = others[0];
              const status =
                others.length > 1 || (holder && owners && owners.length > 1)
                  ? 'multiple'
                  : holder
                    ? constraintPort(holder, signalsByName)
                      ? 'occupied'
                      : portsVerified
                        ? 'stale'
                        : 'unverified'
                    : owners
                      ? 'current'
                      : 'free';
              return {
                number: item.number,
                location: item.location,
                label: [
                  [item.io, ...item.functions].filter(Boolean).join('/'),
                  tangIoType(board, item.number),
                ].join(' · '),
                role: item.role ?? '',
                holder: others.join(', ') || undefined,
                status,
              };
            })
        : [],
    [byPin, pickingSignal, portsVerified, signalsByName, packagePins, board],
  );

  function removeHolder(base: Project, name: string, number: number) {
    return staleHolder
      ? removeObsoletePinAssignment(base, signals, name, number)
      : applyPinEdit(base, signals, { signal: name, pin: null, file: fileName, pull: 'NONE' });
  }

  function releaseContact() {
    if (!holder || !contact || busy || holderConflict) return;
    try {
      onChange(removeHolder(project, holder, contact.number));
      setFeedback({ text: t('Вывод {pin} освобождён.', { pin: contact.location }) });
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : t('Не удалось сохранить назначение.'),
        error: true,
      });
    }
  }

  function commit(release = false) {
    if (
      !current ||
      !constraintName ||
      manual ||
      busy ||
      (!release && (!dirty || conflict || !contact))
    )
      return;
    try {
      let next =
        !release && holder && contact ? removeHolder(project, holder, contact.number) : project;
      const edit = {
        signal: constraintName,
        pin: release ? null : selectedPin,
        file: fileName,
      };
      next = cstOnly ? applyCstPinEdit(next, edit) : applyPinEdit(next, signals, { ...edit, pull });
      if (!release && holder && swapPin !== null) {
        next = applyPinEdit(next, signals, {
          signal: holder,
          pin: swapPin,
          file: holderLocations[0]?.file ?? fileName,
          pull: pullOf(directives, holder, holderSignal),
        });
      }
      onChange(next);
      setSelected(current.name);
      setDraft(null);
      const note =
        !release && holder
          ? staleHolder
            ? t('Устаревшая запись для {holder} удалена.', { holder })
            : swapPin === null
              ? t('Сигнал {other} остался без вывода.', { other: holder })
              : t('Сигнал {other} переехал на вывод {old}.', {
                  other: holder,
                  old: pinLocation(board, swapPin),
                })
          : '';
      setFeedback({
        text: release
          ? t('{name}: вывод освобождён.', { name: current.name })
          : [
              t('{name} → {pin}. Назначение записано в {fileName}.', {
                name: current.name,
                pin: selectedPin === null ? '' : pinLocation(board, selectedPin),
                fileName,
              }),
              note,
            ]
              .filter(Boolean)
              .join(' '),
      });
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : t('Не удалось сохранить назначение.'),
        error: true,
      });
    }
  }

  function applyPlan(list: typeof suggestions, label: string) {
    try {
      onChange(applySuggestions(project, signals, list, fileName));
      setDraft(null);
      setFeedback({
        text: t('{label}: назначено {count}. Записано в {fileName}.', {
          label,
          count: list.length,
          fileName,
        }),
      });
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : t('Не удалось применить подсказки.'),
        error: true,
      });
    }
  }

  function createFile() {
    if (file) return;
    onChange({
      ...project,
      files: [
        ...project.files,
        {
          name: fileName,
          content: cstHeader(project),
        },
      ],
    });
  }

  const openRecord = useCallback((source: CstDirective) => {
    setTextTarget({ file: source.file, line: source.line });
    setView('text');
  }, []);

  function resetPaging() {
    setPage(undefined);
    if (signalScroll.current) signalScroll.current.scrollTop = 0;
  }

  const feedbackText =
    feedback?.text ??
    (manual
      ? t('Это назначение редактируется в тексте .cst.')
      : conflict
        ? conflict
        : holder && contact
          ? staleHolder
            ? t(
                'В .cst вывод {pin} указан для {holder}. Этого порта больше нет в верхнем модуле.',
                { pin: contact.location, holder },
              )
            : swapPin === null
              ? t('После назначения {holder} останется без вывода.', { holder })
              : t('После назначения {holder} перейдёт на вывод {pin}.', {
                  holder,
                  pin: pinLocation(board, swapPin),
                })
          : (contact?.hint ?? ''));
  const feedbackIsError = feedback ? !!feedback.error : !!conflict;

  const inspectedPin = inspected === null ? undefined : packagePins[inspected - 1];
  return (
    <section className="pin-planner">
      <header className="pin-toolbar">
        <div className="pin-view-switch" role="group" aria-label={t('Вид назначений')}>
          <button
            type="button"
            aria-pressed={view === 'planner'}
            onClick={() => setView('planner')}
          >
            <MapPin size={15} aria-hidden="true" />
            {t('Планировщик выводов')}
          </button>
          <button type="button" aria-pressed={view === 'text'} onClick={() => setView('text')}>
            <Code2 size={15} aria-hidden="true" />
            {t('Текст .cst')}
          </button>
        </div>
        <div className="pin-toolbar-actions">
          {files.length > 1 ? (
            <label className="pin-file">
              <span>{t('Файл')}</span>
              <select
                aria-label={t('Файл назначений')}
                value={shownFileName}
                onChange={(event) => {
                  if (view === 'text') setTextTarget({ file: event.target.value });
                  else {
                    onSelectFile(event.target.value);
                    setTextTarget(undefined);
                    setDraft(null);
                    setPicking(null);
                    setSelected('');
                    setFeedback(undefined);
                  }
                }}
              >
                {files.map((item) => (
                  <option key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <span className="pin-file" title={t('Файл назначений')}>
              <code>{shownFileName}</code>
            </span>
          )}
          {view === 'planner' && !rtl && (
            <button type="button" className="button subtle" disabled={busy} onClick={onSynthesize}>
              <Play size={14} aria-hidden="true" />
              {busy ? t('Читаем порты…') : t('Прочитать порты')}
            </button>
          )}
        </div>
      </header>
      {view === 'text' ? (
        <div className="pin-text-editor">
          {textFile ? (
            renderEditor(textFile, textFile.name === textTarget?.file ? textTarget.line : undefined)
          ) : (
            <div className="empty-workspace">
              <h2>{t('Файл назначений ещё не создан')}</h2>
              <button type="button" className="button primary" onClick={createFile}>
                {t('Создать {fileName}', { fileName })}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="pin-layout">
          <section className="pin-signal-panel" aria-label={t('Порты и записи .cst')}>
            <div className="pin-signal-heading">
              <div>
                <h2>{t('Порты')}</h2>
                <code title={project.top}>{project.top}</code>
              </div>
              <span className="pin-count">
                {t('{assigned} из {total} назначено', {
                  assigned: visiblePorts.length - unassigned,
                  total: visiblePorts.length,
                })}
              </span>
            </div>
            {!!signals.length && !rtl && (
              <p className="pin-preliminary">{t('Предварительно, из Verilog')}</p>
            )}
            {!signals.length && !!visiblePorts.length && !rtl && (
              <p className="pin-preliminary">
                {t('Назначения загружены из .cst. Проверьте порты Verilog.')}
              </p>
            )}
            {!!visiblePorts.length && (
              <>
                <div className="pin-filters">
                  <div className="pin-search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      ref={portSearch}
                      aria-label={t('Найти порт')}
                      value={query}
                      placeholder={t('Порт, номер, LED…')}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        resetPaging();
                      }}
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label={t('Очистить поиск')}
                        onClick={() => {
                          portSearch.current?.focus();
                          setQuery('');
                          resetPaging();
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-pressed={activeFilter === 'unassigned'}
                    onClick={() => {
                      setPortFilter(activeFilter === 'unassigned' ? 'all' : 'unassigned');
                      resetPaging();
                    }}
                  >
                    {t('Без вывода')} <span>{unassigned}</span>
                  </button>
                  {!!cstSignals.length && (
                    <button
                      type="button"
                      aria-pressed={activeFilter === 'cst'}
                      onClick={() => {
                        setPortFilter(activeFilter === 'cst' ? 'all' : 'cst');
                        resetPaging();
                      }}
                    >
                      {t('Из .cst')} <span>{cstSignals.length}</span>
                    </button>
                  )}
                </div>
                <div className="pin-signal-scroll" ref={signalScroll}>
                  <SignalTable
                    board={board}
                    signals={visibleSignals}
                    assignments={bySignal}
                    records={records}
                    current={current?.name}
                    drafting={dirty}
                    busy={busy}
                    onSelect={selectRow}
                    onPick={openPicker}
                    onOpenRecord={openRecord}
                  />
                  {!matching.length && (
                    <p className="pin-empty">
                      {activeFilter === 'unassigned' && !query.trim()
                        ? t('Все порты назначены.')
                        : t('Ничего не найдено')}
                    </p>
                  )}
                </div>
              </>
            )}
            {!visiblePorts.length && (
              <p className="pin-empty">
                {rtl
                  ? t('В верхнем модуле нет портов.')
                  : t('Нажмите «Прочитать порты», чтобы получить список из верхнего модуля.')}
              </p>
            )}
            {matching.length > pageSize && (
              <nav className="pin-pagination" aria-label={t('Страницы портов')}>
                <button
                  type="button"
                  className="button subtle"
                  disabled={currentPage === 0}
                  onClick={() => {
                    resetPaging();
                    setPage(currentPage - 1);
                  }}
                >
                  {t('Назад')}
                </button>
                <span>
                  {pageStart + 1}–{Math.min(pageStart + pageSize, matching.length)} /{' '}
                  {matching.length}
                </span>
                <button
                  type="button"
                  className="button subtle"
                  disabled={pageStart + pageSize >= matching.length}
                  onClick={() => {
                    resetPaging();
                    setPage(currentPage + 1);
                  }}
                >
                  {t('Далее')}
                </button>
              </nav>
            )}
            <div className="pin-extras">
              {!!issues.length && (
                <details className="pin-issues">
                  <summary>
                    {t('Проверка назначений')} <span>{issues.length}</span>
                  </summary>
                  <ul>
                    {issues.map((issue, index) => (
                      <li key={index}>{issue}</li>
                    ))}
                  </ul>
                </details>
              )}
              {(!!suggestions.length || !!ledPlan.length) && (
                <details className="pin-suggest">
                  <summary>{t('Подсказки по именам портов')}</summary>
                  <div className="pin-suggest-content">
                    {!!ledPlan.length && (
                      <button
                        type="button"
                        className="button subtle"
                        disabled={busy}
                        onClick={() => applyPlan(ledPlan, t('Светодиоды по порядку'))}
                      >
                        {t('Назначить LED по порядку')} · {ledPlan.length}
                      </button>
                    )}
                    {suggestions.map((item) => (
                      <div className="pin-suggest-row" key={item.signal}>
                        <span title={item.reason}>
                          <code>{item.signal}</code> → {pinName(board, item.pin)}
                        </span>
                        <button
                          type="button"
                          className="button subtle"
                          disabled={busy}
                          onClick={() => applyPlan([item], item.signal)}
                        >
                          {t('Назначить')}
                        </button>
                      </div>
                    ))}
                    {suggestions.length > 1 && (
                      <button
                        type="button"
                        className="button subtle"
                        disabled={busy}
                        onClick={() => applyPlan(suggestions, t('Все подсказки'))}
                      >
                        {t('Применить все подсказки')} · {suggestions.length}
                      </button>
                    )}
                  </div>
                </details>
              )}
            </div>
          </section>

          <section
            className="pin-edit-card"
            ref={editPanel}
            aria-label={t('Назначение выбранного порта')}
          >
            {current ? (
              <>
                <header className="pin-edit-heading">
                  <div className="pin-edit-title">
                    <h2>{t('Назначение')}</h2>
                    <code title={current.name}>{current.name}</code>
                    <span>
                      {current.direction === null ? t('Из .cst') : directions[current.direction]}
                    </span>
                  </div>
                  {dirty && (
                    <span className="pin-draft-state" role="status">
                      {t('Черновик назначения')}
                    </span>
                  )}
                </header>
                <div className="pin-edit-main">
                  <div className="pin-edit-controls">
                    <div className="pin-edit-field">
                      <span>{t('Текущий вывод')}</span>
                      <strong
                        className="pin-current-value"
                        data-empty={!locations.length || undefined}
                      >
                        {oldPin !== null
                          ? pinName(board, oldPin)
                          : locations.map((item) => item.value).join(', ') || t('Без вывода')}
                      </strong>
                    </div>
                    {!manual && (
                      <>
                        <ArrowRight className="pin-edit-arrow" size={16} aria-hidden="true" />
                        <div className="pin-edit-field">
                          <span>{t('Новый вывод')}</span>
                          <button
                            type="button"
                            className="pin-control"
                            data-can-choose={!locations.length && !dirty ? true : undefined}
                            aria-label={t('Вывод выбранного порта')}
                            disabled={busy}
                            onClick={() => openPicker(current.name)}
                          >
                            {pending && contact
                              ? pinName(board, contact.number)
                              : locations.length
                                ? t('Выбрать другой')
                                : t('Выбрать контакт')}
                            <ChevronDown size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="pin-edit-actions">
                    {manual ? (
                      <button
                        type="button"
                        className="button subtle"
                        onClick={() => {
                          if (record) openRecord(record);
                          else setView('text');
                        }}
                      >
                        {t('Текст .cst')}
                      </button>
                    ) : (
                      <>
                        {holder && contact && !holderConflict ? (
                          <button
                            type="button"
                            className="button subtle"
                            disabled={busy}
                            onClick={releaseContact}
                          >
                            {t('Освободить вывод {pin}', { pin: contact.location })}
                          </button>
                        ) : locations.length > 0 && !dirty ? (
                          <button
                            type="button"
                            className="button subtle"
                            disabled={busy}
                            onClick={() => commit(true)}
                          >
                            {t('Освободить')}
                          </button>
                        ) : null}
                        {dirty && (
                          <button
                            type="button"
                            className="button primary"
                            disabled={!!conflict || busy}
                            onClick={() => commit()}
                          >
                            <Check size={15} aria-hidden="true" />
                            {staleHolder
                              ? t('Заменить запись')
                              : holder
                                ? t('Переназначить')
                                : t('Назначить')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {contact && (
                  <div className="pin-contact-meta">
                    {!manual && !cstOnly && (
                      <details className="pin-electrical">
                        <summary>{t('Параметры контакта')}</summary>
                        <div className="pin-electrical-controls">
                          <label className="pin-edit-field">
                            <span>{t('Подтяжка')}</span>
                            <select
                              value={pull}
                              aria-label={t('Подтяжка входа')}
                              disabled={busy}
                              onChange={(event) => {
                                setSelected(current.name);
                                setDraft({
                                  signal: current.name,
                                  pin: contact.number,
                                  pull: event.target.value as PullMode,
                                  pullEdited: true,
                                });
                                setFeedback(undefined);
                              }}
                            >
                              <option value="NONE">{t('Нет')}</option>
                              <option value="UP">{t('К 1 (UP)')}</option>
                              <option value="DOWN">{t('К 0 (DOWN)')}</option>
                            </select>
                          </label>
                          <span>
                            {[
                              contact.io,
                              contact.bank !== undefined ? `Bank ${contact.bank}` : '',
                              tangIoType(board, contact.number),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <button type="button" onClick={() => setInspected(contact.number)}>
                            {t('О контакте')}
                          </button>
                        </div>
                      </details>
                    )}
                    {cstOnly && (
                      <button type="button" onClick={() => setInspected(contact.number)}>
                        {t('О контакте')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setBank(null);
                        setMapOpen(true);
                        setMapFocus((previous) =>
                          pinMapFocus(
                            contact.number,
                            mobile ? 1.9 : 1.35,
                            Number(previous?.key ?? 0) + 1,
                            board,
                          ),
                        );
                        if (mobile)
                          requestAnimationFrame(() =>
                            mapPanel.current?.scrollIntoView({ block: 'start' }),
                          );
                      }}
                    >
                      {t('Показать на карте')}
                    </button>
                    {dirty && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setDraft(null);
                            setFeedback(undefined);
                          }}
                        >
                          {t('Сбросить выбор')}
                        </button>
                        <span className="pin-write-target">
                          {t('Запись в {file}', { file: fileName })}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="pin-empty">{t('Выберите порт в списке, чтобы назначить вывод.')}</p>
            )}
            {feedbackText && (
              <p
                className={
                  feedbackIsError ? 'pin-error' : holder && !feedback ? 'pin-swap' : 'pin-message'
                }
                role={feedbackIsError ? 'alert' : 'status'}
              >
                {feedbackText}
              </p>
            )}
          </section>

          <section className="pin-map-panel" ref={mapPanel} aria-label={t('Корпус и назначение')}>
            <div className="pin-map-tools">
              <div className="pin-map-title">
                <h2>{t('Корпус {package}', { package: packageLabel(board) })}</h2>
                <span>{profile.name}</span>
              </div>
              {mobile && (
                <button
                  type="button"
                  className="button subtle pin-map-toggle"
                  aria-expanded={mapOpen}
                  onClick={() => setMapOpen(!mapOpen)}
                >
                  {mapOpen ? t('Закрыть карту') : t('Открыть карту')}
                </button>
              )}
              {(!mobile || mapOpen) && (
                <label>
                  {t('Банк')}
                  <select
                    aria-label={t('Фильтр I/O банка')}
                    value={bank ?? ''}
                    onChange={(event) =>
                      setBank(event.target.value === '' ? null : Number(event.target.value))
                    }
                  >
                    <option value="">{t('Все')}</option>
                    {banks.map((value) => (
                      <option key={value} value={value}>
                        Bank {value}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {(!mobile || mapOpen) && (
              <>
                <div className="pin-package-container">
                  <PinPackageMap
                    board={board}
                    assignments={byPin}
                    unmatchedOwners={unmatchedOwners}
                    portsVerified={portsVerified}
                    selectedPin={selectedPin}
                    hasDraft={dirty}
                    selectedSignal={current?.name}
                    bank={bank}
                    focus={mapFocus}
                    onSelect={pickContact}
                    onInspect={setInspected}
                    mobile={mobile}
                  />
                </div>
                <footer className="pin-map-footer">
                  <span>
                    <i className="pin-key-assigned" />
                    {t('Назначен')}
                  </span>
                  {dirty && (
                    <span>
                      <i className="pin-key-draft" />
                      {t('Черновик')}
                    </span>
                  )}
                  {!!unmatchedOwners.size && (
                    <span>
                      <i className="pin-key-stale" />
                      {portsVerified ? t('Устаревшая запись .cst') : t('Назначение из .cst')}
                    </span>
                  )}
                  <span>
                    <i className="pin-key-reserved" />
                    {t('Служебный')}
                  </span>
                  <a href={profile.pinoutUrl} target="_blank" rel="noreferrer">
                    {t('Схема выводов платы')}
                  </a>
                </footer>
              </>
            )}
          </section>
        </div>
      )}
      {pickingSignal && (
        <PinPickerSheet
          signal={pickingSignal.name}
          current={selectedPin}
          choices={choices}
          busy={busy}
          onVerify={portsVerified ? undefined : onSynthesize}
          onPick={(number) => {
            pickContact(number);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {inspectedPin && (
        <Dialog
          className="dialog pin-explain-dialog"
          title={t('Что написано у вывода {number}', { number: inspectedPin.location })}
          onClose={() => setInspected(null)}
        >
          <dl>
            {explainPin(
              inspectedPin,
              inspectedPin.role ?? '',
              byPin.get(inspectedPin.number)?.join(', '),
            ).map((item) => (
              <div key={item.term}>
                <dt>{item.term}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
          <div className="dialog-actions">
            <button type="button" className="button subtle" onClick={() => setInspected(null)}>
              <X size={14} aria-hidden="true" />
              {t('Закрыть')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
