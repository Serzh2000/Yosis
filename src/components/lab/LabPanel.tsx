import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, MoreHorizontal, Plus, X } from 'lucide-react';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useLabPanels } from '../../hooks/useLabPanels';
import {
  Maximize2,
  Package,
  PanelRight,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  StepForward,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LabDesign } from '../../../shared/lab';
import type { Project } from '../../../shared/types';
import { useLabDesign } from '../../hooks/useLabDesign';
import { mergeConstraints, withActiveConstraints } from '../../lib/physical-config';
import { applyPinEdit, readCst } from '../../lib/pin-planner';
import { ButtonHolds } from '../../lib/lab/button-holds';
import { behaviourKey, decimal, partById, partPins, type PartDef } from '../../lib/lab/catalog';
import { BOARD_CLOCK_HZ } from '../../lib/lab/devices';
import { effectiveSensorOpts, STIMULUS_HALF_PERIOD_MS } from '../../lib/lab/sensor-stimuli';
import {
  addPart,
  addPartAt,
  addWire,
  disconnectParts,
  duplicatePart,
  movePart,
  removeItems,
  replugWire,
  setPartProps,
  setWireColor,
  terminalOwner,
  turnPart,
} from '../../lib/lab/layout-ops';
import { defaultBench } from '../../lib/lab/bench';
import { boardNet, headerByFpga } from '../../lib/lab/pads';
import {
  BOARD_BUTTONS,
  BOARD_UART,
  LabRuntime,
  type LabLayout,
  type LabPart,
  type LabWire,
} from '../../lib/lab/runtime';
import { wireFpga, wirePins } from '../../lib/lab/wire-info';
import { AssignPopover } from './AssignForm';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { LabScene, type SceneHandle } from './LabScene';
import { Library, PartsShelf } from './Library';
import { PartProperties } from './PartProperties';
import { SidePanel } from './SidePanel';
import { NOTHING, type Selection } from './selection';
import { useLabBench, type LabSaveBindings } from './useLabBench';
import { downloadText } from '../../lib/projects';
import { projectBackup } from '../../lib/project-bench';
import { Dialog } from '../Dialog';
import { resolveConnections, toProject, type Connections } from './reference/bridge';
import { actionFor, liveOf, sceneSensorChange } from './reference/live';
import { benchLayout, wirePalette } from './reference/src/mcu/scene/layout';
import type { ContextInfo } from './reference/src/mcu/scene/stage';
import { toolInfo, type BenchTool, type ToolKind } from './reference/src/mcu/environment';
import '../virtual-board.css';
import './lab.css';
import { t } from '../../lib/i18n';

interface Props extends LabSaveBindings {
  project: Project;
  cstFile?: string;
  /** The tab is on screen: the design runs only then. */
  active: boolean;
  onChange: (project: Project) => void;
  onOpenPins: () => void;
  /** A textbook page looks at the bench: it is told the layout and the wires after every change. */
  layoutStorageKey?: string;
  onBench?: (state: { layout: LabLayout; connections: Connections }) => void;
  /** The parts the library offers; all of them when absent. */
  allowedParts?: readonly string[];
  /**
   * Only the scene: no library or side panel, as in a textbook. The parts the page offers lie on a
   * shelf at the foot of the scene, and what is selected is described in a card over it.
   */
  sceneOnly?: boolean;
}
const SPEEDS = [
  ['max', t('как можно быстрее')],
  ['100000', t('100 000 тактов/с')],
  ['1000', t('1000 тактов/с')],
  ['20', t('20 тактов/с')],
  ['2', t('2 такта/с')],
] as const;
const WIRE_COLOR_NAMES = [
  t('Оранжевый'),
  t('Зелёный'),
  t('Синий'),
  t('Фиолетовый'),
  t('Коралловый'),
  t('Жёлтый'),
  t('Бирюзовый'),
  t('Коричневый'),
];
/** About 30 redraws a second; the slack keeps every second 60 Hz frame from being skipped by jitter. */
const REDRAW_INTERVAL_MS = 1000 / 30 - 4;
const BOARD_KEYS = ['S1', 'S2'] as const;
const formatRate = (rate: number) =>
  rate >= 1e6
    ? t('{n} млн тактов/с', { n: decimal((rate / 1e6).toFixed(1)) })
    : rate >= 1e3
      ? t('{n} тыс. тактов/с', { n: Math.round(rate / 1e3) })
      : t('{n} тактов/с', { n: Math.round(rate) });
const partDef = (part: LabPart): PartDef => partById.get(part.def)!;

