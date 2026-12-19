import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Focus, Fullscreen, Maximize2, Minimize, Minus, Plus } from 'lucide-react';
import ELK, { type ELK as ElkEngine, type ElkNode, type ElkPort } from 'elkjs/lib/elk-api.js';
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { YosysCell, YosysNetlist } from '../../shared/types';
import { buildGraph, resourceCategory, type GraphNode, type GraphPort } from '../lib/netlist';
import { matchesSource } from '../hooks/useSourceNavigation';
import {
  friendlyCellName,
  getBusTapAnnotation,
  getHighlightedGraphItems,
} from '../lib/schematic-labels';
import { routeSchematic } from '../lib/schematic-routing';
import { addBusConnectors, clockBits, inlineConstants, wiresToRoute } from '../lib/schematic-buses';
import { constantText, getRtlSymbol, RtlSymbol } from './RtlSymbol';
import { useSchematicPresentation } from '../hooks/useSchematicPresentation';
import './schematic.css';
import { bitsLabel, countLabel, t } from '../lib/i18n';

export interface SchematicProps {
  allowPresentation?: boolean;
  netlist: YosysNetlist;
  moduleName: string;
  selectedCell?: string | null;
  onSelectCell: (name: string | null) => void;
  onSourceNavigate?: (file: string, line: number) => void;
  canNavigateSource?: (file: string) => boolean;
  highlightedSource?: { file: string; line: number } | null;
  sourceFiles?: readonly { name: string }[];
  highlightedBits?: number[];
  onSelectModule?: (moduleName: string) => void;
}

interface View {
  x: number;
  y: number;
  scale: number;
}
interface Size {
  width: number;
  height: number;
  top: number;
}
interface ManualView {
  view: View;
  size: Size;
}
const MAX_CELLS = 180;
const clampScale = (scale: number) => Math.max(0.001, Math.min(3, scale));

function fittedView(layout: ElkNode | null, size: Size, presenting: boolean): View {
  const width = layout?.width ?? 1;
  const height = layout?.height ?? 1;
  const available = size.height - size.top - (presenting ? 20 : 48);
  const scale = clampScale(
    Math.min((size.width - 48) / width, available / height, presenting ? 3 : 1),
  );
  return {
    scale,
    x: (size.width - width * scale) / 2,
    y: size.top + (available - height * scale) / 2,
  };
}

/**
 * The one ELK worker of the page. Its engine is a heavy script: a worker started for a single
 * layout answers in 150–190 ms, a warm one in about a millisecond. It is let go after a spell
 * in which nobody lays out a schematic.
 */
const ELK_IDLE_MS = 30_000;
type LayoutErrorListener = (message: string) => void;
let elk: ElkEngine | undefined;
let elkUsers = 0;
let elkIdle: number | undefined;
const elkListeners = new Set<LayoutErrorListener>();

/** Borrows the worker for one layout; the returned function gives it back. */
function keepElk(onError: LayoutErrorListener) {
  window.clearTimeout(elkIdle);
  elkIdle = undefined;
  elkUsers++;
  elkListeners.add(onError);
  if (!elk) {
    const engine = new ELK({
      workerFactory: () => {
        // ELK's worker is a classic script. Loading its API separately avoids a nested worker
        // and keeps the bundled GWT engine off the browser's main thread.
        const worker = new Worker(elkWorkerUrl);
        worker.onerror = (event) => {
          // Whatever this worker was asked is lost; the next layout starts a fresh one.
          engine.terminateWorker();
          if (elk === engine) elk = undefined;
          for (const listener of elkListeners)
            listener(event.message || t('Не удалось построить схему'));
        };
        return worker;
      },
    });
    elk = engine;
  }
  return {
    elk,
    release() {
      if (--elkUsers) return;
      elkIdle = window.setTimeout(() => {
        elkIdle = undefined;
        elk?.terminateWorker();
        elk = undefined;
      }, ELK_IDLE_MS);
    },
  };
}

