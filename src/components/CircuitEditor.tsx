import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  Code2,
  Copy,
  Ellipsis,
  FlipHorizontal2,
  Hand,
  HelpCircle,
  PanelLeft,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  LayoutTemplate,
  Maximize,
  Minus,
  Play,
  Plus,
  Redo2,
  RotateCw,
  Scissors,
  ClipboardPaste,
  Search,
  SquareDashedMousePointer,
  StepForward,
  Trash2,
  Undo2,
  Zap,
} from 'lucide-react';
import type { Project, SourceFile } from '../../shared/types';
import {
  blocks,
  boardClockTitle,
  circuitPins,
  circuitProblems,
  compileCircuit,
  connectCircuit,
  newLibraryNode,
  parseCircuit,
  removeCircuitNodes,
  resolveSource,
  type CircuitDocument,
  type CircuitIssue,
  type CircuitNode,
  type Endpoint,
} from '../../shared/schematic';
import {
  alignNodes,
  isClipboardText,
  limitedTranslation,
  moveNodes,
  pasteSelection,
  rotateNodes,
  serializeSelection,
  updateNode,
  type AlignMode,
} from '../../shared/circuit-edit';
import {
  previewChangeSpeed,
  previewClockSources,
  previewDriveInput,
  previewInit,
  previewSettle,
  previewStep,
  type PreviewState,
} from '../../shared/circuit-eval';
import { circuitExamplesFor } from '../../shared/circuit-examples';
import {
  circuitGeometry,
  docBounds,
  endpointPoint,
  pathOf,
  routeCircuitWires,
  routeWire,
  snap,
  GRID,
  type Point,
} from '../lib/circuit-geometry';
import { fullCheck, quickCheck, type ConnectCheck } from '../lib/circuit-connect';
import { syncBoardConstraints, type BoardSync } from '../lib/circuit-board';
import { canvasPoint, zoomCanvas, type CanvasView, type CanvasBounds } from '../lib/canvas-view';
import {
  centerOf,
  fitCircuit,
  fits,
  freePosition,
  libraryPosition,
  nearestPin,
  nodeBox,
  visibleWorld,
  wireLabelPosition,
} from '../lib/circuit-placement';
import { attachPinch } from '../lib/pinch';
import { attachCircuitNavigation } from '../lib/circuit-navigation';
import { useIsMobile } from '../hooks/useIsMobile';
import { CircuitSymbol, type SymbolStyle } from './CircuitSymbol';
import { localStore, STORAGE_KEYS } from '../lib/storage';
import { CircuitPalette } from './CircuitPalette';
import { CircuitProperties } from './CircuitProperties';
import './circuit-editor.css';
import { bitsLabel, countLabel, t } from '../lib/i18n';
import { stripSchemaPrefix } from '../../shared/circuit-util';

