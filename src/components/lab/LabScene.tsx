import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  Cable,
  Disc3,
  Droplets,
  Flame,
  Flashlight,
  Gauge,
  Hand,
  Magnet,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Sun,
  Tag,
  Vibrate,
  Volume2,
  Weight,
  Wind,
  Wrench,
  Zap,
} from 'lucide-react';
import type { McuProject, SimulationFrame } from './reference/shared/mcu';
import type { CircuitSolution } from './reference/shared/sim/circuit';
import {
  Stage,
  type BoardKey,
  type ContextInfo,
  type HoverInfo,
  type PlacementInfo,
  type StageEvents,
} from './reference/src/mcu/scene/stage';
import type { Mount } from './reference/shared/mount';
import { circuitPart } from './reference/bridge';
import { PART_DRAG_TYPE } from './Library';
import './lab-scene.css';
import { t } from '../../lib/i18n';
import { placeSensorTool, sensorToolKinds } from '../../lib/lab/sensor-stimuli';
import { toolInfo, type BenchTool, type ToolKind } from './reference/src/mcu/environment';
import { benchLayout } from './reference/src/mcu/scene/layout';

const TOOL_ICONS: Record<ToolKind, typeof Wrench> = {
  flashlight: Flashlight,
  burner: Flame,
  magnet: Magnet,
  hand: Hand,
  water: Droplets,
  shaker: Vibrate,
  sound: Volume2,
  gas: Wind,
  load: Weight,
  uv: Sun,
  source: Zap,
  pressure: Gauge,
  wheel: Disc3,
};

const NO_TOOLS: BenchTool[] = [];

/** Width of a lesson's step card where it lies over the left side of the bench, in pixels. */
function cardOverBench(bench: HTMLElement) {
  // On a narrow screen the card stands above the bench instead of over it.
  if (!window.matchMedia('(min-width: 901px)').matches) return 0;
  const card = bench.closest('.learn-desk')?.querySelector<HTMLElement>('.lc');
  if (!card) return 0;
  const covered = card.getBoundingClientRect().right - bench.getBoundingClientRect().left;
  return covered > 0 ? covered + 12 : 0;
}

export interface SceneEvents {
  select: (id: string) => void;
  terminal: (id: string) => void;
  connect: (from: string, to: string) => void;
  replug: (wire: string, end: 'from' | 'to', terminal: string) => void;
  move: StageEvents['move'];
  context: (info: ContextInfo) => void;
  value: (id: string, value: number, index?: number) => void;
  cancel: () => void;
  notice: (text: string) => void;
  /** A key of the FPGA board was pressed or let go. */
  boardKey: (id: BoardKey, down: boolean) => void;
  /** A part from the library let go over the bench; `spot` is null when nothing is under it. */
  drop: (def: string, spot: { x: number; y: number; mount: Mount | null } | null) => void;
}
export interface SceneHandle {
  fit: () => void;
  focus: () => void;
  toolForSensor: (kind: ToolKind, id: string) => BenchTool | null;
}
interface Props extends SceneEvents {
  project: McuProject;
  frame: SimulationFrame;
  solution: CircuitSolution;
  selected: string;
  pending: string;
  boardLeds: readonly number[];
  boardKeys: readonly boolean[];
  tools?: BenchTool[];
  onTools?: (tools: BenchTool[]) => void;
  onToolMove?: StageEvents['tool'];
  onToolPose?: StageEvents['toolPose'];
  handle?: Ref<SceneHandle>;
  children?: ReactNode;
}