function displayName(name: string, max = 23): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function blockPortLabel(port: GraphPort) {
  const name = displayName(port.name, 18) + (port.bits.length > 1 ? ` [${port.bits.length}]` : '');
  return port.constant === undefined ? name : `${name} = ${constantText(port.constant)}`;
}

function laneLabel(node: GraphNode, port: GraphPort) {
  const lane = displayName(port.name.slice(node.name.length).trim(), 17);
  return port.constant === undefined ? lane : `${lane} = ${constantText(port.constant)}`;
}

function blockWidth(node: GraphNode) {
  const textWidth = (text: string) => Math.ceil(text.length * 7.6);
  if (node.kind !== 'cell')
    return Math.max(128, textWidth(displayName(node.name, 28)) + 28, textWidth(node.type) + 24);
  // Reserve independent columns for pins sharing a row on opposite sides of the block.
  let left = 0;
  let right = 0;
  for (const port of node.ports) {
    const width = textWidth(blockPortLabel(port));
    if (port.direction === 'output') right = Math.max(right, width);
    else left = Math.max(left, width);
  }
  return Math.max(
    190,
    left + right + 44,
    textWidth(displayName(node.type, 30)) + 48,
    textWidth(displayName(friendlyCellName(node.name), 30)) + 28,
  );
}

function makeElkNode(node: GraphNode, yosysCell?: YosysCell): ElkNode {
  if (node.kind === 'bus') {
    const labels = node.ports.slice(1).map((port) => laneLabel(node, port));
    const height = labels.length * 26 + 8;
    const width = Math.ceil(Math.max(...labels.map((label) => label.length)) * 7.6) + 26;
    return {
      id: node.id,
      width,
      height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: node.ports.map((port, index) => ({
        id: port.id,
        width: 0,
        height: 0,
        x: port.direction === 'output' ? width : 0,
        y: index ? 17 + (index - 1) * 26 : height / 2,
        layoutOptions: { 'elk.port.side': port.direction === 'output' ? 'EAST' : 'WEST' },
      })),
    };
  }
  const symbol = getRtlSymbol(node, yosysCell);
  if (symbol)
    return {
      id: node.id,
      width: symbol.width,
      height: symbol.height,
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: symbol.ports.map((port) => ({
        id: port.id,
        width: 0,
        height: 0,
        x: port.x,
        y: port.y,
        layoutOptions: { 'elk.port.side': port.side },
      })),
    };
  const cell = node.kind === 'cell';
  const inputs = node.ports.filter((port) => port.direction !== 'output').length;
  const outputs = node.ports.filter((port) => port.direction === 'output').length;
  const width = blockWidth(node);
  const height = cell ? Math.max(96, Math.max(inputs, outputs) * 22 + 72) : 54;
  let inputIndex = 0;
  let outputIndex = 0;
  return {
    id: node.id,
    width,
    height,
    layoutOptions: {
      'elk.portConstraints': 'FIXED_POS',
      'elk.layered.layering.layerConstraint':
        node.kind === 'input' || node.kind === 'constant' || node.kind === 'undriven'
          ? 'FIRST'
          : node.kind === 'output'
            ? 'LAST'
            : 'NONE',
    },
    ports: node.ports.map((port) => {
      const output = port.direction === 'output';
      const index = output ? outputIndex++ : inputIndex++;
      return {
        id: port.id,
        width: 0,
        height: 0,
        x: output ? width : 0,
        y: cell ? 52 + index * 22 : height / 2,
        layoutOptions: { 'elk.port.side': output ? 'EAST' : 'WEST' },
      };
    }),
  };
}