type Selection = { nodes: string[]; wires: string[] };
const noSelection: Selection = { nodes: [], wires: [] };
function boardNotice(sync: { assigned: string[]; problems: string[] }) {
  const more = (list: string[], limit: number) =>
    list.length > limit
      ? t('{v1} и ещё {v2}', { v1: list.slice(0, limit).join('; '), v2: list.length - limit })
      : list.join('; ');
  return [
    sync.assigned.length ? t('Выводы платы назначены: {v1}.', { v1: more(sync.assigned, 4) }) : '',
    sync.problems.length
      ? t('Выводы платы не назначены ({length}): {v2}', {
          length: sync.problems.length,
          v2: more(sync.problems, 1),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}
const kindTitle = (node: CircuitNode, board: Project['board']) =>
  node.kind === 'clock27' ? boardClockTitle(board) : blocks[node.kind].title;
// Matches the inspector width, outer inset and gap in circuit-editor.css.
const inspectorGutter = 270 + 10 + 8;
const minDrawingWidth = 320;

const shortcuts: [string, string][] = [
  [t('Alt + перетаскивание'), t('Переместить без привязки к сетке')],
  [t('Перетащить от контакта'), t('Провести провод; цель подсвечивается')],
  [t('Щелчок на выход, затем на вход'), t('Соединить без перетаскивания')],
  [t('Shift + щелчок'), t('Добавить к выделению или убрать')],
  [t('Shift + перетаскивание по фону'), t('Выделить несколько элементов')],
  ['Ctrl + A', t('Выделить всё')],
  ['Ctrl + C / X / V', t('Копировать, вырезать, вставить (в том числе в другой проект)')],
  ['Ctrl + D', t('Дублировать')],
  ['Delete', t('Удалить выделенное')],
  ['R', t('Повернуть на 90°')],
  ['Shift + M', t('Отразить по горизонтали')],
  [t('Стрелки'), t('Сдвинуть выделенное на шаг сетки (Shift — на 5 шагов)')],
  [t('F2 или двойной щелчок'), t('Переименовать элемент')],
  ['Ctrl + F', t('Найти элемент по имени')],
  ['F', t('Показать всю схему; Z — приблизить к выделению')],
  ['+ / −', t('Масштаб; колесо мыши — масштаб к курсору')],
  [t('Перетаскивание по фону или WASD'), t('Двигать полотно (M тоже ведёт вправо)')],
  [t('Пробел + мышь или средняя кнопка'), t('Двигать полотно даже за элемент')],
  ['Ctrl + Z / Ctrl + Y', t('Отменить и повторить')],
  ['Esc', t('Отменить действие или снять выделение')],
  [t('? или F1'), t('Эта подсказка')],
];

interface NodeViewProps {
  node: CircuitNode;
  board: Project['board'];
  selected: boolean;
  related: boolean;
  level: 'error' | 'warning' | null;
  badPins: string[];
  connectedPins: string[];
  pendingPin: string | null;
  targets: Record<string, 'ok' | 'bad'> | null;
  live: Record<string, bigint | null> | null;
  symbolStyle: SymbolStyle;
  api: NodeApi;
}
interface NodeApi {
  nodePointerDown(event: ReactPointerEvent, node: CircuitNode): void;
  nodeKeyDown(event: ReactKeyboardEvent, node: CircuitNode): void;
  nodeDoubleClick(node: CircuitNode): void;
  pinPointerDown(event: ReactPointerEvent, node: CircuitNode, pin: string): void;
  pinKeyDown(event: ReactKeyboardEvent, node: CircuitNode, pin: string): void;
  nodeContext(event: React.MouseEvent, node: CircuitNode): void;
}
const formatValue = (value: bigint | null | undefined, width: number) =>
  value === null || value === undefined
    ? '?'
    : width === 1
      ? value.toString()
      : width <= 4
        ? value.toString(2).padStart(width, '0')
        : `0x${value.toString(16).toUpperCase()}`;

const NodeView = memo(function NodeView({
  node,
  board,
  selected,
  related,
  level,
  badPins,
  connectedPins,
  pendingPin,
  targets,
  live,
  symbolStyle,
  api,
}: NodeViewProps) {
  const geo = circuitGeometry(node),
    def = blocks[node.kind];
  const inputPin = geo.pins.find((pin) => pin.direction === 'input');
  const lit = live && node.kind === 'led' && live[inputPin?.name ?? ''] === 1n;
  const bank = live && node.kind === 'ledbank' ? live.A : undefined;
  const inputValue = live && def.port?.direction === 'input' ? live.Y : undefined;
  return (
    <g
      className={`circuit-node ${selected ? 'selected' : ''} ${related ? 'related' : ''} ${level ? `has-${level}` : ''} ${node.kind === 'note' ? 'is-note' : ''}`}
      transform={`translate(${node.x} ${node.y})`}
      data-node={node.id}
    >
      <g
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={t('Элемент {name}: {v2}{v3}', {
          name: node.name,
          v2: kindTitle(node, board),
          v3: level === 'error' ? t(', есть ошибка') : '',
        })}
        onPointerDown={(event) => api.nodePointerDown(event, node)}
        onDoubleClick={() => api.nodeDoubleClick(node)}
        onContextMenu={(event) => api.nodeContext(event, node)}
        onKeyDown={(event) => api.nodeKeyDown(event, node)}
      >
        <rect
          className="circuit-node-selection"
          x={-10}
          y={node.kind === 'note' ? -6 : -24}
          width={geo.width + 20}
          height={geo.height + (node.kind === 'note' ? 12 : 40)}
          rx={8}
        />
        <CircuitSymbol
          node={node}
          board={board}
          hideDetail={bank !== undefined}
          style={symbolStyle}
        />
        {lit && <circle className="led-lit" cx={geo.width - 24} cy={geo.height / 2} r={9} />}
        {bank !== undefined &&
          Array.from({ length: 6 }, (_, bit) => (
            <circle
              key={bit}
              className={
                bank !== null && ((bank >> BigInt(bit)) & 1n) === 1n ? 'led-lit' : 'led-off'
              }
              cx={14 + bit * 15}
              cy={geo.height / 2 + 10}
              r={5}
            />
          ))}
        {inputValue !== undefined && (
          <text className="live-badge" x={geo.width / 2} y={geo.height + 15} textAnchor="middle">
            {formatValue(inputValue, circuitPins(node)[0].width)}
          </text>
        )}
        {level && (
          <g className={`node-marker ${level}`} transform={`translate(${geo.width + 6} -16)`}>
            <circle r={9} />
            <text textAnchor="middle" y={4}>
              {level === 'error' ? '!' : '?'}
            </text>
          </g>
        )}
      </g>
      {geo.pins.map((pin) => {
        const key = `${node.id}.${pin.name}`,
          state = targets?.[key],
          connected = connectedPins.includes(pin.name);
        return (
          <g
            key={pin.name}
            role="button"
            tabIndex={0}
            aria-label={`${node.name}.${pin.name}: ${pin.direction === 'input' ? t('вход') : t('выход')}, ${bitsLabel(pin.width)}${pin.hint ? `, ${pin.hint}` : ''}${badPins.includes(pin.name) ? t(', не соединён') : ''}`}
            aria-pressed={pendingPin === pin.name}
            data-pin={key}
            className={`circuit-terminal ${pin.direction} ${connected ? 'connected' : ''} ${badPins.includes(pin.name) ? 'problem' : ''} ${state ? `target-${state}` : ''} ${pendingPin === pin.name ? 'pending' : ''}`}
            onPointerDown={(event) => api.pinPointerDown(event, node, pin.name)}
            onKeyDown={(event) => api.pinKeyDown(event, node, pin.name)}
          >
            <circle className="circuit-terminal-hit" cx={pin.x} cy={pin.y} r={11} />
            {pin.width > 1 ? (
              <rect className="pin-bus" x={pin.x - 5} y={pin.y - 5} width={10} height={10} />
            ) : (
              <circle className="pin-bit" cx={pin.x} cy={pin.y} r={4} />
            )}
            {pin.width > 1 && (
              <text
                className="pin-width"
                x={pin.x + pin.dx * 12 - (pin.dy ? 10 : 0)}
                y={pin.y + pin.dy * 12 - (pin.dy < 0 ? 3 : 0) + (pin.dx ? -7 : 0)}
                textAnchor={pin.dx > 0 ? 'start' : pin.dx < 0 ? 'end' : 'middle'}
                aria-hidden="true"
              >
                {pin.width}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
});

interface WireViewProps {
  id: string;
  d: string;
  bus: boolean;
  selected: boolean;
  bad: boolean;
  related: boolean;
  live: 'high' | 'low' | 'unknown' | 'bus' | null;
  label: string;
  labelAt: Point | null;
  title: string;
  onPointerDown(event: ReactPointerEvent, id: string): void;
  onKeyDown(event: ReactKeyboardEvent, id: string): void;
}
const WireView = memo(function WireView(props: WireViewProps) {
  const { id, d, bus, selected, bad, live, label, labelAt } = props;
  return (
    <g
      className={`circuit-wire ${bus ? 'bus' : ''} ${selected ? 'selected' : ''} ${bad ? 'bad' : ''} ${props.related ? 'related' : ''} ${live ? `live-${live}` : ''}`}
      role="button"
      tabIndex={0}
      aria-label={props.title}
      aria-pressed={selected}
      onPointerDown={(event) => props.onPointerDown(event, id)}
      onKeyDown={(event) => props.onKeyDown(event, id)}
    >
      <path className="circuit-wire-hit" d={d} />
      <path className="circuit-wire-gap" d={d} />
      <path className="circuit-wire-line" d={d} />
      {label && <title>{label}</title>}
      {label && labelAt && (
        <g
          className="wire-label"
          transform={`translate(${labelAt.x} ${labelAt.y})`}
          aria-hidden="true"
        >
          <rect x={-label.length * 4 - 3} y={-8} width={label.length * 8 + 6} height={16} rx={3} />
          <text textAnchor="middle" y={4}>
            {label}
          </text>
        </g>
      )}
    </g>
  );
});

type HistoryEntry = {
  content: string;
  selection: Selection;
  constraints?: BoardSync['constraints'];
};
type Gesture = {
  pointer: number;
  owner: Element;
  startClient: Point;
  moved: boolean;
  threshold: number;
} & (
  | {
      type: 'move';
      id: string;
      ids: string[];
      nodes: CircuitNode[];
      toggle: boolean;
      wasSelected: boolean;
      click?: () => void;
      release?: () => void;
    }
  | { type: 'place'; node: CircuitNode }
  | { type: 'band'; start: Point; additive: boolean }
  | { type: 'pan'; origin: CanvasView; clearOnClick: boolean }
  | { type: 'wire'; from: Endpoint; replace?: string }
);

const clientPoint = (event: ReactPointerEvent) => ({ x: event.clientX, y: event.clientY });

function startGesture(event: ReactPointerEvent, owner: Element = event.currentTarget) {
  owner.setPointerCapture(event.pointerId);
  return {
    pointer: event.pointerId,
    owner,
    startClient: clientPoint(event),
    moved: false,
    threshold: event.pointerType === 'touch' ? 6 : 3,
  };
}

function dragged(current: Gesture, event: ReactPointerEvent) {
  if (
    Math.hypot(event.clientX - current.startClient.x, event.clientY - current.startClient.y) >=
    current.threshold
  )
    current.moved = true;
  return current.moved;
}

interface MenuState {
  x: number;
  y: number;
}

interface PanelState {
  palette: boolean;
  inspector: 'auto' | 'open' | 'closed';
}

export function CircuitEditor({
  project,
  source,
  constraintsFile,
  busy,
  onChange,
  onPins,
}: {
  project: Project;
  source: SourceFile;
  constraintsFile?: string;
  busy: boolean;
  onChange: (project: Project) => void;
  onPins: (signal: string) => void;
}) {
  const parsed = useMemo(() => {
    try {
      return { doc: parseCircuit(source.content), error: '' };
    } catch (cause) {
      return {
        doc: { format: 'yosis-schematic', version: 2, nodes: [], wires: [] } as CircuitDocument,
        error: cause instanceof Error ? cause.message : t('Не удалось прочитать схему.'),
      };
    }
  }, [source.content]);
  const doc = parsed.doc;
  const mobile = useIsMobile();
  const [selection, setSelection] = useState<Selection>(noSelection),
    [pending, setPending] = useState<Endpoint | null>(null),
    [message, setMessage] = useState(''),
    [notice, setNotice] = useState(''),
    [code, setCode] = useState(false),
    [help, setHelp] = useState(false),
    [gallery, setGallery] = useState(false),
    [moreTools, setMoreTools] = useState(false),
    [menu, setMenu] = useState<MenuState | null>(null),
    [tool, setTool] = useState<'pointer' | 'select' | 'hand'>('pointer'),
    desktopPanels = useState<PanelState>({ palette: true, inspector: 'auto' }),
    mobileSheets = useState<PanelState>({ palette: false, inspector: 'auto' }),
    [find, setFind] = useState(''),
    [rename, setRename] = useState<{ id: string; field: 'name' | 'text'; value: string } | null>(
      null,
    ),
    [view, setView] = useState<CanvasView>({ x: 40, y: 60, scale: 1 }),
    [size, setSize] = useState({ width: 0, height: 0 });
  // A narrow window can show only one sheet. Keep the desktop layout for when it expands.
  const [panels, setPanels] = mobile ? mobileSheets : desktopPanels;
  const inspectorId = useId();
  const toolbarToolsId = useId();
  const toolbarLayout =
    mobile || size.width < 700 ? 'narrow' : size.width < 1200 ? 'compact' : 'wide';
  const inspectorOpen = panels.inspector === 'open';
  function toggleInspector() {
    setPanels((previous) => ({
      palette: mobile ? false : previous.palette,
      inspector: previous.inspector === 'open' ? 'closed' : 'open',
    }));
    svgRef.current?.focus({ preventScroll: true });
  }
  const [history, setHistory] = useState<{ undo: HistoryEntry[]; redo: HistoryEntry[] }>({
    undo: [],
    redo: [],
  });
  const [placement, setPlacement] = useState<CircuitNode | null>(null);
  const [active, setActive] = useState<Gesture['type'] | null>(null);
  const [moveDelta, setMoveDelta] = useState<Point | null>(null),
    [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null),
    [wireDrag, setWireDrag] = useState<{
      from: Endpoint;
      at: Point;
      hover: Endpoint | null;
      check: ConnectCheck | null;
      replace?: string;
    } | null>(null);
  const [symbolStyle, setSymbolStyle] = useState<SymbolStyle>(() =>
    localStore.getItem(STORAGE_KEYS.symbolStyle) === 'gost' ? 'gost' : 'ansi',
  );
  const [preview, setPreview] = useState<{
    on: boolean;
    state: PreviewState;
    fast: boolean;
    running: boolean;
    cycles: number;
  }>({ on: false, state: {}, fast: true, running: false, cycles: 0 });
  const [selectedClock, setSelectedClock] = useState('');
  const svgRef = useRef<SVGSVGElement>(null),
    wrapRef = useRef<HTMLDivElement>(null),
    toolbarMoreRef = useRef<HTMLDivElement>(null),
    moreButtonRef = useRef<HTMLButtonElement>(null),
    findRef = useRef<HTMLInputElement>(null),
    focusFind = useRef(false),
    gesture = useRef<Gesture | null>(null),
    spaceDown = useRef(false),
    suppressClick = useRef(false),
    menuRef = useRef<HTMLUListElement>(null),
    clipboardText = useRef(''),
    findIndex = useRef(0),
    fitted = useRef(false);

  useLayoutEffect(() => {
    if (!focusFind.current || !findRef.current) return;
    focusFind.current = false;
    findRef.current.focus();
  }, [moreTools, toolbarLayout]);

  useEffect(() => {
    if (!moreTools || code || toolbarLayout === 'wide') return;
    const closeOutside = (event: PointerEvent) => {
      if (!toolbarMoreRef.current?.contains(event.target as Node)) setMoreTools(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [moreTools, toolbarLayout, code]);

  // Only the exposed part of the drawing is usable. Keep the SVG origin fixed when
  // panels open, even when a pointer is down or the designer is embedded in a lesson.
  const visibleArea = useCallback(
    (hideSheet = false): CanvasBounds => {
      const canvas = wrapRef.current;
      const box = canvas?.getBoundingClientRect();
      if (!canvas || !box) return { x: 0, y: 0, ...size };
      const palette = canvas.parentElement
        ?.querySelector('.circuit-palette')
        ?.getBoundingClientRect();
      const inspector = canvas.parentElement
        ?.querySelector('.circuit-inspector:not([hidden])')
        ?.getBoundingClientRect();
      if (mobile) {
        const sheet = hideSheet ? null : (palette ?? inspector);
        if (sheet && sheet.width < box.width - 1) {
          return {
            x: palette ? palette.right - box.left : 0,
            y: 0,
            width: box.width - sheet.width,
            height: box.height,
          };
        }
        return { x: 0, y: 0, width: box.width, height: sheet ? sheet.top - box.top : box.height };
      }
      const x = palette ? palette.right - box.left + 8 : 0;
      const end = inspector ? inspector.left - box.left - 8 : box.width;
      return { x, y: 0, width: Math.max(1, end - x), height: Math.max(1, box.height - 26) };
    },
    [mobile, size],
  );

  const resetGesture = useCallback((cancelled = true) => {
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;
    if (current.type === 'move') current.release?.();
    if (cancelled && current.type === 'pan') setView(current.origin);
    if (current.type === 'place' && (cancelled || current.moved)) suppressClick.current = true;
    if (current.owner.hasPointerCapture(current.pointer))
      current.owner.releasePointerCapture(current.pointer);
    setMoveDelta(null);
    setPlacement(null);
    setBand(null);
    setWireDrag(null);
    setActive(null);
  }, []);
  useEffect(() => {
    const blur = () => {
      spaceDown.current = false;
      resetGesture();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (
        event.key !== ' ' ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      if (event.target === document.body && svgRef.current?.matches(':hover')) {
        event.preventDefault();
        spaceDown.current = true;
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') spaceDown.current = false;
    };
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    return () => {
      window.removeEventListener('blur', blur);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
    };
  }, [resetGesture]);
  useLayoutEffect(() => {
    if (busy || code) resetGesture();
  }, [busy, code, resetGesture]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    const area = visibleArea();
    el.style.maxHeight = Math.max(80, area.height - 12) + 'px';
    el.style.left =
      Math.max(area.x + 6, Math.min(menu.x, area.x + area.width - el.offsetWidth - 6)) + 'px';
    el.style.top =
      Math.max(area.y + 6, Math.min(menu.y, area.y + area.height - el.offsetHeight - 6)) + 'px';
  }, [menu, visibleArea]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 9000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const problems = useMemo(() => circuitProblems(doc, project.board), [doc, project.board]);
  const nodesById = useMemo(() => new Map(doc.nodes.map((node) => [node.id, node])), [doc.nodes]);
  const selectedNodes = useMemo(() => new Set(selection.nodes), [selection.nodes]);
  const selectedWires = useMemo(() => new Set(selection.wires), [selection.wires]);
  const single =
    selection.nodes.length === 1 && !selection.wires.length
      ? nodesById.get(selection.nodes[0])
      : undefined;

  // ——— размер полотна ———
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const box = wrap.getBoundingClientRect();
      if (box.width > 0) setSize({ width: box.width, height: box.height });
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [code]);
  useEffect(() => {
    const surface = svgRef.current;
    if (!surface) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (gesture.current) return;
      const box = surface.getBoundingClientRect(),
        anchor = { x: event.clientX - box.left, y: event.clientY - box.top };
      const delta =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
      setView((previous) => zoomCanvas(previous, Math.exp(-delta * 0.002), anchor));
    };
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => surface.removeEventListener('wheel', wheel);
  }, [size.height, code]);
  // Two fingers zoom and pan the sheet; whatever one finger had started is dropped.
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const surface = svgRef.current;
    if (!surface) return;
    return attachPinch(surface, {
      getView: () => viewRef.current,
      setView,
      onStart: resetGesture,
    });
  }, [code, resetGesture]);
  useEffect(() => {
    const surface = svgRef.current;
    if (!surface || menu || rename || help || gallery) return;
    return attachCircuitNavigation(
      surface,
      () => !gesture.current,
      (dx, dy) => {
        setView((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy }));
      },
    );
  }, [code, menu, rename, help, gallery]);

  const worldPoint = useCallback(
    (clientX: number, clientY: number): Point => {
      const box = svgRef.current?.getBoundingClientRect();
      return canvasPoint(view, { x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
    },
    [view],
  );
  function zoomAtCenter(factor: number) {
    const center = centerOf(visibleArea());
    setView((previous) => zoomCanvas(previous, factor, center));
  }
  const fitAll = useCallback(
    (ids?: Set<string>) => {
      const bounds = docBounds(doc, ids);
      if (!bounds) return setView({ x: 40, y: 60, scale: 1 });
      setView(fitCircuit(visibleArea(), bounds, !!ids));
    },
    [doc, visibleArea],
  );
  const lastSize = useRef(size);
  useLayoutEffect(() => {
    if (size.width < 100 || size.height < 50) return;
    const resized =
      lastSize.current.width !== size.width || lastSize.current.height !== size.height;
    lastSize.current = size;
    if (fitted.current && !resized) return;
    fitted.current = true;
    // Adding the first element is an edit at the cursor, not opening a document.
    if (doc.nodes.length) fitAll();
  }, [doc.nodes.length, fitAll, size]);

  const centerOn = useCallback(
    (nodeId: string) => {
      const node = nodesById.get(nodeId);
      if (!node) return;
      const geo = circuitGeometry(node);
      const center = centerOf(visibleArea());
      setView((previous) => ({
        scale: previous.scale,
        x: center.x - (node.x + geo.width / 2) * previous.scale,
        y: center.y - (node.y + geo.height / 2) * previous.scale,
      }));
    },
    [nodesById, visibleArea],
  );

  // Opening properties must not put the selected element (or a wire target) under the panel.
  const hasSelection = selection.nodes.length + selection.wires.length > 0;
  const autoInspector = useRef(false);
  useLayoutEffect(() => {
    if (!hasSelection) autoInspector.current = false;
    if (!hasSelection || mobile || gesture.current || autoInspector.current) return;
    autoInspector.current = true;
    if (panels.inspector !== 'auto') return;
    const bounds = docBounds(doc);
    const area = visibleArea();
    const right = size.width - inspectorGutter;
    if (
      bounds &&
      right - area.x >= minDrawingWidth &&
      view.x + (bounds.x + bounds.width + 18) * view.scale < right
    )
      setPanels((value) => ({ ...value, inspector: 'open' }));
  }, [
    active,
    doc,
    hasSelection,
    mobile,
    panels.inspector,
    setPanels,
    size.width,
    view,
    visibleArea,
  ]);

  // ——— сохранение и история ———
  const save = useCallback(
    (next: CircuitDocument) => {
      if (busy) return false;
      const clean = parseCircuit(JSON.stringify(next)),
        content = JSON.stringify(clean, null, 2);
      if (content === source.content) return false;
      const synced = syncBoardConstraints(project, doc, clean, constraintsFile);
      setHistory((previous) => ({
        undo: [
          ...previous.undo.slice(-99),
          { content: source.content, selection, constraints: synced.constraints },
        ],
        redo: [],
      }));
      onChange({
        ...synced.project,
        files: synced.project.files.map((file) =>
          file.name === source.name ? { ...file, content } : file,
        ),
      });
      setNotice(boardNotice(synced));
      setMessage('');
      return true;
    },
    [busy, constraintsFile, doc, onChange, project, selection, source.content, source.name],
  );
  const clipboardDocument = useRef<{ doc: CircuitDocument; save: typeof save; busy: boolean }>(
    null,
  );
  const clipboardSession = useRef<object | null>(null);
  useLayoutEffect(() => {
    clipboardDocument.current = { doc, save, busy };
  }, [doc, save, busy]);
  useLayoutEffect(() => {
    clipboardSession.current = {};
    return () => {
      clipboardSession.current = null;
    };
  }, [project.id, source.name]);
  const guard = useCallback((action: () => void) => {
    try {
      action();
    } catch (cause) {
      setMessage(
        cause instanceof Error ? stripSchemaPrefix(cause.message) : t('Действие невозможно.'),
      );
    }
  }, []);
  const undo = useCallback(
    (redo = false) => {
      if (busy) return;
      const stack = redo ? history.redo : history.undo,
        entry = stack.at(-1);
      if (!entry) return;
      const { constraints } = entry;
      const current = { content: source.content, selection, constraints };
      let files = project.files.map((file) =>
        file.name === source.name ? { ...file, content: entry.content } : file,
      );
      if (constraints) {
        const existing = files.find((file) => file.name === constraints.name);
        if (existing?.content !== (redo ? constraints.before : constraints.after)) {
          setMessage(t('Файл назначений изменился. Не удалось восстановить правку схемы.'));
          return;
        }
        const content = redo ? constraints.after : constraints.before;
        if (content === undefined) files = files.filter((file) => file !== existing);
        else if (existing)
          files = files.map((file) => (file === existing ? { ...file, content } : file));
        else files.push({ name: constraints.name, content });
      }
      onChange({ ...project, files });
      setNotice('');
      setMessage('');
      setPending(null);
      setSelection(entry.selection);
      setHistory(
        redo
          ? { undo: [...history.undo, current], redo: history.redo.slice(0, -1) }
          : { undo: history.undo.slice(0, -1), redo: [...history.redo, current] },
      );
    },
    [busy, history, onChange, project, selection, source.content, source.name],
  );

  // ——— предпросмотр значений ———
  const previewOptions = useMemo(() => ({ fast: preview.fast }), [preview.fast]);
  const sigRef = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!preview.on) return;
    // Новые и изменённые элементы получают начальное состояние, остальные его сохраняют.
    setPreview((previous) => {
      const fresh = previewInit(doc, previewOptions),
        next: PreviewState = {};
      const signatures: Record<string, string> = {};
      for (const node of doc.nodes) {
        signatures[node.id] = JSON.stringify([node.kind, node.params]);
        next[node.id] =
          previous.state[node.id] && sigRef.current[node.id] === signatures[node.id]
            ? previous.state[node.id]
            : fresh[node.id];
      }
      sigRef.current = signatures;
      return { ...previous, state: previewSettle(doc, next, previewOptions).state };
    });
  }, [doc, preview.on, previewOptions]);
  const settled = useMemo(
    () => (preview.on ? previewSettle(doc, preview.state, previewOptions) : null),
    [doc, preview.on, preview.state, previewOptions],
  );
  const live = settled?.values ?? null;
  const previewError = settled?.error;
  const clocks = useMemo(() => previewClockSources(doc), [doc]);
  const activeClock = clocks.includes(selectedClock) ? selectedClock : clocks[0];
  function stepClock(clock = activeClock, count = 1) {
    if (previewError || !clock) return;
    setPreview((previous) => {
      let state = previous.state;
      for (let index = 0; index < count; index++)
        state = previewStep(doc, state, clock, { fast: previous.fast });
      return { ...previous, state, cycles: previous.cycles + count };
    });
  }
  useEffect(() => {
    if (!preview.on || !preview.running || previewError || !activeClock) return;
    const timer = window.setInterval(() => stepClock(), 120);
    return () => window.clearInterval(timer);
  });
  function setInputValue(node: CircuitNode, value: bigint) {
    const width = circuitPins(node)[0].width;
    setPreview((previous) => ({
      ...previous,
      state: previewDriveInput(doc, previous.state, node.id, value, width, {
        fast: previous.fast,
      }),
    }));
  }
  function inputValue(node: CircuitNode): bigint {
    return preview.state[node.id]?.v ?? 0n;
  }

  // ——— геометрия проводов ———
  const displayNode = useCallback(
    (node: CircuitNode): CircuitNode =>
      moveDelta && selectedNodes.has(node.id)
        ? { ...node, x: node.x + moveDelta.x, y: node.y + moveDelta.y }
        : node,
    [moveDelta, selectedNodes],
  );
  const displayMap = useMemo(
    () => new Map(doc.nodes.map((node) => [node.id, displayNode(node)])),
    [doc.nodes, displayNode],
  );
  const checked = wireDrag?.check;
  const replaceWire = wireDrag?.replace;
  const { paths, junctions } = useMemo(() => {
    if (!checked?.ok && !replaceWire) return routeCircuitWires(displayMap, doc.wires);
    const wires = doc.wires.filter((wire) => wire.id !== replaceWire);
    if (checked?.ok) wires.push({ id: 'preview', from: checked.from, to: checked.to });
    return routeCircuitWires(displayMap, wires);
  }, [displayMap, doc.wires, checked, replaceWire]);
  const wireViews = useMemo(() => {
    const badWires = new Set(
      problems
        .filter((issue) => issue.wire && issue.severity !== 'warning')
        .map((issue) => issue.wire!),
    );
    const obstacles = live
      ? [...displayMap.values()].map((node) => {
          const box = nodeBox(node);
          return { x: box.x - 17, y: box.y - 24, width: box.width + 34, height: box.height + 40 };
        })
      : [];
    if (live)
      for (const route of paths.values()) {
        for (let i = 1; i < route.length; i++) {
          const a = route[i - 1],
            b = route[i];
          obstacles.push({
            x: Math.min(a.x, b.x) - 3,
            y: Math.min(a.y, b.y) - 3,
            width: Math.abs(a.x - b.x) + 6,
            height: Math.abs(a.y - b.y) + 6,
          });
        }
      }
    return doc.wires.map((wire) => {
      const points = paths.get(wire.id);
      if (!points) return null;
      const sourceNode = nodesById.get(wire.from.node)!,
        width = circuitPins(sourceNode).find((pin) => pin.name === wire.from.pin)?.width ?? 1;
      let liveClass: WireViewProps['live'] = null,
        label = '';
      if (live) {
        const origin = resolveSource(doc, wire.from) ?? wire.from;
        const value =
          live.get(`${origin.node}.${origin.pin}`) ??
          live.get(`${wire.from.node}.${wire.from.pin}`);
        liveClass =
          value === null || value === undefined
            ? 'unknown'
            : width > 1
              ? 'bus'
              : value === 1n
                ? 'high'
                : 'low';
        label = formatValue(value, width);
      }
      return {
        wire,
        points,
        d: pathOf(points),
        width,
        liveClass,
        label,
        labelAt: label ? wireLabelPosition(points, label, obstacles) : null,
        bad: badWires.has(wire.id),
        ends: [points[0], points[points.length - 1]] as [Point, Point],
        title: t('Провод {name}.{pin} → {v3}.{pin2}, {width}. Delete — удалить.', {
          name: sourceNode.name,
          pin: wire.from.pin,
          v3: nodesById.get(wire.to.node)?.name ?? '',
          pin2: wire.to.pin,
          width: bitsLabel(width),
        }),
        related: selectedNodes.has(wire.from.node) || selectedNodes.has(wire.to.node),
      };
    });
  }, [paths, doc, displayMap, live, nodesById, problems, selectedNodes]);
  const nodeProblems = useMemo(() => {
    const map = new Map<string, { level: 'error' | 'warning'; pins: string[] }>();
    for (const issue of problems) {
      if (!issue.node) continue;
      const entry = map.get(issue.node) ?? { level: 'warning' as const, pins: [] };
      if (issue.severity !== 'warning') entry.level = 'error';
      if (issue.pin) entry.pins.push(issue.pin);
      map.set(issue.node, entry);
    }
    return map;
  }, [problems]);
  const connected = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const wire of doc.wires) {
      map.set(wire.from.node, [...(map.get(wire.from.node) ?? []), wire.from.pin]);
      map.set(wire.to.node, [...(map.get(wire.to.node) ?? []), wire.to.pin]);
    }
    return map;
  }, [doc.wires]);
  const relatedTags = useMemo(() => {
    const names = new Set(
      selection.nodes
        .map((id) => nodesById.get(id))
        .filter(
          (node): node is CircuitNode =>
            !!node && (node.kind === 'tag_in' || node.kind === 'tag_out'),
        )
        .map((node) => node.name),
    );
    return new Set(
      doc.nodes
        .filter(
          (node) => (node.kind === 'tag_in' || node.kind === 'tag_out') && names.has(node.name),
        )
        .map((node) => node.id),
    );
  }, [doc.nodes, nodesById, selection.nodes]);

  // ——— цели соединения ———
  const targets = useMemo(() => {
    const source = wireDrag?.from ?? pending;
    if (!source) return null;
    const result: Record<string, 'ok' | 'bad'> = {};
    for (const node of doc.nodes)
      for (const pin of circuitPins(node)) {
        const check = quickCheck(doc, source, { node: node.id, pin: pin.name }, wireDrag?.replace);
        result[`${node.id}.${pin.name}`] = check.ok ? 'ok' : 'bad';
      }
    return result;
  }, [doc, pending, wireDrag?.from, wireDrag?.replace]);

  // ——— операции над выделением ———
  const selectAll = () => setSelection({ nodes: doc.nodes.map((node) => node.id), wires: [] });
  function deleteSelection() {
    deleteFrom({ doc, save, busy }, selection);
  }
  function deleteFrom(
    current: { doc: CircuitDocument; save: typeof save; busy: boolean },
    selected: Selection,
  ) {
    if (current.busy) return;
    guard(() => {
      let next = removeCircuitNodes(current.doc, selected.nodes);
      const wires = new Set(selected.wires);
      next = { ...next, wires: next.wires.filter((wire) => !wires.has(wire.id)) };
      current.save(next);
      setSelection(noSelection);
      setPending(null);
      svgRef.current?.focus({ preventScroll: true });
    });
  }
  function transform(action: (ids: string[]) => CircuitDocument) {
    if (!selection.nodes.length || busy) return;
    guard(() => save(action(selection.nodes)));
  }
  async function copy(cut = false) {
    if (!selection.nodes.length) return;
    const session = clipboardSession.current;
    const text = serializeSelection(doc, selection.nodes);
    clipboardText.current = text;

    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      /* буфер недоступен: работает внутренний */
    }
    if (session !== clipboardSession.current) return;
    const current = clipboardDocument.current;
    if (cut) {
      if (current?.doc === doc) deleteFrom(current, selection);
    } else setNotice(t('Скопировано элементов: {length}.', { length: selection.nodes.length }));
  }
  function pasteText(text: string, current = { doc, save, busy }) {
    if (current.busy) return;
    guard(() => {
      const result = pasteSelection(current.doc, text, 0, 0);
      // Snap the symbols themselves. The label margin is not a multiple of the grid.
      const bounds = docBounds(result.doc, new Set(result.ids), 'symbols');
      let next = result.doc;
      if (bounds) {
        const area = visibleArea(),
          visible = visibleWorld(view, area);
        const position = freePosition(
          bounds,
          current.doc.nodes.map(nodeBox),
          visible,
          centerOf(bounds),
        );
        next = moveNodes(next, result.ids, position.x - bounds.x, position.y - bounds.y);
        revealAdded(next, result.ids);
      }
      current.save(next);
      setSelection({ nodes: result.ids, wires: [] });
    });
  }
  async function paste() {
    const session = clipboardSession.current;
    let text = clipboardText.current;
    try {
      const system = await navigator.clipboard?.readText();
      if (session !== clipboardSession.current) return;
      if (system && isClipboardText(system)) {
        text = system;
      }
    } catch {
      /* используем внутренний буфер */
    }
    if (session !== clipboardSession.current) return;
    const current = clipboardDocument.current;
    if (!current) return;
    if (!text) return setMessage(t('Буфер пуст. Сначала скопируйте элементы (Ctrl+C).'));
    pasteText(text, current);
  }
  function duplicate() {
    if (!selection.nodes.length) return;
    clipboardText.current = serializeSelection(doc, selection.nodes);

    pasteText(clipboardText.current);
  }
  const align = (mode: AlignMode) =>
    transform((ids) => alignNodes(doc, ids, mode, (node) => circuitGeometry(node)));

  function revealAdded(next: CircuitDocument, ids: string[]) {
    const area = visibleArea(true);
    const added = docBounds(next, new Set(ids));
    if (added && !fits(visibleWorld(view, area), added))
      setView(fitCircuit(area, docBounds(next)!));
  }

  function placedNode(node: CircuitNode, event: ReactPointerEvent) {
    const point = worldPoint(event.clientX, event.clientY);
    const geo = circuitGeometry(node);
    const align = (v: number) =>
      Math.max(-10000, Math.min(10000, event.altKey ? Math.round(v) : snap(v)));
    return { ...node, x: align(point.x - geo.width / 2), y: align(point.y - geo.height / 2) };
  }

  function insertNode(node: CircuitNode, clicked: boolean) {
    const next = { ...doc, nodes: [...doc.nodes, node] };
    if (!save(next)) return;
    if (clicked) revealAdded(next, [node.id]);
    if (mobile) setPanels({ palette: false, inspector: 'auto' });
    setPending(null);
    setSelection({ nodes: [node.id], wires: [] });
    svgRef.current?.focus({ preventScroll: true });
  }
  function addFromLibrary(entryId: string) {
    if (busy) return;
    guard(() => {
      const node = newLibraryNode(doc, entryId, project.board);
      const area = visibleArea(true);
      // Account for the properties panel that will open on the first selection. Otherwise
      // the second click would use a different centre and the input could land behind a gate.
      const widthWithInspector = size.width - inspectorGutter - area.x;
      if (
        !mobile &&
        !doc.nodes.length &&
        panels.inspector === 'auto' &&
        widthWithInspector >= minDrawingWidth
      )
        area.width = widthWithInspector;
      const position = libraryPosition(node, doc.nodes, visibleWorld(view, area));
      insertNode({ ...node, ...position }, true);
    });
  }
  function grabFromLibrary(event: ReactPointerEvent<HTMLButtonElement>, entryId: string) {
    if (busy || event.button !== 0 || !event.isPrimary || gesture.current) return;
    event.currentTarget.focus({ preventScroll: true });
    setMenu(null);
    guard(() => {
      const node = newLibraryNode(doc, entryId, project.board);
      gesture.current = { ...startGesture(event), type: 'place', node };
    });
  }

  function connectEndpoints(a: Endpoint, b: Endpoint, replace?: string) {
    const check = fullCheck(doc, a, b, replace);
    if (!check.ok) {
      setMessage(check.reason);
      return false;
    }
    guard(() => {
      save(connectCircuit(doc, check.from, check.to, replace));
    });
    setMessage('');
    return true;
  }

  // ——— указатель ———
  const api = useMemo<NodeApi>(() => ({}) as NodeApi, []);
  Object.assign(api, {
    nodePointerDown(event: ReactPointerEvent, node: CircuitNode) {
      if (
        event.button !== 0 ||
        !event.isPrimary ||
        gesture.current ||
        tool === 'hand' ||
        spaceDown.current
      )
        return;
      event.stopPropagation();
      focusCanvas(event);
      setPending(null);
      const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
      const wasSelected = selectedNodes.has(node.id);
      const ids = wasSelected
        ? selection.nodes
        : toggle
          ? [...selection.nodes, node.id]
          : [node.id];
      if (!wasSelected) setSelection({ nodes: ids, wires: toggle ? selection.wires : [] });
      if (busy) return;
      let click: (() => void) | undefined;
      let release: (() => void) | undefined;
      if (!toggle && preview.on && blocks[node.kind].port?.direction === 'input') {
        if (node.kind === 'button') {
          setInputValue(node, 1n);
          release = () => setInputValue(node, 0n);
        } else if (node.kind === 'clock27') click = () => stepClock(node.id);
        else if (circuitPins(node)[0].width === 1)
          click = () => setInputValue(node, inputValue(node) ^ 1n);
      }
      gesture.current = {
        ...startGesture(event),
        type: 'move',
        id: node.id,
        ids,
        toggle,
        wasSelected,
        click,
        release,
        nodes: ids.map((id) => nodesById.get(id)!),
      };
      setActive('move');
    },
    nodeKeyDown(event: ReactKeyboardEvent, node: CircuitNode) {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (preview.on && (node.kind === 'button' || node.kind === 'clock27')) {
          if (node.kind === 'clock27') stepClock(node.id);
          else setInputValue(node, inputValue(node) ^ 1n);
          return;
        }
        setSelection((previous) =>
          event.shiftKey
            ? {
                nodes: previous.nodes.includes(node.id)
                  ? previous.nodes.filter((id) => id !== node.id)
                  : [...previous.nodes, node.id],
                wires: [],
              }
            : { nodes: [node.id], wires: [] },
        );
      }
    },
    nodeDoubleClick(node: CircuitNode) {
      if (busy) return;
      if (node.kind === 'note')
        setRename({ id: node.id, field: 'text', value: String(node.params.text) });
      else setRename({ id: node.id, field: 'name', value: node.name });
    },
    nodeContext(event: React.MouseEvent, node: CircuitNode) {
      event.preventDefault();
      event.stopPropagation();
      if (!selectedNodes.has(node.id)) setSelection({ nodes: [node.id], wires: [] });
      const box = wrapRef.current?.getBoundingClientRect();
      setMenu({ x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) });
    },
    pinPointerDown(event: ReactPointerEvent, node: CircuitNode, pin: string) {
      if (
        event.button !== 0 ||
        !event.isPrimary ||
        gesture.current ||
        tool === 'hand' ||
        spaceDown.current
      )
        return;
      event.stopPropagation();
      focusCanvas(event);
      if (busy) return;
      // Invisible hit areas of adjacent terminals may overlap on a touch screen.
      const at = worldPoint(event.clientX, event.clientY);
      const from = nearestPin([node], at, view.scale, event.pointerType === 'touch') ?? {
        node: node.id,
        pin,
      };
      gesture.current = { ...startGesture(event), type: 'wire', from };
    },
    pinKeyDown(event: ReactKeyboardEvent, node: CircuitNode, pin: string) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      clickPin({ node: node.id, pin });
    },
  });
  function clickPin(endpoint: Endpoint) {
    if (busy) return;
    if (!pending) {
      setPending(endpoint);
      setMessage('');
      return;
    }
    if (pending.node === endpoint.node && pending.pin === endpoint.pin) return setPending(null);
    if (connectEndpoints(pending, endpoint)) setPending(null);
  }
  const wireApi = useMemo(
    () => ({
      pointerDown(event: ReactPointerEvent, id: string) {
        if (
          event.button !== 0 ||
          !event.isPrimary ||
          gesture.current ||
          tool === 'hand' ||
          spaceDown.current
        )
          return;
        event.stopPropagation();
        focusCanvas(event);
        setPending(null);
        setSelection((previous) =>
          event.shiftKey || event.metaKey || event.ctrlKey
            ? {
                nodes: previous.nodes,
                wires: previous.wires.includes(id)
                  ? previous.wires.filter((value) => value !== id)
                  : [...previous.wires, id],
              }
            : { nodes: [], wires: [id] },
        );
      },
      endPointerDown(event: ReactPointerEvent, token: string) {
        if (
          event.button !== 0 ||
          busy ||
          !event.isPrimary ||
          gesture.current ||
          tool === 'hand' ||
          spaceDown.current
        )
          return;
        event.stopPropagation();
        const [id, index] = token.split(':'),
          wire = doc.wires.find((value) => value.id === id);
        if (!wire) return;
        // Тянем конец провода: второй конец остаётся на месте, первый можно перенести на другой контакт.
        const keep = index === '0' ? wire.to : wire.from;
        focusCanvas(event);
        setPending(null);
        // The old handles disappear during rewiring. Keep capture on the persistent surface.
        gesture.current = {
          ...startGesture(event, svgRef.current!),
          type: 'wire',
          from: keep,
          replace: id,
        };
      },
      keyDown(event: ReactKeyboardEvent, id: string) {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setSelection({ nodes: [], wires: [id] });
        }
      },
    }),
    [busy, doc.wires, tool],
  );

  function focusCanvas(event: ReactPointerEvent) {
    event.preventDefault();
    svgRef.current?.focus({ preventScroll: true });
    setMenu(null);
  }

  function onBackgroundDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button > 1 || !event.isPrimary || gesture.current) return;
    focusCanvas(event);
    const forcePan = event.button === 1 || tool === 'hand' || spaceDown.current;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    if (forcePan || (tool === 'pointer' && !additive)) {
      gesture.current = {
        ...startGesture(event),
        type: 'pan',
        origin: view,
        clearOnClick: !forcePan,
      };
      setActive('pan');
      return;
    }
    gesture.current = {
      ...startGesture(event),
      type: 'band',
      start: worldPoint(event.clientX, event.clientY),
      additive,
    };
  }

  function overCanvas(event: ReactPointerEvent) {
    const svg = svgRef.current;
    if (!svg) return false;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    return (
      !!target &&
      (svg.contains(target) || !!wrapRef.current?.querySelector('.circuit-empty')?.contains(target))
    );
  }

  function moveBy(
    current: Extract<Gesture, { type: 'move' }>,
    event: ReactPointerEvent,
    drop = false,
  ) {
    const axis = (pixels: number) => {
      const delta = pixels / view.scale;
      return !drop ? delta : event.altKey ? Math.round(delta) : snap(delta);
    };
    return limitedTranslation(
      current.nodes,
      axis(event.clientX - current.startClient.x),
      axis(event.clientY - current.startClient.y),
    );
  }

  function wireAt(current: Extract<Gesture, { type: 'wire' }>, event: ReactPointerEvent) {
    const at = worldPoint(event.clientX, event.clientY);
    const hover = overCanvas(event)
      ? nearestPin(doc.nodes, at, view.scale, event.pointerType === 'touch')
      : null;
    return { at, hover, from: current.from, replace: current.replace };
  }
  function panTo(current: Extract<Gesture, { type: 'pan' }>, event: ReactPointerEvent) {
    setView({
      ...current.origin,
      x: current.origin.x + event.clientX - current.startClient.x,
      y: current.origin.y + event.clientY - current.startClient.y,
    });
  }
  function onMove(event: ReactPointerEvent) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId || !dragged(current, event)) return;
    setActive(current.type);
    switch (current.type) {
      case 'place':
        setPlacement(overCanvas(event) ? placedNode(current.node, event) : null);
        break;
      case 'pan':
        panTo(current, event);
        break;
      case 'move':
        setMoveDelta(moveBy(current, event));
        break;
      case 'band': {
        const at = worldPoint(event.clientX, event.clientY);
        setBand({ x0: current.start.x, y0: current.start.y, x1: at.x, y1: at.y });
        break;
      }
      case 'wire': {
        const next = wireAt(current, event);
        const hover = next.hover;
        const check = hover
          ? wireDrag?.hover?.node === hover.node && wireDrag.hover.pin === hover.pin
            ? wireDrag.check
            : fullCheck(doc, current.from, hover, current.replace)
          : null;
        setWireDrag({ ...next, check });
        break;
      }
    }
  }

  function finish(event: ReactPointerEvent, cancelled = false) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (cancelled) return resetGesture();
    // A final move can be coalesced or still waiting for a render. Pointerup is authoritative.
    const moved = dragged(current, event);
    resetGesture(false);
    switch (current.type) {
      case 'place':
        if (moved && overCanvas(event))
          guard(() => insertNode(placedNode(current.node, event), false));
        break;
      case 'pan':
        if (moved) panTo(current, event);
        else if (current.clearOnClick) {
          setSelection(noSelection);
          setPending(null);
          setMessage('');
        }
        break;
      case 'move': {
        const { ids, id, toggle, wasSelected } = current;
        if (moved) {
          if (!overCanvas(event)) return;
          const delta = moveBy(current, event, true);
          if (delta.x || delta.y) guard(() => save(moveNodes(doc, ids, delta.x, delta.y)));
        } else if (current.click) current.click();
        else if (toggle && wasSelected) {
          setSelection({ ...selection, nodes: ids.filter((value) => value !== id) });
        } else if (!toggle && wasSelected) setSelection({ nodes: [id], wires: [] });
        break;
      }
      case 'band': {
        if (!moved) {
          if (!current.additive) setSelection(noSelection);
          setPending(null);
          setMessage('');
          return;
        }
        const end = worldPoint(event.clientX, event.clientY);
        const x0 = Math.min(current.start.x, end.x),
          x1 = Math.max(current.start.x, end.x);
        const y0 = Math.min(current.start.y, end.y),
          y1 = Math.max(current.start.y, end.y);
        const inside = doc.nodes
          .filter((node) => {
            const geo = circuitGeometry(node);
            return (
              node.x < x1 && node.x + geo.width > x0 && node.y < y1 && node.y + geo.height > y0
            );
          })
          .map((node) => node.id);
        setPending(null);
        setSelection((previous) => ({
          nodes: current.additive ? [...new Set([...previous.nodes, ...inside])] : inside,
          wires: current.additive ? previous.wires : [],
        }));
        break;
      }
      case 'wire': {
        if (!moved) {
          if (!current.replace) clickPin(current.from);
          return;
        }
        const { hover } = wireAt(current, event);
        if (!hover || (hover.node === current.from.node && hover.pin === current.from.pin)) return;
        if (connectEndpoints(current.from, hover, current.replace)) setPending(null);
      }
    }
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    const target = event.target as Element;
    if (target.closest('input,select,textarea,[contenteditable]') || event.nativeEvent.isComposing)
      return;
    const mod = event.ctrlKey || event.metaKey,
      key = /^Key[A-Z]$/.test(event.code)
        ? event.code.slice(3).toLowerCase()
        : event.key.toLowerCase();
    if (event.key === ' ' && svgRef.current?.contains(target)) {
      event.preventDefault();
      spaceDown.current = true;
    }
    if (gesture.current && event.key !== 'Escape') {
      if (event.key !== 'Alt' && event.key !== 'Shift') event.preventDefault();
      return;
    }
    if (mod && key === 'z') {
      event.preventDefault();
      undo(event.shiftKey);
    } else if (mod && key === 'y') {
      event.preventDefault();
      undo(true);
    } else if (mod && key === 'a') {
      event.preventDefault();
      selectAll();
    } else if (mod && key === 'd') {
      event.preventDefault();
      duplicate();
    } else if (mod && key === 'f') {
      if (code) return;
      event.preventDefault();
      if (toolbarLayout === 'narrow' && !moreTools) {
        focusFind.current = true;
        setMoreTools(true);
      } else findRef.current?.focus();
    } else if (mod) return;
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (selection.nodes.length || selection.wires.length) deleteSelection();
    } else if (key === 'r') transform((ids) => rotateNodes(doc, ids));
    else if (key === 'm' && event.shiftKey && !event.repeat)
      transform((ids) => rotateNodes(doc, ids, true));
    else if (key === 'f') fitAll();
    else if (key === 'z') fitAll(selectedNodes.size ? selectedNodes : undefined);
    else if (event.key === 'F2' && single) api.nodeDoubleClick(single);
    else if (event.key === '+' || event.key === '=') zoomAtCenter(1.25);
    else if (event.key === '-') zoomAtCenter(1 / 1.25);
    else if (event.key === '?' || event.key === 'F1') {
      event.preventDefault();
      setHelp(true);
    } else if (event.key === 'Escape') {
      if (gesture.current) {
        resetGesture();
      } else if (menu || help || gallery) {
        setMenu(null);
        setHelp(false);
        setGallery(false);
      } else if (pending) setPending(null);
      else if (tool !== 'pointer') setTool('pointer');
      else setSelection(noSelection);
      setMessage('');
    } else if (
      event.key.startsWith('Arrow') &&
      selection.nodes.length &&
      (target === svgRef.current ||
        (target.closest('[data-node]') && !target.closest('[data-pin]')))
    ) {
      event.preventDefault();
      const step = GRID * (event.shiftKey ? 5 : 1);
      transform((ids) =>
        moveNodes(
          doc,
          ids,
          event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        ),
      );
    }
  }
  function findNext() {
    const needle = find.trim().toLowerCase();
    if (!needle) return;
    const hits = doc.nodes.filter(
      (node) =>
        node.name.toLowerCase().includes(needle) ||
        kindTitle(node, project.board).toLowerCase().includes(needle),
    );
    if (!hits.length) return setMessage(t('Элемент «{find}» не найден.', { find }));
    findIndex.current = (findIndex.current + 1) % hits.length;
    const hit = hits[findIndex.current];
    setSelection({ nodes: [hit.id], wires: [] });
    centerOn(hit.id);
    setMessage('');
    setNotice(
      t('Найдено: {name} ({v2} из {length}).', {
        name: hit.name,
        v2: findIndex.current + 1,
        length: hits.length,
      }),
    );
  }
  function selectProblem(issue: CircuitIssue) {
    if (issue.node) {
      setSelection({ nodes: [issue.node], wires: [] });
      centerOn(issue.node);
    } else if (issue.wire) {
      setSelection({ nodes: [], wires: [issue.wire] });
      const wire = doc.wires.find((value) => value.id === issue.wire);
      if (wire) centerOn(wire.to.node);
    }
  }
  function commitRename() {
    if (!rename) return;
    const node = nodesById.get(rename.id);
    setRename(null);
    if (!node || busy) return;
    guard(() =>
      save(
        rename.field === 'name'
          ? updateNode(doc, node.id, { name: rename.value.trim() })
          : updateNode(doc, node.id, { params: { ...node.params, text: rename.value } }),
      ),
    );
  }

  const generated = useMemo(() => {
    if (!code) return '';
    try {
      return compileCircuit(doc, project.top, project.board);
    } catch (cause) {
      return cause instanceof Error ? cause.message : t('Проверьте имя верхнего модуля.');
    }
  }, [code, doc, project.top, project.board]);
  const errors = problems.filter((issue) => issue.severity !== 'warning'),
    warnings = problems.filter((issue) => issue.severity === 'warning');
  const renameNode = rename ? nodesById.get(rename.id) : undefined;
  const status = wireDrag
    ? wireDrag.hover && wireDrag.check
      ? wireDrag.check.ok
        ? t('Отпустите кнопку мыши, чтобы соединить.')
        : wireDrag.check.reason
      : t(
          'Ведите провод к контакту. Подходящие контакты подсвечены зелёным, неподходящие — красным.',
        )
    : pending
      ? t('Выбран контакт {v1}.{pin}. Нажмите другой контакт, чтобы соединить. Esc — отмена.', {
          v1: nodesById.get(pending.node)?.name ?? '',
          pin: pending.pin,
        })
      : preview.on
        ? t(
            'Предпросмотр: нажимайте входы и кнопки, шагайте тактом. Это быстрая проверка; точное моделирование — на вкладках «Диаграммы» и «Виртуальная».',
          )
        : t(
            'Нажмите на элемент в библиотеке или перетащите его на полотно. Для соединения потяните от контакта к контакту.',
          );

  const toolbarButton = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled = false,
    pressed?: boolean,
  ) => (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  const clipboardTools = (
    <div
      className="circuit-tool-group circuit-tool-separator"
      role="group"
      aria-label={t('Буфер обмена')}
    >
      {toolbarButton(
        t('Вырезать (Ctrl+X)'),
        <Scissors size={16} />,
        () => void copy(true),
        !selection.nodes.length || busy,
      )}
      {toolbarButton(
        t('Копировать (Ctrl+C)'),
        <Copy size={16} />,
        () => void copy(),
        !selection.nodes.length,
      )}
      {toolbarButton(
        t('Вставить (Ctrl+V)'),
        <ClipboardPaste size={16} />,
        () => void paste(),
        busy,
      )}
    </div>
  );
  const transformTools = (
    <div
      className="circuit-tool-group circuit-tool-separator"
      role="group"
      aria-label={t('Изменить выделение')}
    >
      {toolbarButton(
        t('Повернуть на 90° (R)'),
        <RotateCw size={16} />,
        () => transform((ids) => rotateNodes(doc, ids)),
        !selection.nodes.length || busy,
      )}
      {toolbarButton(
        t('Отразить (Shift+M)'),
        <FlipHorizontal2 size={16} />,
        () => transform((ids) => rotateNodes(doc, ids, true)),
        !selection.nodes.length || busy,
      )}
      {toolbarButton(
        t('Удалить (Delete)'),
        <Trash2 size={16} />,
        deleteSelection,
        (!selection.nodes.length && !selection.wires.length) || busy,
      )}
    </div>
  );
  const canvasTools = (
    <>
      <form
        className="circuit-find"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          findNext();
        }}
      >
        <Search size={14} aria-hidden="true" />
        <input
          ref={findRef}
          type="search"
          aria-label={t('Найти элемент по имени')}
          placeholder={t('Имя')}
          value={find}
          onChange={(event) => {
            setFind(event.target.value);
            findIndex.current = -1;
          }}
        />
      </form>

      <div className="circuit-tool-group" role="group" aria-label={t('Навигация по схеме')}>
        {toolbarButton(
          t('Выделить рамкой (Shift + мышь)'),
          <SquareDashedMousePointer size={16} />,
          () => setTool(tool === 'select' ? 'pointer' : 'select'),
          false,
          tool === 'select',
        )}
        {toolbarButton(
          t('Рука: двигать полотно'),
          <Hand size={16} />,
          () => setTool(tool === 'hand' ? 'pointer' : 'hand'),
          false,
          tool === 'hand',
        )}
      </div>
      <div
        className="circuit-tool-group circuit-tool-separator"
        role="group"
        aria-label={t('Масштаб схемы')}
      >
        {toolbarButton(t('Уменьшить масштаб (−)'), <Minus size={16} />, () =>
          zoomAtCenter(1 / 1.25),
        )}
        <output aria-label={t('Текущий масштаб')}>{Math.round(view.scale * 100)}%</output>
        {toolbarButton(t('Увеличить масштаб (+)'), <Plus size={16} />, () => zoomAtCenter(1.25))}
        {toolbarButton(t('Показать всю схему (F)'), <Maximize size={16} />, () => fitAll())}
      </div>
    </>
  );
  const symbolStyleTools = (
    <div className="symbol-style-toggle" role="group" aria-label={t('Стиль обозначений элементов')}>
      {(
        [
          ['ansi', 'ANSI', t('Вентили привычной формы: И, ИЛИ, НЕ')],
          [
            'gost',
            t('ЕСКД'),
            t('Прямоугольники с обозначениями &, ≥1, =1 по ГОСТ 2.743 и IEC 60617'),
          ],
        ] as const
      ).map(([value, label, hint]) => (
        <button
          key={value}
          type="button"
          className="button subtle"
          aria-pressed={symbolStyle === value}
          title={hint}
          onClick={() => {
            setSymbolStyle(value);
            localStore.setItem(STORAGE_KEYS.symbolStyle, value);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const previewTools = (
    <div
      className="circuit-tool-group circuit-preview-tools circuit-tool-separator"
      role="group"
      aria-label={t('Предпросмотр и примеры')}
    >
      <button
        type="button"
        className="button subtle"
        aria-label={t('Предпросмотр')}
        title={t('Предпросмотр')}
        aria-pressed={preview.on}
        onClick={() => {
          if (toolbarLayout === 'narrow') {
            setMoreTools(false);
            svgRef.current?.focus({ preventScroll: true });
          }
          setPreview((previous) =>
            previous.on
              ? { ...previous, on: false, running: false }
              : {
                  ...previous,
                  on: true,
                  state: previewSettle(doc, previewInit(doc, previewOptions), previewOptions).state,
                  cycles: 0,
                },
          );
        }}
      >
        <Zap size={14} />
        <span>{t('Предпросмотр')}</span>
      </button>
      <button
        type="button"
        className="button subtle"
        aria-label={t('Примеры')}
        title={t('Примеры')}
        onClick={() => {
          setMoreTools(false);
          setGallery(true);
        }}
      >
        <LayoutTemplate size={14} />
        <span>{t('Примеры')}</span>
      </button>
    </div>
  );
  const helpTool = toolbarButton(t('Горячие клавиши (?)'), <HelpCircle size={16} />, () => {
    setMoreTools(false);
    setHelp(true);
  });

  return (
    <section
      className="circuit-workspace"
      onKeyDown={onKeyDown}
      data-gesture={active ?? undefined}
      onPointerDownCapture={() => {
        suppressClick.current = false;
      }}
      onPointerMove={onMove}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event, true)}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail !== 0) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      }}
      onCopy={(event) => {
        if ((event.target as Element).closest('input,textarea') || !selection.nodes.length) return;
        event.preventDefault();
        const text = serializeSelection(doc, selection.nodes);
        event.clipboardData.setData('text/plain', text);
        clipboardText.current = text;
      }}
      onCut={(event) => {
        if ((event.target as Element).closest('input,textarea') || !selection.nodes.length) return;
        event.preventDefault();
        const text = serializeSelection(doc, selection.nodes);
        event.clipboardData.setData('text/plain', text);
        clipboardText.current = text;

        deleteSelection();
      }}
      onPaste={(event) => {
        if ((event.target as Element).closest('input,textarea')) return;
        const text = event.clipboardData.getData('text/plain');
        event.preventDefault();
        if (text && isClipboardText(text)) {
          clipboardText.current = text;
          pasteText(text);
        } else if (clipboardText.current) pasteText(clipboardText.current);
        else setMessage(t('В буфере нет схемы Logra.'));
      }}
    >
      <header
        className="circuit-toolbar"
        data-layout={toolbarLayout}
        data-icon-previews={size.width < (toolbarLayout === 'wide' ? 1260 : 910) || undefined}
        data-code={code || undefined}
        role="toolbar"
        aria-label={t('Инструменты конструктора')}
      >
        {!code && (
          <div className="circuit-tool-group" role="group" aria-label={t('Панели конструктора')}>
            {toolbarButton(
              t('Библиотека элементов'),
              <PanelLeft size={16} />,
              () =>
                setPanels((value) => ({
                  ...value,
                  palette: !value.palette,
                  inspector: mobile && value.inspector === 'open' ? 'closed' : value.inspector,
                })),
              false,
              panels.palette,
            )}
            {toolbarButton(
              t('Свойства и проблемы'),
              <PanelRight size={16} />,
              toggleInspector,
              false,
              inspectorOpen,
            )}
          </div>
        )}
        <div
          className="circuit-tool-group circuit-history"
          role="group"
          aria-label={t('История редактирования')}
        >
          {toolbarButton(
            t('Отменить (Ctrl+Z)'),
            <Undo2 size={16} />,
            () => undo(),
            !history.undo.length || busy,
          )}
          {toolbarButton(
            t('Повторить (Ctrl+Y)'),
            <Redo2 size={16} />,
            () => undo(true),
            !history.redo.length || busy,
          )}
        </div>
        {!code && toolbarLayout === 'wide' && (
          <>
            {clipboardTools}
            {transformTools}
          </>
        )}
        {!code && toolbarLayout !== 'narrow' && canvasTools}
        {!code && toolbarLayout === 'wide' && symbolStyleTools}
        {!code && toolbarLayout !== 'narrow' && previewTools}
        <button
          type="button"
          className="button subtle circuit-code-toggle"
          aria-label={code ? t('Вернуться к схеме') : 'Verilog'}
          aria-pressed={code}
          title={code ? t('Вернуться к схеме') : 'Verilog'}
          onClick={() => {
            setMoreTools(false);
            setCode(!code);
          }}
        >
          {code ? <ArrowLeft size={16} /> : <Code2 size={16} />}
          <span>{code ? t('Вернуться к схеме') : 'Verilog'}</span>
        </button>
        {!code &&
          (toolbarLayout === 'wide' ? (
            helpTool
          ) : (
            <div
              className="circuit-toolbar-more"
              ref={toolbarMoreRef}
              onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                  setMoreTools(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !moreTools) return;
                event.stopPropagation();
                setMoreTools(false);
                moreButtonRef.current?.focus({ preventScroll: true });
              }}
            >
              <button
                type="button"
                className="icon-button"
                ref={moreButtonRef}
                aria-label={t('Ещё инструменты')}
                aria-expanded={moreTools}
                aria-controls={toolbarToolsId}
                title={t('Ещё инструменты')}
                onClick={() => setMoreTools(!moreTools)}
              >
                <Ellipsis size={18} />
              </button>
              <div className="circuit-tool-flyout" id={toolbarToolsId} hidden={!moreTools}>
                <div className="circuit-tool-section">
                  <span>{t('Редактирование схемы')}</span>
                  <div className="circuit-tool-row">
                    {clipboardTools}
                    {transformTools}
                  </div>
                </div>
                {toolbarLayout === 'narrow' && (
                  <div className="circuit-tool-section">
                    <span>{t('Навигация по схеме')}</span>
                    <div className="circuit-tool-row">{canvasTools}</div>
                  </div>
                )}
                <div className="circuit-tool-section">
                  <span>{t('Стиль обозначений элементов')}</span>
                  <div className="circuit-tool-row">{symbolStyleTools}</div>
                </div>
                {toolbarLayout === 'narrow' && (
                  <div className="circuit-tool-row">{previewTools}</div>
                )}
                <button
                  type="button"
                  className="button subtle circuit-tool-help"
                  aria-label={t('Горячие клавиши (?)')}
                  onClick={() => {
                    setMoreTools(false);
                    setHelp(true);
                  }}
                >
                  <HelpCircle size={16} />
                  {t('Горячие клавиши')}
                </button>
              </div>
            </div>
          ))}
      </header>
      <div className="circuit-instruction">
        <span role="status">{status}</span>
        <small>
          {source.name} · {countLabel(doc.nodes.length, ['элемент', 'элемента', 'элементов'])} ·{' '}
          {countLabel(doc.wires.length, ['провод', 'провода', 'проводов'])}
        </small>
      </div>
      {code ? (
        <pre className="circuit-code" aria-label={t('Verilog из схемы')}>
          {generated && !errors.length
            ? generated
            : t('Сначала исправьте схему:\n{v1}', {
                v1: errors.map((issue) => issue.message).join('\n'),
              })}
        </pre>
      ) : (
        <div
          className={`circuit-columns ${panels.palette ? '' : 'no-palette'} ${inspectorOpen ? '' : 'no-inspector'}`}
        >
          {panels.palette && (
            <CircuitPalette
              board={project.board}
              disabled={busy}
              onAdd={addFromLibrary}
              onGrab={grabFromLibrary}
              dragging={active === 'place'}
            />
          )}
          <div className={`circuit-canvas ${tool}`} ref={wrapRef}>
            {(message || parsed.error || previewError || notice) && (
              <p
                className={
                  message || parsed.error || previewError ? 'circuit-error' : 'circuit-notice'
                }
                role={message || parsed.error || previewError ? 'alert' : 'status'}
              >
                {message || parsed.error || previewError || notice}
              </p>
            )}
            <svg
              ref={svgRef}
              role="group"
              aria-label={t('Конструктор логической схемы')}
              tabIndex={0}
              onPointerDown={onBackgroundDown}
              onContextMenu={(event) => {
                event.preventDefault();
                const box = wrapRef.current?.getBoundingClientRect();
                setMenu({
                  x: event.clientX - (box?.left ?? 0),
                  y: event.clientY - (box?.top ?? 0),
                });
              }}
            >
              <defs>
                <pattern
                  id="circuit-grid"
                  width={GRID * 2 * view.scale}
                  height={GRID * 2 * view.scale}
                  patternUnits="userSpaceOnUse"
                  x={view.x}
                  y={view.y}
                >
                  <circle cx={0} cy={0} r={1} className="grid-dot" />
                </pattern>
              </defs>
              <rect className="circuit-grid" width="100%" height="100%" fill="url(#circuit-grid)" />
              <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
                {wireViews.map(
                  (item) =>
                    item && (
                      <WireView
                        key={item.wire.id}
                        id={item.wire.id}
                        d={item.d}
                        bus={item.width > 1}
                        selected={selectedWires.has(item.wire.id)}
                        bad={item.bad}
                        related={item.related}
                        live={item.liveClass}
                        label={item.label}
                        labelAt={item.labelAt}
                        title={item.title}
                        onPointerDown={wireApi.pointerDown}
                        onKeyDown={wireApi.keyDown}
                      />
                    ),
                )}
                {junctions.map((point, index) => (
                  <circle key={index} className="junction" cx={point.x} cy={point.y} r={3.5} />
                ))}
                {doc.nodes.map((node) => {
                  const shown = displayMap.get(node.id)!,
                    problem = nodeProblems.get(node.id);
                  const liveNode =
                    live &&
                    Object.fromEntries(
                      circuitPins(node).map((pin) => [
                        pin.name,
                        pin.direction === 'input'
                          ? (() => {
                              const wire = doc.wires.find(
                                (value) => value.to.node === node.id && value.to.pin === pin.name,
                              );
                              if (!wire) return null;
                              const origin = resolveSource(doc, wire.from) ?? wire.from;
                              return live.get(`${origin.node}.${origin.pin}`) ?? null;
                            })()
                          : (live.get(`${node.id}.${pin.name}`) ?? null),
                      ]),
                    );
                  return (
                    <NodeView
                      key={node.id}
                      board={project.board}
                      node={shown}
                      selected={selectedNodes.has(node.id)}
                      related={relatedTags.has(node.id) && !selectedNodes.has(node.id)}
                      level={problem?.level ?? null}
                      badPins={problem?.pins ?? EMPTY}
                      connectedPins={connected.get(node.id) ?? EMPTY}
                      pendingPin={pending?.node === node.id ? pending.pin : null}
                      targets={targets}
                      live={liveNode ?? null}
                      symbolStyle={symbolStyle}
                      api={api}
                    />
                  );
                })}
                {wireViews.map((item) =>
                  item && selectedWires.has(item.wire.id)
                    ? item.ends.map((end, index) => (
                        <circle
                          key={`${item.wire.id}:${index}`}
                          className="wire-handle"
                          cx={end.x}
                          cy={end.y}
                          r={7}
                          onPointerDown={(event) =>
                            wireApi.endPointerDown(event, `${item.wire.id}:${index}`)
                          }
                        />
                      ))
                    : null,
                )}
                {placement && (
                  <g
                    className="circuit-placement"
                    transform={`translate(${placement.x} ${placement.y})`}
                  >
                    <CircuitSymbol node={placement} board={project.board} style={symbolStyle} />
                    {circuitGeometry(placement).pins.map((pin) => (
                      <circle
                        key={pin.name}
                        className="cs-pin-preview"
                        cx={pin.x}
                        cy={pin.y}
                        r={4}
                      />
                    ))}
                  </g>
                )}
                {wireDrag &&
                  (() => {
                    const from = endpointPoint(displayMap, wireDrag.from);
                    if (!from) return null;
                    const to = wireDrag.hover ? endpointPoint(displayMap, wireDrag.hover) : null;
                    const lead = { x: from.x + from.dx * 20, y: from.y + from.dy * 20 };
                    const points =
                      paths.get('preview') ??
                      (to
                        ? routeWire(from, to)
                        : [
                            from,
                            lead,
                            from.dx
                              ? { x: lead.x, y: wireDrag.at.y }
                              : { x: wireDrag.at.x, y: lead.y },
                            wireDrag.at,
                          ]);
                    return (
                      <path
                        className={`wire-ghost ${wireDrag.check && !wireDrag.check.ok ? 'bad' : ''}`}
                        d={pathOf(points)}
                      />
                    );
                  })()}
                {band && (
                  <rect
                    className="selection-band"
                    x={Math.min(band.x0, band.x1)}
                    y={Math.min(band.y0, band.y1)}
                    width={Math.abs(band.x1 - band.x0)}
                    height={Math.abs(band.y1 - band.y0)}
                  />
                )}
              </g>
            </svg>
            {!doc.nodes.length && !placement && (
              <div className="circuit-empty">
                <p>
                  {t(
                    'Схема пуста. Выберите элемент в библиотеке слева или откройте готовый пример.',
                  )}
                </p>
                <button type="button" className="button primary" onClick={() => setGallery(true)}>
                  {t('Открыть примеры')}
                </button>
              </div>
            )}
            {renameNode && rename && (
              <div
                className="circuit-rename"
                style={{
                  left: (renameNode.x - 10) * view.scale + view.x,
                  top: (renameNode.y - 30) * view.scale + view.y,
                }}
              >
                {rename.field === 'text' ? (
                  <textarea
                    autoFocus
                    aria-label={t('Текст заметки')}
                    value={rename.value}
                    onChange={(event) => setRename({ ...rename, value: event.target.value })}
                    onBlur={commitRename}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setRename(null);
                      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) commitRename();
                    }}
                  />
                ) : (
                  <input
                    autoFocus
                    aria-label={t('Новое имя элемента')}
                    value={rename.value}
                    maxLength={128}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setRename({ ...rename, value: event.target.value })}
                    onBlur={commitRename}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename();
                      if (event.key === 'Escape') setRename(null);
                    }}
                  />
                )}
              </div>
            )}
            {menu && (
              <ul
                ref={menuRef}
                className="circuit-menu"
                role="menu"
                style={{ left: menu.x, top: menu.y }}
              >
                {[
                  [t('Копировать'), () => void copy(), !selection.nodes.length],
                  [t('Вырезать'), () => void copy(true), !selection.nodes.length],
                  [t('Вставить'), () => void paste(), false],
                  [t('Дублировать'), duplicate, !selection.nodes.length],
                  [
                    t('Повернуть (R)'),
                    () => transform((ids) => rotateNodes(doc, ids)),
                    !selection.nodes.length,
                  ],
                  [
                    t('Отразить (Shift+M)'),
                    () => transform((ids) => rotateNodes(doc, ids, true)),
                    !selection.nodes.length,
                  ],
                  [t('Переименовать (F2)'), () => single && api.nodeDoubleClick(single), !single],
                  [
                    t('Приблизить к выделению (Z)'),
                    () => fitAll(selectedNodes),
                    !selection.nodes.length,
                  ],
                  [t('Выделить всё'), selectAll, false],
                  [
                    t('Удалить'),
                    deleteSelection,
                    !selection.nodes.length && !selection.wires.length,
                  ],
                ].map(([label, action, disabled]) => (
                  <li key={label as string} role="none">
                    <button
                      role="menuitem"
                      disabled={(disabled as boolean) || busy}
                      onClick={() => {
                        setMenu(null);
                        svgRef.current?.focus({ preventScroll: true });
                        (action as () => void)();
                      }}
                    >
                      {label as string}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <span className="canvas-hint">
              {active === 'place' || moveDelta
                ? t('Отпустите для установки · Alt — без сетки · Esc — отмена')
                : wireDrag || pending || preview.on
                  ? status
                  : tool === 'select'
                    ? t('Потяните за фон для выделения рамкой · Esc — выйти')
                    : t(
                        'Тяните за фон или нажимайте WASD · Колесо — масштаб · Shift + мышь — рамка',
                      )}
            </span>
          </div>
          {panels.inspector === 'closed' && !(mobile && panels.palette) && (
            <button
              type="button"
              className="icon-button inspector-restore"
              aria-label={t('Развернуть свойства')}
              title={t('Развернуть свойства')}
              aria-controls={inspectorId}
              aria-expanded={false}
              onClick={toggleInspector}
            >
              <PanelRightOpen size={17} />
            </button>
          )}
          {/* Keep the form mounted while folded so a draft and scroll position survive. */}
          {panels.inspector !== 'auto' && (
            <aside
              id={inspectorId}
              className="circuit-inspector"
              hidden={!inspectorOpen}
              aria-label={t('Свойства и проверка схемы')}
            >
              <header className="inspector-heading">
                <strong>
                  {single ? kindTitle(single, project.board) : t('Свойства и проблемы')}
                </strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('Свернуть свойства')}
                  title={t('Свернуть свойства')}
                  aria-expanded={true}
                  aria-controls={inspectorId}
                  onClick={toggleInspector}
                >
                  <PanelRightClose size={17} />
                </button>
              </header>
              {preview.on && (
                <section className="preview-panel" aria-label={t('Предпросмотр значений')}>
                  <h3>{t('Предпросмотр')}</h3>
                  <p>
                    {t(
                      t(
                        'Быстрая проверка в браузере: показывает значения на проводах. Точное моделирование выполняют вкладки «Диаграммы» и «Виртуальная».',
                      ),
                    )}
                  </p>
                  {clocks.length > 1 && (
                    <label className="prop-field">
                      <span>{t('Источник тактов')}</span>
                      <select
                        value={activeClock}
                        onChange={(event) => setSelectedClock(event.target.value)}
                      >
                        {clocks.map((id) => (
                          <option key={id} value={id}>
                            {nodesById.get(id)?.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="preview-actions">
                    <button
                      type="button"
                      className="button subtle"
                      disabled={!activeClock}
                      onClick={() => stepClock()}
                    >
                      <StepForward size={14} />
                      {t('Такт')}
                    </button>
                    <button
                      type="button"
                      className="button subtle"
                      disabled={!activeClock}
                      onClick={() => stepClock(activeClock, 10)}
                    >
                      ×10
                    </button>
                    <button
                      type="button"
                      className="button subtle"
                      disabled={!activeClock}
                      aria-pressed={preview.running}
                      onClick={() => setPreview({ ...preview, running: !preview.running })}
                    >
                      <Play size={14} />
                      {preview.running ? t('Стоп') : t('Ход')}
                    </button>
                    <button
                      type="button"
                      className="button subtle"
                      onClick={() =>
                        setPreview({
                          ...preview,
                          running: false,
                          cycles: 0,
                          state: previewSettle(
                            doc,
                            previewInit(doc, previewOptions),
                            previewOptions,
                          ).state,
                        })
                      }
                    >
                      {t('Сброс')}
                    </button>
                  </div>
                  <label className="prop-check">
                    <input
                      type="checkbox"
                      checked={preview.fast}
                      onChange={(event) => {
                        const fast = event.target.checked;
                        setPreview((previous) => ({
                          ...previous,
                          fast,
                          state: previewChangeSpeed(doc, previous.state, { fast }),
                        }));
                      }}
                    />
                    <span>{t('Ускорить делители частоты (период — несколько тактов)')}</span>
                  </label>
                  <p>
                    {t(
                      t(
                        'Выполнено тактов: {cycles}. «?» — значение неизвестно до сброса или загрузки.',
                      ),
                      { cycles: preview.cycles },
                    )}
                  </p>
                  {doc.nodes
                    .filter(
                      (node) =>
                        blocks[node.kind].port?.direction === 'input' && node.kind !== 'clock27',
                    )
                    .map((node) => {
                      const width = circuitPins(node)[0].width;
                      return (
                        <label key={node.id} className="prop-field">
                          <span>
                            {node.name} ({bitsLabel(width)})
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={inputValue(node).toString()}
                            onChange={(event) => {
                              const value = event.target.value;
                              if (/^\d*$/.test(value)) setInputValue(node, BigInt(value));
                            }}
                          />
                        </label>
                      );
                    })}
                </section>
              )}
              {selection.nodes.length > 1 && (
                <section className="multi-panel">
                  <h3>{t('Выбрано элементов: {count}', { count: selection.nodes.length })}</h3>
                  <div className="preview-actions">
                    {(
                      [
                        ['left', t('По левому краю')],
                        ['top', t('По верху')],
                        ['hcenter', t('По центру ↔')],
                        ['vcenter', t('По центру ↕')],
                        ['hdistribute', t('Распределить ↔')],
                        ['vdistribute', t('Распределить ↕')],
                      ] as [AlignMode, string][]
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className="button subtle"
                        disabled={busy}
                        onClick={() => align(mode)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {single ? (
                <CircuitProperties
                  board={project.board}
                  key={`${single.id}:${JSON.stringify(single.params)}:${single.name}`}
                  node={single}
                  disabled={busy}
                  problems={problems
                    .filter((issue) => issue.node === single.id)
                    .map((issue) => issue.message)}
                  onApply={({ name, params }) => save(updateNode(doc, single.id, { name, params }))}
                  onDelete={deleteSelection}
                  onPins={() => onPins(single.name)}
                />
              ) : (
                !selection.nodes.length && (
                  <p>{t('Выберите элемент, чтобы изменить имя, ширину и другие свойства.')}</p>
                )
              )}
              {single && (single.kind === 'tag_in' || single.kind === 'tag_out') && (
                <p className="prop-note">
                  {t('Связанные метки «{name}»:', { name: single.name })}{' '}
                  {doc.nodes
                    .filter(
                      (node) =>
                        (node.kind === 'tag_in' || node.kind === 'tag_out') &&
                        node.name === single.name,
                    )
                    .map((node) => (node.kind === 'tag_out' ? t('передаёт') : t('принимает')))
                    .join(', ')}
                  .
                </p>
              )}
              <details className="circuit-issues" open>
                <summary>
                  {errors.length
                    ? t('Исправьте перед сборкой · {length}', { length: errors.length })
                    : warnings.length
                      ? t('Схема готова · замечаний {length}', { length: warnings.length })
                      : t('Схема готова к сборке')}
                </summary>
                {problems.length ? (
                  <ul>
                    {problems.map((issue, i) => (
                      <li key={i} className={issue.severity === 'warning' ? 'warning' : 'error'}>
                        <button onClick={() => selectProblem(issue)}>
                          <b aria-hidden="true">{issue.severity === 'warning' ? '⚠' : '✖'}</b>{' '}
                          {issue.message}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    {t(
                      t(
                        'Можно синтезировать и проверить диаграммы. Выводы платы для кнопок и светодиодов назначаются автоматически.',
                      ),
                    )}
                  </p>
                )}
              </details>
            </aside>
          )}
        </div>
      )}
      {help && (
        <div
          className="circuit-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t('Горячие клавиши конструктора')}
        >
          <div>
            <h3>{t('Горячие клавиши')}</h3>
            <dl>
              {shortcuts.map(([keys, text]) => (
                <div key={keys}>
                  <dt>{keys}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
            <button className="button primary" autoFocus onClick={() => setHelp(false)}>
              {t('Закрыть')}
            </button>
          </div>
        </div>
      )}
      {gallery && (
        <div
          className="circuit-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t('Готовые схемы')}
        >
          <div>
            <h3>{t('Готовые схемы')}</h3>
            <p>
              {t(
                t(
                  'Выбранный пример заменит текущую схему. Это можно отменить кнопкой «Отменить» (Ctrl+Z). Кнопки, светодиоды и такт получат выводы платы автоматически.',
                ),
              )}
            </p>
            <ul className="example-list">
              {circuitExamplesFor(project.board).map((example) => (
                <li key={example.id}>
                  <strong>{example.title}</strong>
                  <span>{example.description}</span>
                  <em>{example.behavior}</em>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() => {
                      guard(() => {
                        save(example.build(project.board));
                        setSelection(noSelection);
                        setPending(null);
                        fitted.current = false;
                      });
                      setGallery(false);
                    }}
                  >
                    {t('Открыть')}
                  </button>
                </li>
              ))}
            </ul>
            <button className="button subtle" onClick={() => setGallery(false)}>
              {t('Закрыть')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
const EMPTY: string[] = [];