/** The bench: the reference's own scene, driven by the laboratory's parts and wires. */
export function LabScene({
  project,
  frame,
  solution,
  selected,
  pending,
  boardLeds,
  boardKeys,
  tools = NO_TOOLS,
  onTools,
  onToolMove,
  onToolPose,
  handle,
  children,
  ...events
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [failed, setFailed] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [labels, setLabels] = useState(true);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [placement, setPlacement] = useState<PlacementInfo | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = useId();
  const toolsButton = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ ...events, onToolMove, onToolPose });
  handlers.current = { ...events, onToolMove, onToolPose };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let created: Stage;
    let alive = true;
    let wait = 0;
    try {
      created = new Stage(element, {
        select: (id) => handlers.current.select(id),
        terminal: (id) => handlers.current.terminal(id),
        connect: (from, to) => handlers.current.connect(from, to),
        replug: (id, end, terminal) => handlers.current.replug(id, end, terminal),
        move: (id, x, y, mount) => handlers.current.move(id, x, y, mount),
        context: (info) => {
          const box = element.getBoundingClientRect();
          handlers.current.context({ ...info, x: info.x + box.left, y: info.y + box.top });
        },
        value: (id, value, index) => handlers.current.value(id, value, index),
        tool: (id, x, z) => handlers.current.onToolMove?.(id, x, z),
        toolPose: (id, pose) => handlers.current.onToolPose?.(id, pose),
        cancel: () => handlers.current.cancel(),
        hover: setHover,
        placement: (info) =>
          setPlacement((before) =>
            JSON.stringify(before) === JSON.stringify(info) ? before : info,
          ),
        view: () => undefined,
        notice: (text) => handlers.current.notice(text),
        boardKey: (id, down) => handlers.current.boardKey(id, down),
        // The scene is built in steps and its shaders compiled between them. A quick one must
        // not flash a message: it shows only when the bench takes a while, and goes before it
        // appears.
        preparing: (on) => {
          window.clearTimeout(wait);
          if (!on || !alive) {
            setWaiting(false);
            return;
          }
          wait = window.setTimeout(() => setWaiting(true), 600);
        },
      });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      return;
    }
    stage.current = created;
    created.setPinLabels(true);
    created.coveredLeft = () => cardOverBench(element);
    const root = document.documentElement;
    const theme = () => created.setTheme({ dark: root.dataset.theme !== 'light' });
    theme();
    const observer = new MutationObserver(theme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      observer.disconnect();
      alive = false;
      window.clearTimeout(wait);
      created.dispose();
      stage.current = null;
    };
  }, []);

  useEffect(() => {
    stage.current?.sync({
      project,
      frame,
      solution,
      selected,
      pending,
      boardLeds,
      boardKeys,
      tools,
    });
  }, [project, frame, solution, selected, pending, boardLeds, boardKeys, tools]);
  useImperativeHandle(handle, () => ({
    fit: () => stage.current?.fit(),
    focus: () => host.current?.focus({ preventScroll: true }),
    toolForSensor: (kind, id) => {
      const placement = benchLayout(project).get(id);
      const def = placement?.part.kind.split(':')[1];
      return placement && def ? placeSensorTool(kind, def, placement) : null;
    },
  }));

  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== host.current) return;
    const current = stage.current;
    if (!current) return;
    if (event.code === 'KeyQ') current.rotate(1);
    else if (event.code === 'KeyE') current.rotate(-1);
    else if (event.key === '+' || event.key === '=') current.zoomBy(1.3);
    else if (event.key === '-') current.zoomBy(1 / 1.3);
    else if (event.key === '0') current.fit();
    else if (/^(Key[WASD]|Arrow|Shift)/.test(event.code)) current.key(event.code, true);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={host}
      className="bench"
      style={{ flex: 1 }}
      tabIndex={0}
      role="application"
      aria-label={t('Монтажный стол: плата, детали и провода')}
      onKeyDown={keyDown}
      onKeyUp={(event) => stage.current?.key(event.code, false)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(PART_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        const def = event.dataTransfer.getData(PART_DRAG_TYPE);
        if (!def) return;
        event.preventDefault();
        const part = circuitPart({ uid: '__drop', def, x: 0, y: 0, turn: 0, opts: {} });
        handlers.current.drop(def, stage.current?.dropAt(event, part) ?? null);
      }}
    >
      {failed && (
        <p className="bench-error" role="alert">
          {t('Не удалось запустить 3D-сцену (WebGL): {failed}', { failed })}
        </p>
      )}
      {waiting && <p className="bench-wait">{t('Готовим монтажный стол…')}</p>}
      <p className="bench-hint">
        <Cable size={14} />
        <span>{t('Тяните от контакта к контакту')}</span>
        <kbd>Q</kbd>
        <kbd>E</kbd>
        <span>{t('поворот')}</span>
      </p>
      {placement && (
        <div
          className={`bench-placement bench-placement-${placement.tone}`}
          role="status"
          aria-live="polite"
        >
          <strong>{placement.title}</strong>
          <span>{placement.detail}</span>
        </div>
      )}
      {hover && (
        <div className="bench-tooltip" role="tooltip" style={{ left: hover.x, top: hover.y }}>
          <strong>{hover.title}</strong>
          {hover.detail && <span>{hover.detail}</span>}
        </div>
      )}
      {children}
      {onTools && (
        <div
          className="bench-tools"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !toolsOpen) return;
            event.stopPropagation();
            setToolsOpen(false);
            toolsButton.current?.focus();
          }}
        >
          <button
            ref={toolsButton}
            type="button"
            className="bench-tools-button"
            aria-label={t('Воздействия на датчики')}
            aria-expanded={toolsOpen}
            aria-controls={toolsOpen ? toolsId : undefined}
            title={t('Воздействия на датчики')}
            onClick={() => setToolsOpen(!toolsOpen)}
          >
            <Wrench size={15} aria-hidden="true" />
            <span>{t('Воздействия')}</span>
          </button>
          {toolsOpen && (
            <div
              id={toolsId}
              className="bench-tools-list"
              role="group"
              aria-label={t('Воздействия на датчики')}
            >
              {sensorToolKinds.map((kind) => {
                const Icon = TOOL_ICONS[kind];
                const active = tools.some((tool) => tool.kind === kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (active) onTools(tools.filter((tool) => tool.kind !== kind));
                      else {
                        const point = stage.current?.viewCenter();
                        if (point) onTools([...tools, { ...point, id: kind, kind }]);
                      }
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {t(toolInfo[kind].name)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      <div className="bench-viewbar" role="toolbar" aria-label={t('Вид')}>
        <button
          type="button"
          aria-label={t('Подписи выводов')}
          aria-pressed={labels}
          title={t('Подписи выводов')}
          onClick={() => {
            setLabels(!labels);
            stage.current?.setPinLabels(!labels);
          }}
        >
          <Tag size={15} />
        </button>
        <button
          type="button"
          aria-label={t('Повернуть влево')}
          title={t('Повернуть влево · Q')}
          onClick={() => stage.current?.rotate(1)}
        >
          <RotateCcw size={15} />
        </button>
        <button
          type="button"
          aria-label={t('Повернуть вправо')}
          title={t('Повернуть вправо · E')}
          onClick={() => stage.current?.rotate(-1)}
        >
          <RotateCw size={15} />
        </button>
        <button
          type="button"
          aria-label={t('Уменьшить')}
          onClick={() => stage.current?.zoomBy(1 / 1.3)}
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          aria-label={t('Увеличить')}
          onClick={() => stage.current?.zoomBy(1.3)}
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          aria-label={t('Показать весь стол')}
          title={t('Показать всё · 0')}
          onClick={() => stage.current?.fit()}
        >
          <Maximize2 size={15} />
        </button>
      </div>
    </div>
  );
}