export function Schematic({
  allowPresentation,
  netlist,
  moduleName,
  selectedCell,
  onSelectCell,
  onSourceNavigate,
  canNavigateSource,
  highlightedSource,
  sourceFiles,
  highlightedBits,
  onSelectModule,
}: SchematicProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { presenting, toggle, toggleRef } = useSchematicPresentation(containerRef);
  const [size, setSize] = useState({ width: 800, height: 500, top: 76 });
  const [layout, setLayout] = useState<ElkNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Zooming and panning on the projector must not move the editor's viewport.
  const [inlineView, setInlineView] = useState<ManualView>();
  const [presentationView, setPresentationView] = useState<ManualView>();
  const manual = presenting ? presentationView : inlineView;
  const setManual = presenting ? setPresentationView : setInlineView;
  function currentView(saved?: ManualView) {
    return saved && saved.size.width === size.width && saved.size.height === size.height
      ? saved.view
      : fittedView(layout, size, presenting);
  }
  const view = currentView(manual);
  const gridStep = Math.max(18, 20 * view.scale);
  const [activeEdge, setActiveEdge] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    x: number;
    y: number;
    view: View;
    moved: boolean;
    target: string | null;
    edge: string | null;
  } | null>(null);
  const selectedIndex = selectedCell
    ? Object.keys(netlist.modules[moduleName]?.cells ?? {}).indexOf(selectedCell)
    : -1;
  const hiddenSelection = selectedIndex >= MAX_CELLS ? selectedCell : null;
  const net = useMemo(
    () => buildGraph(netlist, moduleName, { maxCells: MAX_CELLS, selectedCell: hiddenSelection }),
    [netlist, moduleName, hiddenSelection],
  );
  const graph = useMemo(() => inlineConstants(addBusConnectors(net)), [net]);
  const clocks = useMemo(() => clockBits(net), [net]);
  const logicalEdges = useMemo(() => new Map(net.edges.map((edge) => [edge.id, edge])), [net]);
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);
  const edgeMap = useMemo(() => new Map(graph.edges.map((edge) => [edge.id, edge])), [graph]);
  const highlighted = useMemo(
    () => getHighlightedGraphItems(graph, highlightedBits),
    [graph, highlightedBits],
  );
  const portMap = useMemo(
    () =>
      new Map(graph.nodes.flatMap((node) => node.ports.map((port) => [port.id, port] as const))),
    [graph],
  );

  const drawing = useMemo(
    () => layout && routeSchematic(layout, edgeMap, portMap),
    [layout, edgeMap, portMap],
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const banner = element.querySelector<HTMLElement>('.schematic-limit');
    const observer = new ResizeObserver(() => {
      const top = banner ? banner.offsetTop + banner.offsetHeight + 10 : 76;
      setSize({ width: element.clientWidth, height: element.clientHeight, top });
    });
    observer.observe(element);
    if (banner) observer.observe(banner);
    return () => observer.disconnect();
  }, [graph]);

  useEffect(() => {
    setLayout(null);
    setInlineView(undefined);
    setPresentationView(undefined);
    setError(null);
    setActiveEdge(null);
    let disposed = false;
    const { elk: engine, release } = keepElk((message) => {
      if (!disposed) setError(message);
    });
    const graphToLayOut: ElkNode = {
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.layered.spacing.nodeNodeBetweenLayers': '90',
        'elk.spacing.nodeNode': '35',
        'elk.spacing.edgeNode': '24',
        'elk.spacing.edgeEdge': '24',
        'elk.layered.spacing.edgeEdgeBetweenLayers': '18',
        'elk.layered.spacing.edgeNodeBetweenLayers': '28',
        'elk.padding': '[top=35,left=35,bottom=35,right=35]',
      },
      children: graph.nodes.map((node) =>
        makeElkNode(
          node,
          node.cellName ? netlist.modules[moduleName]?.cells[node.cellName] : undefined,
        ),
      ),
      edges: wiresToRoute(graph.edges, portMap).map((edge) => ({
        id: edge.id,
        sources: [edge.sourcePort],
        targets: [edge.targetPort],
      })),
    };
    // Posted once the effect has settled. The worker takes layouts in turn, and one nobody
    // waits for any more (React's development run of every effect twice, a module switched away
    // in the same tick) must not stand in front of the real one.
    queueMicrotask(() => {
      if (disposed) return;
      void engine
        .layout(graphToLayOut)
        .then((result) => {
          if (!disposed) setLayout(result);
        })
        .catch((reason) => {
          if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
        });
    });
    return () => {
      disposed = true;
      release();
    };
  }, [graph, netlist, moduleName, portMap]);

  function setView(next: View) {
    setManual({ view: next, size });
  }

  function zoom(multiplier: number, anchorX = size.width / 2, anchorY = size.height / 2) {
    setManual((saved) => {
      const previous = currentView(saved);
      const minimum = Math.min(0.04, fittedView(layout, size, presenting).scale);
      const scale = Math.max(minimum, clampScale(previous.scale * multiplier));
      return {
        size,
        view: {
          scale,
          x: anchorX - ((anchorX - previous.x) * scale) / previous.scale,
          y: anchorY - ((anchorY - previous.y) * scale) / previous.scale,
        },
      };
    });
  }

  function focusSelection() {
    const node = layout?.children?.find((item) => item.id === `cell:${selectedCell}`);
    if (!node) return;
    const scale = presenting ? Math.max(1.2, view.scale) : Math.max(0.7, Math.min(view.scale, 1.2));
    setView({
      scale,
      x: size.width / 2 - ((node.x ?? 0) + (node.width ?? 0) / 2) * scale,
      y: size.height / 2 - ((node.y ?? 0) + (node.height ?? 0) / 2) * scale,
    });
  }

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    const target =
      event.target instanceof Element
        ? (event.target.closest('[data-cell]')?.getAttribute('data-cell') ?? null)
        : null;
    const edge =
      event.target instanceof Element
        ? (event.target.closest('[data-edge]')?.getAttribute('data-edge') ?? null)
        : null;
    drag.current = { x: event.clientX, y: event.clientY, view, moved: false, target, edge };
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) {
      drag.current.moved = true;
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (drag.current.moved)
      setView({ ...drag.current.view, x: drag.current.view.x + dx, y: drag.current.view.y + dy });
  }

  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (current && !current.moved) {
      if (current.target) onSelectCell(current.target);
      else if (current.edge) setActiveEdge(current.edge);
      else {
        onSelectCell(null);
        setActiveEdge(null);
      }
    }
  }

  const selectedNodeId = selectedCell ? `cell:${selectedCell}` : null;
  const active = activeEdge ? (logicalEdges.get(activeEdge) ?? edgeMap.get(activeEdge)) : null;
  const activeTap = active
    ? getBusTapAnnotation(active, portMap.get(active.sourcePort), portMap.get(active.targetPort))
    : null;
  const presentationLabel = presenting ? t('Выйти из полноэкранного режима') : t('На весь экран');

  return (
    <div
      className={`schematic-root${presenting ? ' is-presenting' : ''}`}
      ref={containerRef}
      role={presenting ? 'dialog' : undefined}
      aria-modal={presenting || undefined}
      aria-label={presenting ? t('Схема модуля {module}', { module: moduleName }) : undefined}
    >
      <div className="schematic-toolbar">
        <div className="schematic-summary">
          <span>{moduleName}</span>
          <small>
            {countLabel(graph.totalCells, ['элемент', 'элемента', 'элементов'])} ·{' '}
            {countLabel(net.edges.length, ['связь', 'связи', 'связей'])}
          </small>
        </div>
        <div className="schematic-tools">
          <button
            type="button"
            onClick={() => zoom(1 / 1.25)}
            title={t('Уменьшить')}
            aria-label={t('Уменьшить')}
          >
            <Minus size={15} />
          </button>
          <span className="schematic-scale">{Math.round(view.scale * 100)}%</span>
          <button
            type="button"
            onClick={() => zoom(1.25)}
            title={t('Увеличить')}
            aria-label={t('Увеличить')}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            onClick={() => setManual(undefined)}
            title={t('Показать всю схему')}
            aria-label={t('Показать всю схему')}
          >
            <Maximize2 size={15} />
          </button>
          <button
            type="button"
            onClick={focusSelection}
            disabled={!selectedCell}
            title={t('Найти выбранный элемент')}
            aria-label={t('Найти выбранный элемент')}
          >
            <Focus size={15} />
          </button>
          {allowPresentation && (layout || presenting) && (
            <button
              type="button"
              className="schematic-presentation"
              ref={toggleRef}
              onClick={() => {
                if (!presenting) setPresentationView(undefined);
                void toggle();
              }}
              title={presenting ? `${presentationLabel} (Esc)` : presentationLabel}
              aria-label={presentationLabel}
            >
              {presenting ? <Minimize size={16} /> : <Fullscreen size={16} />}
              <span>{presenting ? 'Esc' : presentationLabel}</span>
            </button>
          )}
        </div>
      </div>
      {(graph.hiddenCells > 0 || graph.hiddenEdges > 0) && (
        <div className="schematic-limit" role="status">
          {t('Показано {shown} из {total} элементов.', {
            shown: graph.totalCells - graph.hiddenCells,
            total: graph.totalCells,
          })}{' '}
          {graph.hiddenCells > 0
            ? t('Связи со скрытыми элементами опущены. Откройте вложенный модуль для подробностей.')
            : t('{count} связей опущено.', { count: graph.hiddenEdges })}
        </div>
      )}
      {error ? (
        <div className="schematic-message schematic-error">
          {t('Не удалось построить схему')}: {error}
        </div>
      ) : !layout ? (
        <div className="schematic-message" role="status">
          {t('Раскладываем элементы…')}
        </div>
      ) : (
        <svg
          data-fit={
            !(manual && manual.size.width === size.width && manual.size.height === size.height)
          }
          className={`schematic-canvas ${dragging ? 'is-dragging' : ''}`}
          width="100%"
          height="100%"
          role="group"
          aria-label={t('Схема модуля {module}', { module: moduleName })}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={() => {
            drag.current = null;
            setDragging(false);
          }}
          onWheel={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            zoom(
              event.deltaY > 0 ? 1 / 1.12 : 1.12,
              event.clientX - rect.left,
              event.clientY - rect.top,
            );
          }}
        >
          <defs>
            <pattern
              id="schematic-grid"
              width={gridStep}
              height={gridStep}
              patternUnits="userSpaceOnUse"
              x={view.x}
              y={view.y}
            >
              <circle cx="1" cy="1" r="0.7" fill="var(--border, #233142)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#schematic-grid)" />
          <g transform={`translate(${view.x},${view.y}) scale(${view.scale})`}>
            {drawing?.routes.map(({ data, tap, paths }) => {
              const original = logicalEdges.get(data.id);
              const annotation =
                original &&
                (original.sourcePort !== data.sourcePort || original.targetPort !== data.targetPort)
                  ? getBusTapAnnotation(
                      original,
                      portMap.get(original.sourcePort),
                      portMap.get(original.targetPort),
                    )
                  : tap;
              const highlight =
                highlighted.edges.has(data.id) ||
                activeEdge === data.id ||
                original?.source === selectedNodeId ||
                original?.target === selectedNodeId ||
                data.source === selectedNodeId ||
                data.target === selectedNodeId;
              return (
                <g
                  key={data.id}
                  data-edge={data.id}
                  data-source-port={data.sourcePort}
                  data-target-port={data.targetPort}
                  data-bus-slice={annotation?.label}
                  className={`schematic-edge ${highlight ? 'is-highlighted' : ''}`}
                  onClick={() => setActiveEdge(data.id)}
                >
                  <title>
                    {annotation?.description ??
                      `${data.label || t('Связь')} · ${bitsLabel(data.width)}`}{' '}
                    · ID: {data.bits.join(', ')}
                  </title>
                  {paths.map((path, index) => (
                    <g key={index}>
                      <path d={path} className="schematic-edge-hit" />
                      <path d={path} className="schematic-edge-clearance" />
                      <path
                        d={path}
                        className={`schematic-edge-line${data.width > 1 ? ' is-bus' : ''}${
                          data.bits.every((bit) => typeof bit === 'number' && clocks.has(bit))
                            ? ' is-clock'
                            : ''
                        }`}
                      />
                    </g>
                  ))}
                </g>
              );
            })}
            <g className="schematic-junctions" pointerEvents="none">
              {drawing?.junctions.map(({ x, y }) => (
                <circle key={`${x},${y}`} cx={x} cy={y} r={3.5} />
              ))}
            </g>
            <g className="schematic-edge-labels" pointerEvents="none">
              {drawing?.labels.map(({ x, y, text }) => (
                <text
                  key={`${x},${y}`}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  className="schematic-bus-width"
                >
                  {text}
                </text>
              ))}
            </g>
            {layout.children?.map((position) => {
              const node = nodeMap.get(position.id);
              if (!node) return null;
              const selected = !!node.cellName && node.cellName === selectedCell;
              const sourceHighlighted =
                matchesSource(node.source, highlightedSource, sourceFiles) ||
                highlighted.nodes.has(node.id);
              const navigableSource = node.source.find(
                (item) => !canNavigateSource || canNavigateSource(item.file),
              );
              const kindClass =
                node.kind === 'cell' ? resourceCategory(node.type).toLowerCase() : node.kind;
              const symbol = getRtlSymbol(
                node,
                node.cellName ? netlist.modules[moduleName]?.cells[node.cellName] : undefined,
              );
              const width = position.width ?? 190;
              const height = position.height ?? 88;
              if (node.kind === 'bus') {
                const split = node.type === 'split';
                // The rail faces the whole bus; each lane leaves it by a slanted tap.
                const rail = split ? 6 : width - 6;
                const toward = split ? 1 : -1;
                const main = position.ports?.find((port) => port.id === node.ports[0].id);
                return (
                  <g
                    key={node.id}
                    className="schematic-node kind-bus"
                    transform={`translate(${position.x},${position.y})`}
                  >
                    <title>
                      {node.name} · {bitsLabel(node.ports[0].bits.length)} ·{' '}
                      {split ? t('разбор шины на разряды') : t('сборка шины из разрядов')}
                    </title>
                    <rect className="schematic-bus-hit" width={width} height={height} />
                    {position.ports?.map((port) => {
                      const pin = node.ports.find((item) => item.id === port.id)!;
                      const lane = pin !== node.ports[0];
                      const y = port.y ?? 0;
                      const bend = y > height / 2 ? -8 : 8;
                      return (
                        <g key={port.id}>
                          <title>
                            {pin.name}
                            {pin.constant === undefined ? '' : ` = ${pin.constant}`} ·{' '}
                            {bitsLabel(pin.bits.length)}
                          </title>
                          {lane && (
                            <path
                              className={`schematic-bus-tap-line${pin.bits.length > 1 ? ' is-bus' : ''}`}
                              d={`M${port.x},${y} H${rail + toward * 9} L${rail},${y + bend}`}
                            />
                          )}
                          <circle
                            data-port={port.id}
                            className="schematic-port"
                            cx={port.x}
                            cy={y}
                            r={2.5}
                          />
                          {lane && (
                            <text
                              className="schematic-port-label"
                              x={width / 2 + toward * 4}
                              y={y - 4}
                              textAnchor="middle"
                            >
                              {laneLabel(node, pin)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                    {/* The lanes bend towards the middle, so the rail spans their bends. */}
                    <path
                      className="schematic-bus-rail"
                      d={`M${main?.x ?? 0},${main?.y ?? height / 2} H${rail} M${rail},12 V${height - 12}`}
                    />
                  </g>
                );
              }
              return (
                <g
                  key={node.id}
                  data-cell={node.cellName}
                  transform={`translate(${position.x ?? 0},${position.y ?? 0})`}
                  className={`schematic-node kind-${kindClass} ${symbol ? 'is-rtl' : ''} ${selected ? 'is-selected' : ''} ${sourceHighlighted ? 'source-highlighted' : ''}`}
                  role={node.cellName ? 'button' : undefined}
                  tabIndex={node.cellName ? 0 : undefined}
                  aria-label={`${node.name}, ${node.type}`}
                  onKeyDown={(event) => {
                    if (node.cellName && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                      onSelectCell(node.cellName);
                    }
                  }}
                  onDoubleClick={() => {
                    if (node.moduleName && onSelectModule) onSelectModule(node.moduleName);
                    else if (navigableSource && onSourceNavigate)
                      onSourceNavigate(navigableSource.file, navigableSource.line);
                  }}
                >
                  <title>
                    {[
                      node.name,
                      node.type,
                      ...node.source.map((item) =>
                        item.viaRegister
                          ? `${t('Код управляемого регистра')} · ${item.file}:${item.line}`
                          : `${item.file}:${item.line}`,
                      ),
                      ...(node.moduleName
                        ? [t('Двойной щелчок: открыть модуль')]
                        : navigableSource
                          ? [t('Двойной щелчок: открыть исходник')]
                          : []),
                    ].join('\n')}
                  </title>
                  {symbol ? (
                    <RtlSymbol node={node} spec={symbol} />
                  ) : (
                    <>
                      <rect
                        className="schematic-node-body"
                        width={width}
                        height={height}
                        rx={node.kind === 'cell' ? 8 : 15}
                      />
                      {node.kind === 'cell' ? (
                        <>
                          <path d={`M0,37 H${width}`} className="schematic-node-divider" />
                          <text x={12} y={23} className="schematic-node-type">
                            {displayName(node.type, 30)}
                          </text>
                          <text x={12} y={height - 12} className="schematic-node-name">
                            {displayName(friendlyCellName(node.name), 30)}
                          </text>
                          {node.moduleName && (
                            <text
                              x={width - 14}
                              y={24}
                              textAnchor="end"
                              className="schematic-module-mark"
                            >
                              ↗
                            </text>
                          )}
                        </>
                      ) : (
                        <>
                          <text
                            x={width / 2}
                            y={23}
                            textAnchor="middle"
                            className="schematic-node-type"
                          >
                            {displayName(node.name, 28)}
                          </text>
                          <text
                            x={width / 2}
                            y={41}
                            textAnchor="middle"
                            className="schematic-node-name"
                          >
                            {node.type}
                          </text>
                        </>
                      )}
                      {position.ports?.map((port: ElkPort) => {
                        const data = node.ports.find((item) => item.id === port.id);
                        if (!data) return null;
                        const input = data.direction !== 'output';
                        const x = (port.x ?? (input ? 0 : width)) + (port.width ?? 6) / 2;
                        const y = (port.y ?? height / 2) + (port.height ?? 6) / 2;
                        return (
                          <g key={port.id}>
                            {data.bits.length > 1 ? (
                              <path
                                data-port={port.id}
                                d={`M${x - 4},${y + 5} L${x + 4},${y - 5}`}
                                className="schematic-bus-terminal"
                              />
                            ) : (
                              <circle
                                data-port={port.id}
                                cx={x}
                                cy={y}
                                r={3}
                                className="schematic-port"
                              />
                            )}
                            <title>
                              {data.name}: {bitsLabel(data.bits.length)}
                              {data.bits.length > 1
                                ? ` · ${t('ветви с индексами подключают отдельные разряды шины')}`
                                : ''}
                            </title>
                            {node.kind === 'cell' && (
                              <text
                                x={input ? 10 : width - 10}
                                y={y + 3}
                                textAnchor={input ? 'start' : 'end'}
                                className="schematic-port-label"
                              >
                                {blockPortLabel(data)}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {active ? (
        <div className="schematic-edge-info" title={activeTap?.description}>
          <strong>{activeTap?.label ?? (active.label || t('Связь'))}</strong>
          <span>
            {bitsLabel(active.width)}
            {activeTap ? ` · ${t('разряды шины')}` : ''} · ID: {active.bits.slice(0, 12).join(', ')}
            {active.bits.length > 12 ? '…' : ''}
          </span>
          <button
            type="button"
            onClick={() => setActiveEdge(null)}
            aria-label={t('Закрыть сведения о связи')}
          >
            ×
          </button>
        </div>
      ) : !presenting ? (
        <div className="schematic-hint">
          {t('Колесо — масштаб · перетаскивание — перемещение · щелчок — выбрать элемент')}
        </div>
      ) : null}
    </div>
  );
}

export default Schematic;