export function LabPanel({
  project,
  cstFile,
  active,
  onChange,
  onOpenPins,
  onBench,
  layoutStorageKey,
  ensureProjectSaved,
  onBenchSaveState,
  allowedParts,
  sceneOnly = false,
}: Props) {
  const { design, problem, loading } = useLabDesign(project, active);
  const [execution, setExecution] = useState<{
    design: LabDesign;
    cstFile?: string;
    runtime?: LabRuntime;
    error?: string;
  }>();
  const current =
    execution?.design === design && execution?.cstFile === cstFile ? execution : undefined;
  const runtime = current?.runtime ?? null;
  const runtimeError = current?.error;
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<string>('max');
  const [muted, setMuted] = useState(false);
  const [, setTick] = useState(0);
  const [rate, setRate] = useState(0);
  const [pending, setPending] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [assignError, setAssignError] = useState('');
  const [restart, setRestart] = useState(0);
  const [propertiesOf, setPropertiesOf] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    label: string;
    items: MenuItem[];
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // Phones: the library and the details are sheets over the bench, opened by hand.
  const mobile = useIsMobile();
  // On a wide screen both columns can be folded away to give the bench the room.
  const { panels, toggle: togglePanel } = useLabPanels();
  const libraryOpen = mobile || panels.library;
  const sideOpen = mobile || panels.side;
  const [toolsOpen, setToolsOpen] = useState(false);
  const [benchTools, setBenchTools] = useState<BenchTool[]>([]);
  const [stimulusTime, setStimulusTime] = useState(0);
  const [sheet, setSheet] = useState<'' | 'library' | 'details'>('');
  const [popover, setPopover] = useState('');
  const [notice, setNotice] = useState('');
  const scene = useRef<SceneHandle>(null);

  const bench = useLabBench(project, layoutStorageKey, { ensureProjectSaved, onBenchSaveState });
  const { history, persist: persistBench } = bench;
  const [backupError, setBackupError] = useState('');
  const layout = history.layout;
  const historyRef = useRef(history);
  historyRef.current = history;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const connections = useMemo(() => resolveConnections(layout), [layout]);
  const baseScenery = useMemo(() => toProject(layout, project.name), [layout, project.name]);
  const pulsingTools = benchTools.some(({ kind }) => kind === 'shaker' || kind === 'wheel');
  useEffect(() => {
    if (!active || !pulsingTools) return;
    const timer = window.setInterval(
      () => setStimulusTime((time) => (time ? 0 : STIMULUS_HALF_PERIOD_MS)),
      STIMULUS_HALF_PERIOD_MS,
    );
    return () => window.clearInterval(timer);
  }, [active, pulsingTools]);
  const sensorOpts = useMemo(() => {
    const opts = new Map<string, LabPart['opts']>();
    if (!benchTools.length) return opts;
    const placements = benchLayout(baseScenery);
    for (const part of layout.parts) {
      const placement = placements.get(part.uid);
      if (!placement) continue;
      const effective = effectiveSensorOpts(part, placement, benchTools, stimulusTime);
      if (effective !== part.opts) opts.set(part.uid, effective);
    }
    return opts;
  }, [baseScenery, layout.parts, benchTools, stimulusTime]);
  const onBenchRef = useRef(onBench);
  onBenchRef.current = onBench;
  useEffect(() => onBenchRef.current?.({ layout, connections }), [layout, connections]);

  // A different project brings its own bench.
  const projectKey = project.id ?? project.name;
  const loadedFor = useRef(projectKey);
  useEffect(() => {
    if (loadedFor.current === projectKey) return;
    loadedFor.current = projectKey;
    setBackupError('');
    setSelectedId('');
    setPending('');
    setPropertiesOf(null);
    setPopover('');
    setBenchTools([]);
    setStimulusTime(0);
  }, [projectKey, layoutStorageKey]);

  // Undo, a deleted part or a new project can leave the selection pointing at nothing.
  useEffect(() => {
    const exists = new Set([
      ...layout.parts.map((part) => part.uid),
      ...layout.wires.map((wire) => wire.id),
    ]);
    setSelectedId((value) => (exists.has(value) ? value : ''));
    setPropertiesOf((value) => (value && exists.has(value) ? value : null));
    setPending((value) =>
      value && !exists.has(terminalOwner(value)) && terminalOwner(value) !== 'board' ? '' : value,
    );
  }, [layout.parts, layout.wires]);
  const selection: Selection = useMemo(() => {
    if (layout.parts.some((part) => part.uid === selectedId))
      return { parts: [selectedId], wire: null };
    if (layout.wires.some((wire) => wire.id === selectedId)) return { parts: [], wire: selectedId };
    return NOTHING;
  }, [layout, selectedId]);

  // Only the selected constraints file participates in placement and wiring.
  const wiredProject = useMemo(() => withActiveConstraints(project, cstFile), [project, cstFile]);
  const structure = useMemo(
    () =>
      JSON.stringify([
        layout.parts.map((part) => [
          part.uid,
          part.def,
          behaviourKey(partDef(part), part.opts),
          part.mount ? [part.mount.on, part.mount.hole] : 0,
        ]),
        layout.wires.map(({ id, from, to }) => [id, from, to]),
        layout.dock,
      ]),
    [layout.parts, layout.wires, layout.dock],
  );
  useEffect(() => {
    if (!design) {
      setExecution(undefined);
      return;
    }
    try {
      setExecution({
        design,
        cstFile,
        runtime: new LabRuntime(design, wiredProject, layoutRef.current),
      });
    } catch (cause) {
      setExecution({
        design,
        cstFile,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }, [design, cstFile, wiredProject, structure, restart]);
  // Environmental effects replace only the live options and leave the saved bench intact.
  useEffect(() => {
    if (!runtime) return;
    for (const part of layout.parts) {
      const device = runtime.devices.get(part.uid);
      const opts = sensorOpts.get(part.uid) ?? part.opts;
      if (device && device.opts !== opts) device.opts = opts;
    }
    runtime.advance(0, 0);
    setTick((value) => value + 1);
  }, [runtime, layout.parts, sensorOpts]);

  // The design runs in slices of a few milliseconds between screen frames.
  useEffect(() => {
    if (!runtime || !active || !running) return;
    let frame = 0;
    let last = performance.now();
    let owed = 0;
    let counted = 0;
    let since = last;
    // The design is simulated on every frame, but the bench is redrawn at most 30 times a second.
    let drawn = last;
    const loop = (now: number) => {
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      // The real board is the ceiling: a small design must not run faster than it would.
      owed = Math.min(
        owed + (speed === 'max' ? BOARD_CLOCK_HZ : Number(speed)) * elapsed,
        BOARD_CLOCK_HZ / 10,
      );
      const cycles = Math.floor(owed);
      owed -= cycles;
      const done = runtime.advance(cycles, 7);
      counted += done;
      if (runtime.sim.settleError) {
        setRunning(false);
        setTick((value) => value + 1);
        return;
      }
      // What the time slice could not fit is dropped: the design simply runs slower.
      if (done < cycles) owed = 0;
      if (now - since > 500) {
        setRate((counted / (now - since)) * 1000);
        counted = 0;
        since = now;
      }
      if (now - drawn >= REDRAW_INTERVAL_MS) {
        drawn = now;
        setTick((value) => value + 1);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [runtime, active, running, speed]);
  const poke = useCallback(() => {
    runtime?.advance(0, 0);
    setTick((value) => value + 1);
  }, [runtime]);
  const buttonHolds = useMemo(() => new ButtonHolds(runtime), [runtime]);

  useEffect(() => {
    // A reset or rewiring replaces the runtime, and switching benches releases the inputs.
    if (buttonHolds.releaseAll()) poke();
    setMenu(null);
  }, [active, projectKey, buttonHolds, poke]);

  const pressButton = (part: string, pin: number, down: boolean) => {
    if (buttonHolds.press(part, pin, down)) poke();
  };

  const act = useCallback(
    (part: string, name: string, value?: unknown) => {
      runtime?.devices.get(part)?.act(name, value);
      // Parts keep their running state in the layout's own option objects.
      persistBench(layoutRef.current);
      poke();
    },
    [runtime, poke, persistBench],
  );

  // What the scene draws: the bench and, from the running design, the lights and controls.
  const live = liveOf(runtime, layout, sensorOpts);
  const inputKey = JSON.stringify([...live.inputs]);
  const scenery = useMemo(() => {
    return {
      ...baseScenery,
      parts: baseScenery.parts.map((part) => {
        const input = live.inputs.get(part.id);
        return input ? { ...part, ...input } : part;
      }),
    };
    // `live.inputs` is a new map each time; its content is what `inputKey` says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseScenery, inputKey]);

  // Undo and redo work wherever the focus is on this tab, except while typing text or in a window.
  useEffect(() => {
    if (!active) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.('input, textarea, select, [contenteditable], [data-dialog]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (event.code === 'KeyZ' || event.code === 'KeyY') {
          event.preventDefault();
          if (event.code === 'KeyY' || event.shiftKey) historyRef.current.redo();
          else historyRef.current.undo();
        } else if (event.code === 'KeyD' && selectedRef.current) {
          event.preventDefault();
          duplicate();
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (!selectedRef.current) return;
        event.preventDefault();
        remove();
      } else if (event.code === 'KeyR') {
        if (!selectedRef.current) return;
        event.preventDefault();
        rotate(!event.shiftKey);
      } else if (event.key === 'Enter') {
        const part = layoutRef.current.parts.find((item) => item.uid === selectedRef.current);
        if (part) setPropertiesOf(part.uid);
      } else if (event.key === 'Escape') {
        setPending('');
        setSelectedId('');
        setPopover('');
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
    // The commands read the bench through refs; they are the same on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Editing. Each command works on the selection as it is when the command runs.
  const edit = () => historyRef.current;
  const changeSensor = (id: string, opts: LabPart['opts'], key: string) => {
    edit().commit((layout) => setPartProps(layout, id, { opts }), `${id}:${key}`);
  };
  const changeTools = (tools: BenchTool[]) => {
    setStimulusTime(0);
    setBenchTools(tools);
  };
  const checkSensor = (id: string, kind: ToolKind) => {
    const placed = scene.current?.toolForSensor(kind, id);
    if (placed) changeTools([...benchTools.filter((item) => item.kind !== kind), placed]);
  };
  const rotate = (clockwise: boolean) => {
    const part = edit()
      .get()
      .parts.find((item) => item.uid === selectedRef.current);
    if (part) edit().commit(turnPart(edit().get(), part.uid, clockwise));
  };
  const remove = () => {
    const id = selectedRef.current;
    if (!id) return;
    const isPart = edit()
      .get()
      .parts.some((part) => part.uid === id);
    edit().commit(removeItems(edit().get(), isPart ? [id] : [], isPart ? null : id));
    setSelectedId('');
    scene.current?.focus();
  };
  const duplicate = () => {
    const made = duplicatePart(edit().get(), selectedRef.current);
    if (!made.uid) return;
    edit().commit(made.layout);
    setSelectedId(made.uid);
  };
  const onAdd = useCallback((id: string) => {
    if (!partById.has(id)) return;
    const made = addPart(historyRef.current.get(), id);
    historyRef.current.commit(made.layout);
    setSelectedId(made.uid);
  }, []);
  const onDrop = useCallback(
    (id: string, spot: { x: number; y: number; mount: LabPart['mount'] | null } | null) => {
      if (!partById.has(id)) return;
      if (!spot) return onAdd(id);
      const made = addPartAt(historyRef.current.get(), id, {
        x: spot.x,
        y: spot.y,
        mount: spot.mount ?? null,
      });
      historyRef.current.commit(made.layout);
      setSelectedId(made.uid);
    },
    [onAdd],
  );

  // Wiring: drag from one terminal to another, or click the two of them in turn.
  const connect = (from: string, to: string) => {
    const made = addWire(edit().get(), from, to);
    setPending('');
    if (!made.wire) return;
    edit().commit(made.layout);
    setSelectedId(made.wire.id);
    setPopover(made.wire.id);
    setAssignError('');
  };
  const onTerminal = (id: string) => {
    if (!pending) setPending(id);
    else if (pending === id) setPending('');
    else connect(pending, id);
  };

  // Context menus.
  const holdButtonItem = (part: string, pin: number): MenuItem => ({
    label: t(buttonHolds.isLatched(part, pin) ? 'Отпустить кнопку' : 'Удерживать кнопку'),
    disabled: !buttonHolds.canHold(part),
    onSelect: () => {
      if (buttonHolds.toggleLatch(part, pin)) poke();
    },
  });

  function openMenu(target: ContextInfo['target'], x: number, y: number) {
    let label = t('Стол');
    let items: MenuItem[];
    if (target?.type === 'board-key') {
      label = t(target.id === 'S1' ? 'Кнопка S1' : 'Кнопка S2');
      items = [holdButtonItem(BOARD_BUTTONS, BOARD_KEYS.indexOf(target.id))];
    } else if (target?.type === 'tool') {
      const tool = benchTools.find((item) => item.id === target.id);
      if (!tool) return;
      label = t(toolInfo[tool.kind].name);
      items = [];
      if (tool.kind === 'hand')
        items.push({
          label: t(tool.palmDown ? 'Повернуть ладонь вперёд' : 'Повернуть ладонь вниз'),
          onSelect: () =>
            setBenchTools((items) =>
              items.map((item) =>
                item.id === tool.id ? { ...item, palmDown: !item.palmDown } : item,
              ),
            ),
        });
      items.push({
        label: t('Убрать воздействие'),
        onSelect: () => setBenchTools((items) => items.filter((item) => item.id !== tool.id)),
      });
    } else if (target?.type === 'part') {
      const part = edit()
        .get()
        .parts.find((item) => item.uid === target.id);
      if (!part) return;
      setSelectedId(part.uid);
      label = part.label || partDef(part).title;
      const wired = edit()
        .get()
        .wires.some(
          (wire) => terminalOwner(wire.from) === part.uid || terminalOwner(wire.to) === part.uid,
        );
      items = [
        ...(buttonHolds.canHold(part.uid) ? [holdButtonItem(part.uid, 0)] : []),
        { label: t('Свойства…'), shortcut: 'Enter', onSelect: () => setPropertiesOf(part.uid) },
        { kind: 'separator' },
        { label: t('Повернуть по часовой'), shortcut: 'R', onSelect: () => rotate(true) },
        {
          label: t('Повернуть против часовой'),
          shortcut: 'Shift+R',
          onSelect: () => rotate(false),
        },
        { label: t('Дублировать'), shortcut: 'Ctrl+D', onSelect: duplicate },
        {
          label: t('Отключить провода'),
          disabled: !wired,
          onSelect: () => edit().commit(disconnectParts(edit().get(), [part.uid])),
        },
        { kind: 'separator' },
        { label: t('Удалить'), shortcut: 'Delete', danger: true, onSelect: remove },
      ];
    } else if (target?.type === 'wire') {
      const wire = edit()
        .get()
        .wires.find((item) => item.id === target.id);
      if (!wire) return;
      setSelectedId(wire.id);
      label = t('Провод');
      items = [
        {
          kind: 'colors',
          label: t('Цвет провода'),
          value: wire.color,
          colors: wirePalette.map((value, index) => ({ value, label: WIRE_COLOR_NAMES[index] })),
          onSelect: (color) => edit().commit(setWireColor(edit().get(), wire.id, color)),
        },
        { kind: 'separator' },
        { label: t('Удалить'), shortcut: 'Delete', danger: true, onSelect: remove },
      ];
    } else {
      items = [
        ...(target?.type === 'board'
          ? ([{ label: t('Открыть в «Выводах»'), onSelect: onOpenPins }] as MenuItem[])
          : []),
        { label: t('Показать всё'), shortcut: '0', onSelect: () => scene.current?.fit() },
        {
          label: t('Убрать всё со стола'),
          danger: true,
          disabled: !edit().get().parts.length,
          onSelect: () => setConfirmClear(true),
        },
      ];
    }
    setMenu({ x, y, label, items });
  }

  const selectedWire = selection.wire
    ? layout.wires.find((wire) => wire.id === selection.wire)
    : undefined;
  const terminal = runtime?.devices.get(BOARD_UART);
  const boardTime = runtime ? runtime.sim.cycle / BOARD_CLOCK_HZ : 0;
  // A design that stands still is not ticked, so it runs as fast as the board itself.
  const atBoardSpeed = rate >= BOARD_CLOCK_HZ * 0.9;
  const pendingText = pending
    ? t('Выбран вывод {pin}. Теперь нажмите второй вывод.', {
        pin: boardNet(pending)
          .replace('board:', `${t('платы')} `)
          .replace(/^(\w+):/, '$1, '),
      })
    : '';

  const selectedFpga = selectedWire ? wireFpga(connections, selectedWire) : undefined;
  // Signals that could go on the pad of the selected wire: right direction, not placed yet.
  const freeSignals = useMemo(() => {
    if (!design || !selectedWire) return [];
    const joined = wirePins(connections, selectedWire)[0];
    const owner = joined && layout.parts.find((part) => part.uid === joined.part);
    const direction = owner
      ? partPins(partDef(owner), owner.opts).find((pin) => pin[0] === joined.pin)?.[2]
      : undefined;
    if (!direction) return [];
    const placed = new Set(
      readCst(wiredProject)
        .filter((item) => item.kind === 'IO_LOC')
        .map((item) => item.signal),
    );
    return design.ports
      .filter((port) =>
        direction === 'in' ? port.direction !== 'input' : port.direction !== 'output',
      )
      .flatMap((port) =>
        port.bits.map((_, bit) =>
          port.bits.length === 1 && !port.offset
            ? port.name
            : `${port.name}[${port.offset + (port.upto ? port.bits.length - 1 - bit : bit)}]`,
        ),
      )
      .filter((name) => !placed.has(name));
  }, [design, selectedWire, connections, layout, wiredProject]);
  function assign(signal: string, wire: LabWire) {
    const fpga = wireFpga(connections, wire);
    if (!design || !signal || fpga === undefined) return;
    const file = wiredProject.files.find((item) => item.name.endsWith('.cst'))?.name;
    if (!file) {
      setAssignError(t('В проекте нет файла .cst. Создайте его во вкладке «Выводы».'));
      return;
    }
    try {
      const signals = design.ports.flatMap((port) =>
        port.bits.map((_, bit) => ({
          name:
            port.bits.length === 1 && !port.offset
              ? port.name
              : `${port.name}[${port.offset + (port.upto ? port.bits.length - 1 - bit : bit)}]`,
          direction: port.direction,
        })),
      );
      const edited = applyPinEdit(wiredProject, signals, { signal, pin: fpga, file, pull: 'NONE' });
      onChange(mergeConstraints(project, edited));
      setAssignError('');
    } catch (cause) {
      setAssignError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  const propertiesPart = propertiesOf
    ? layout.parts.find((part) => part.uid === propertiesOf)
    : undefined;
  const propertiesWires = useMemo(
    () => connections.wires.filter((wire) => wire.part === propertiesOf),
    [connections, propertiesOf],
  );
  const changeProperties = useCallback(
    (change: { opts?: Record<string, unknown>; label?: string }, key: string) =>
      historyRef.current.commit(
        (value) => setPartProps(value, propertiesOf!, change),
        `${propertiesOf}:${key}`,
      ),
    [propertiesOf],
  );
  const removeFromProperties = useCallback(() => {
    historyRef.current.commit((value) => removeItems(value, [propertiesOf!], null));
    setPropertiesOf(null);
    setSelectedId('');
    setTimeout(() => scene.current?.focus(), 0);
  }, [propertiesOf]);
  const closeProperties = useCallback(() => setPropertiesOf(null), []);

  const showPopover =
    selectedWire &&
    popover === selectedWire.id &&
    runtime &&
    runtime.wireState(selectedWire.id) === 'unassigned' &&
    selectedFpga !== undefined &&
    !headerByFpga.get(selectedFpga)?.rail &&
    !runtime.targets.has(selectedFpga);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((value) => (value === text ? '' : value)), 6000);
  }, []);

  if (bench.state === 'loading') return <p role="status">{t('Открываем стол лаборатории…')}</p>;

  return (
    <section className="lab-workspace" aria-label={t('Лаборатория')}>
      {(bench.state === 'error' || bench.state === 'conflict') && (
        <div className="lab-error" role="alert">
          {bench.state === 'conflict'
            ? t('Стол лаборатории изменён или удалён в другой вкладке.')
            : t('Не удалось сохранить или открыть стол лаборатории.')}{' '}
          {bench.state === 'error' && (
            <button type="button" className="lab-mini" onClick={bench.retry}>
              {t('Повторить сохранение или загрузку стола')}
            </button>
          )}
          {!layoutStorageKey && (
            <button
              type="button"
              className="lab-mini"
              onClick={() => {
                setBackupError('');
                void projectBackup(project)
                  .then((backup) =>
                    downloadText(`${project.name}-lab-backup.json`, JSON.stringify(backup)),
                  )
                  .catch(() => setBackupError(t('Не удалось скачать копию проекта.')));
              }}
            >
              {t('Скачать черновик проекта')}
            </button>
          )}
          {bench.state === 'conflict' && (
            <button type="button" className="lab-mini" onClick={() => void bench.reload()}>
              {t('Отбросить черновик и открыть сохранённый стол')}
            </button>
          )}
          {backupError && <span>{backupError}</span>}
        </div>
      )}
      {layout.parts.some((part) => part.checkMount) && (
        <div className="lab-error" role="alert">
          {t('Проверь подключение регистра 74HC595.')}
        </div>
      )}
      <header
        className={`lab-toolbar ${toolsOpen ? 'more-open' : ''}`}
        role="toolbar"
        aria-label={t('Инструменты лаборатории')}
      >
        <div className="lab-run-controls" role="group" aria-label={t('Ход времени')}>
          <div className="lab-run">
            <button
              type="button"
              className="button primary"
              disabled={!runtime}
              aria-label={running ? t('Пауза') : t('Пуск')}
              onClick={() => setRunning((value) => !value)}
            >
              {running ? <Pause size={15} /> : <Play size={15} />}
              <span className="lbl">{running ? t('Пауза') : t('Пуск')}</span>
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={!runtime || running}
              aria-label={t('Такт')}
              title={t('Один такт')}
              onClick={() => {
                runtime?.advance(1, Infinity);
                setTick((value) => value + 1);
              }}
            >
              <StepForward size={15} />
              <span className="lbl">{t('Такт')}</span>
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={!runtime}
              aria-label={t('Сброс')}
              title={t('Начать сначала, как после включения питания')}
              onClick={() => setRestart((value) => value + 1)}
            >
              <RotateCcw size={15} />
              <span className="lbl">{t('Сброс')}</span>
            </button>
          </div>
          <label className="lab-speed">
            <span>{t('Скорость')}</span>
            <select
              value={speed}
              aria-label={t('Скорость')}
              onChange={(event) => setSpeed(event.target.value)}
            >
              {SPEEDS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="lab-tools lab-keys" role="group" aria-label={t('Кнопки платы')}>
          {BOARD_KEYS.map((name, pin) => (
            <button
              key={name}
              type="button"
              className="button subtle"
              disabled={!runtime}
              aria-pressed={!!live.boardKeys[pin]}
              title={t('ЛКМ нажимает {name}. ПКМ открывает меню удержания.', { name })}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                pressButton(BOARD_BUTTONS, pin, true);
              }}
              onPointerUp={() => pressButton(BOARD_BUTTONS, pin, false)}
              onLostPointerCapture={() => pressButton(BOARD_BUTTONS, pin, false)}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu({ type: 'board-key', id: name }, event.clientX, event.clientY);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="lab-tools" role="group" aria-label={t('Правка стола')}>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Отменить')}
            title={t('Отменить (Ctrl+Z)')}
            disabled={!history.canUndo}
            onClick={history.undo}
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Повторить')}
            title={t('Повторить (Ctrl+Shift+Z)')}
            disabled={!history.canRedo}
            onClick={history.redo}
          >
            <Redo2 size={17} />
          </button>
        </div>
        {mobile && (
          <>
            <button
              type="button"
              className="icon-button lab-more"
              aria-label={t('Ещё')}
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((value) => !value)}
            >
              <MoreHorizontal size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="button subtle lab-fit"
              title={t('Показать весь стол (клавиша 0)')}
              onClick={() => scene.current?.fit()}
            >
              <Maximize2 size={15} />
              {t('Показать всё')}
            </button>
          </>
        )}
        <div className="lab-toolbar-end">
          <div className="lab-clock">
            <p
              className="lab-status"
              role="status"
              title={
                runtime && running
                  ? atBoardSpeed
                    ? t(
                        'Схема считается на {rate}, как на настоящей плате: время на плате идёт вровень с часами.',
                        { rate: formatRate(rate) },
                      )
                    : t(
                        'Схема считается на {rate}. Настоящая плата делает {real} млн тактов в секунду: браузер столько не успевает, поэтому время на плате идёт медленнее часов.',
                        { rate: formatRate(rate), real: Math.round(BOARD_CLOCK_HZ / 1e6) },
                      )
                  : undefined
              }
            >
              {loading && !runtime ? (
                t('Готовим схему…')
              ) : runtime ? (
                <>
                  {!runtime.hasClock && <small>{t('Такта на выводе 4 нет')}</small>}
                  <span>
                    {t('Время на плате:')}{' '}
                    <b>
                      {boardTime >= 1
                        ? t('{n} с', { n: decimal(boardTime.toFixed(2)) })
                        : t('{n} мс', { n: (boardTime * 1000).toFixed(0) })}
                    </b>
                  </span>
                </>
              ) : null}
            </p>
            <button
              type="button"
              className="icon-button"
              aria-label={muted ? t('Включить звук') : t('Выключить звук')}
              title={muted ? t('Включить звук') : t('Выключить звук')}
              onClick={() => setMuted((value) => !value)}
            >
              {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
          </div>
          {!mobile && !sceneOnly && (
            <div className="lab-tools lab-panels" role="group" aria-label={t('Панели лаборатории')}>
              <button
                type="button"
                className="icon-button"
                aria-pressed={panels.library}
                aria-label={t('Список деталей')}
                title={t('Показать или скрыть список деталей')}
                onClick={() => togglePanel('library')}
              >
                <Package size={17} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-pressed={panels.side}
                aria-label={t('Панель выбора')}
                title={t('Показать или скрыть панель выбора')}
                onClick={() => togglePanel('side')}
              >
                <PanelRight size={17} />
              </button>
            </div>
          )}
        </div>
      </header>
      {runtime?.wiringConflict && (
        <div className="lab-problem" role="alert">
          {t('Конфликт уровней на проводах. Проверьте соединения, выделенные красным.')}
        </div>
      )}
      {(problem || runtimeError || runtime?.sim.settleError) && (
        <div className="lab-problem" role="alert">
          <strong>{t('Схема не запущена.')}</strong>{' '}
          {problem?.error ?? (runtimeError || runtime?.sim.settleError)}
          {problem?.diagnostics
            .filter((item) => item.severity === 'error' && item.message !== problem.error)
            .slice(0, 3)
            .map((item, index) => (
              <span key={index}>
                {item.file ? `${item.file}:${item.line}: ` : ''}
                {item.message}
              </span>
            ))}
        </div>
      )}
      {(pending || notice) && (
        <div className="lab-pending" role="status">
          {pending ? pendingText : notice}
          <button
            type="button"
            className="lab-mini"
            onClick={() => (pending ? setPending('') : setNotice(''))}
          >
            {pending ? t('Отмена') : t('Закрыть')}
          </button>
        </div>
      )}
      <div
        className={'lab-columns' + (sceneOnly ? ' scene-only' : '')}
        data-sheet={mobile ? sheet || undefined : undefined}
        data-panels={
          mobile || sceneOnly
            ? undefined
            : [panels.library && 'library', panels.side && 'side'].filter(Boolean).join(' ') ||
              undefined
        }
      >
        {sceneOnly || !libraryOpen ? null : (
          <Library
            onAdd={(id) => {
              onAdd(id);
              if (mobile) setSheet(partById.get(id)?.group === 'Датчики' ? 'details' : '');
            }}
            allowed={allowedParts}
          />
        )}
        <LabScene
          handle={scene}
          project={scenery}
          frame={live.frame}
          solution={live.solution}
          boardLeds={live.boardLeds}
          boardKeys={live.boardKeys}
          tools={benchTools}
          onTools={changeTools}
          onToolMove={(id, x, z) =>
            setBenchTools((items) =>
              items.map((tool) => (tool.id === id ? { ...tool, x, z } : tool)),
            )
          }
          onToolPose={(id, pose) =>
            setBenchTools((items) =>
              items.map((tool) => (tool.id === id ? { ...tool, ...pose } : tool)),
            )
          }
          selected={selectedId}
          pending={pending}
          select={(id) => {
            setSelectedId(id);
            setAssignError('');
            if (!id) setPopover('');
          }}
          terminal={onTerminal}
          connect={connect}
          replug={(wire, end, to) => edit().commit(replugWire(edit().get(), wire, end, to))}
          move={(id, x, y, mount) => {
            edit().commit(movePart(edit().get(), id, x, y, mount));
            setSelectedId(id);
          }}
          context={(info) => openMenu(info.target, info.x, info.y)}
          value={(id, value, index) => {
            if (buttonHolds.canHold(id)) {
              pressButton(id, 0, value > 0);
              return;
            }
            const part = layoutRef.current.parts.find((item) => item.uid === id);
            if (!part) return;
            const change = sceneSensorChange(part, value, index);
            if (change) {
              changeSensor(id, change, Object.keys(change)[0]!);
              return;
            }
            const device = runtime?.devices.get(id);
            if (!device) return;
            for (const [name, argument] of actionFor(part, device, value))
              device.act(name, argument);
            persistBench(layoutRef.current);
            poke();
          }}
          cancel={() => setPending('')}
          notice={showNotice}
          boardKey={(id, down) => pressButton(BOARD_BUTTONS, BOARD_KEYS.indexOf(id), down)}
          drop={onDrop}
        >
          {showPopover && (
            <AssignPopover
              fpga={selectedFpga}
              signals={freeSignals}
              label={t('Сигнал для контакта')}
              empty={t(
                'В схеме нет подходящих свободных сигналов. Добавьте порт в верхний модуль.',
              )}
              error={assignError}
              onAssign={(signal) => assign(signal, selectedWire)}
              onClose={() => setPopover('')}
            />
          )}
        </LabScene>
        {mobile && !sceneOnly && (
          <div className="lab-fabs">
            <button
              type="button"
              className="lab-fab primary"
              aria-expanded={sheet === 'library'}
              onClick={() => setSheet(sheet === 'library' ? '' : 'library')}
            >
              {sheet === 'library' ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Plus size={18} aria-hidden="true" />
              )}
              {sheet === 'library' ? t('Закрыть') : t('Деталь')}
            </button>
            <button
              type="button"
              className={'lab-fab icon' + (selectedId ? ' marked' : '')}
              aria-label={sheet === 'details' ? t('Закрыть') : t('Детали стола')}
              aria-expanded={sheet === 'details'}
              onClick={() => setSheet(sheet === 'details' ? '' : 'details')}
            >
              {sheet === 'details' ? (
                <X size={20} aria-hidden="true" />
              ) : (
                <Info size={20} aria-hidden="true" />
              )}
            </button>
          </div>
        )}
        {sceneOnly && allowedParts ? (
          <PartsShelf parts={allowedParts.filter((id) => id !== 'breadboard')} onAdd={onAdd} />
        ) : null}
        {(sceneOnly && !selectedId) || !sideOpen ? null : (
          <SidePanel
            layout={layout}
            connections={connections}
            selection={selection}
            runtime={runtime}
            freeSignals={freeSignals}
            assignError={assignError}
            terminal={terminal}
            actTerminal={(name, value) => act(BOARD_UART, name, value)}
            sensorOpts={sensorOpts}
            onSensorChange={(id, key, value) => changeSensor(id, { [key]: value }, key)}
            onSensorCheck={checkSensor}
            actPart={act}
            onAssign={assign}
            onOpenPins={onOpenPins}
            onOpenProperties={setPropertiesOf}
            onRotate={() => rotate(true)}
            onRemove={remove}
            onClear={() => setConfirmClear(true)}
            partDef={partDef}
          />
        )}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.label}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
      {propertiesPart && (
        <PartProperties
          part={propertiesPart}
          def={partDef(propertiesPart)}
          wires={propertiesWires}
          targets={runtime?.targets}
          onChange={changeProperties}
          onRemove={removeFromProperties}
          onClose={closeProperties}
        />
      )}
      {confirmClear && (
        <Dialog
          title={t('Убрать всё со стола?')}
          className="dialog lab-confirm"
          onClose={() => setConfirmClear(false)}
        >
          <p>
            {t(
              'Со стола исчезнут все детали и провода ({parts} деталей, {wires} проводов). Это можно отменить кнопкой «Отменить».',
              { parts: layout.parts.length, wires: layout.wires.length },
            )}
          </p>
          <div className="dialog-actions">
            <button type="button" className="button subtle" onClick={() => setConfirmClear(false)}>
              {t('Отмена')}
            </button>
            <button
              type="button"
              className="button stop"
              onClick={() => {
                history.commit(defaultBench());
                setSelectedId('');
                setConfirmClear(false);
                changeTools([]);
              }}
            >
              {t('Убрать всё')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
