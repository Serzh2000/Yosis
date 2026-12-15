import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Focus, Maximize2, Minus, Plus, ScanSearch } from 'lucide-react';
import type { PlacedCell, PlacementMap, PlacementTile } from '../../shared/physical';
import {
  FF_SLOTS,
  LUT_SLOTS,
  axisStep,
  chipLayers,
  dominantLayer,
  fitBounds,
  isBorderTile,
  logicBounds,
  mainClusterBounds,
  layerOfCell,
  memoryColumns,
  moduleSummaries,
  slotName,
  tileAt,
  tileSummary,
  visibleTiles,
  zoomAt,
  type ChipLayer,
  type ChipView,
  type TileBounds,
} from '../lib/chip-map';
import { describeCell, visibleName } from '../lib/chip-cells';
import { clampCanvas } from '../lib/canvas-view';
import './chip-map.css';
import { t } from '../lib/i18n';

const AXIS_X = 30;
const AXIS_Y = 20;
const layerColor = Object.fromEntries(chipLayers.map((layer) => [layer.id, layer.color])) as Record<
  ChipLayer,
  string
>;
const shortName = (cell: PlacedCell) => cell.name.slice(cell.name.lastIndexOf('.') + 1);

export function ChipMap({
  map,
  artifactName,
  selected,
  onSelect,
  before,
  after,
}: {
  map: PlacementMap;
  artifactName: string;
  selected: string | null;
  onSelect: (key: string | null) => void;
  /** Shown at the top of the side column (the picked tile). */
  before?: ReactNode;
  /** Shown below the module list (the placement result). */
  after?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mini = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; view: ChipView; moved: boolean } | null>(null);
  const [size, setSize] = useState({ width: 640, height: 420 });
  const [view, setRawView] = useState<ChipView>({ scale: 10, x: 0, y: 0 });
  // Redraw when the page theme flips: the map takes its palette from CSS variables.
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeTick((n) => n + 1));
    // The wrapper and the root both carry the theme; watch both so the redraw sees the final one.
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
      subtree: true,
    });
    return () => observer.disconnect();
  }, []);
  const [layers, setLayers] = useState<Set<ChipLayer>>(
    () => new Set<ChipLayer>(['logic', 'registers', 'memory', 'pins']),
  );
  const [module, setModule] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; px: number; py: number } | null>(null);
  const used = useMemo(() => logicBounds(map), [map]);
  // What the first view shows: the body of the design, not every far-away single cell.
  const body = useMemo(() => mainClusterBounds(map), [map]);
  const whole: TileBounds = useMemo(
    () => ({ minX: 0, minY: 0, maxX: map.maxX, maxY: map.maxY }),
    [map.maxX, map.maxY],
  );
  const modules = useMemo(() => moduleSummaries(map), [map]);
  const columns = useMemo(() => memoryColumns(map), [map]);
  const tiles = useMemo(
    () => new Map(map.tiles.map((tile) => [`${tile.x},${tile.y}`, tile] as const)),
    [map],
  );
  const maxRouting = useMemo(
    () => Math.max(1, ...map.tiles.map((tile) => tile.routingPips)),
    [map],
  );
  const moduleTiles = useMemo(
    () =>
      new Set(
        module
          ? map.cells
              .filter((cell) => cell.hierarchy === module)
              .map((cell) => `${cell.x},${cell.y}`)
          : [],
      ),
    [map, module],
  );
  const viewport = useMemo(
    () => ({ width: Math.max(1, size.width - AXIS_X), height: Math.max(1, size.height - AXIS_Y) }),
    [size],
  );
  // The view is locked to the die: at least a third of the viewport (or the whole die, when it
  // is smaller) always stays on screen, so the chip can never be dragged out of reach.
  const lockRef = useRef({
    width: viewport.width,
    height: viewport.height,
    maxX: map.maxX,
    maxY: map.maxY,
  });
  lockRef.current = {
    width: viewport.width,
    height: viewport.height,
    maxX: map.maxX,
    maxY: map.maxY,
  };
  // A fit (first view, «Моя логика», «Весь кристалл») is re-applied when the frame is resized,
  // until the learner pans or zooms by hand.
  const autoFit = useRef<((width: number, height: number) => ChipView) | null>(null);
  const fitting = useRef(false);
  const setView = useCallback((next: ChipView | ((previous: ChipView) => ChipView)) => {
    if (!fitting.current) autoFit.current = null;
    setRawView((previous) => {
      const requested = typeof next === 'function' ? next(previous) : next;
      const { width, height, maxX, maxY } = lockRef.current;
      return clampCanvas(requested, width, height, {
        x: 0,
        y: 0,
        width: maxX + 1,
        height: maxY + 1,
      });
    });
  }, []);
  const applyFit = useCallback(
    (make: (width: number, height: number) => ChipView) => {
      autoFit.current = make;
      fitting.current = true;
      setView(make(lockRef.current.width, lockRef.current.height));
      fitting.current = false;
      autoFit.current = make;
    },
    [setView],
  );
  const fit = useCallback(
    (bounds: TileBounds, margin = 1.5) =>
      applyFit((width, height) => fitBounds(bounds, width, height, margin)),
    [applyFit],
  );
  useEffect(() => {
    const make = autoFit.current;
    if (!make) return;
    fitting.current = true;
    setView(make(viewport.width, viewport.height));
    fitting.current = false;
    autoFit.current = make;
  }, [viewport, setView]);

  // Size follows the container.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      measured.current = entry.contentRect.width > 50;
      setSize({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // First display of a result: zoom to the used area (a tiny design on a big die is easy to find).
  const fittedFor = useRef<PlacementMap | null>(null);
  const measured = useRef(false);
  useEffect(() => {
    if (fittedFor.current === map || !measured.current) return;
    fittedFor.current = map;
    applyFit((width, height) => fitBounds(body ?? whole, width, height, body ? 2 : 0.5, 72));
  }, [map, size, body, whole, applyFit]);

  function toggleLayer(id: ChipLayer) {
    setLayers((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function focusTiles(bounds: TileBounds | null) {
    if (bounds) fit(bounds, 3);
  }
  function boundsOf(keys: Iterable<string>): TileBounds | null {
    const points = [...keys].map((key) => key.split(',').map(Number));
    if (!points.length) return null;
    return {
      minX: Math.min(...points.map(([x]) => x)),
      maxX: Math.max(...points.map(([x]) => x)),
      minY: Math.min(...points.map(([, y]) => y)),
      maxY: Math.max(...points.map(([, y]) => y)),
    };
  }
  const selectionBounds = selected ? boundsOf([selected]) : module ? boundsOf(moduleTiles) : null;

  // Drawing ---------------------------------------------------------------------------------
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    element.width = Math.round(size.width * dpr);
    element.height = Math.round(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(element);
    const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const bg = color('--chip-bg', '#222');
    const dieColor = color('--chip-empty', '#333');
    const line = color('--chip-line', '#555');
    const text = color('--chip-text', '#fff');
    const soft = color('--chip-soft', '#ccc');
    const accent = color('--chip-accent', '#bbd88b');
    const panel = color('--chip-panel', '#222');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(AXIS_X, AXIS_Y, viewport.width, viewport.height);
    ctx.clip();
    ctx.translate(AXIS_X, AXIS_Y);
    const { scale } = view;
    const visible = visibleTiles(view, viewport.width, viewport.height);
    const x0 = Math.max(0, visible.minX);
    const y0 = Math.max(0, visible.minY);
    const x1 = Math.min(map.maxX, visible.maxX);
    const y1 = Math.min(map.maxY, visible.maxY);
    // The die: every tile is a separate cell, so the structure is visible at any zoom.
    const gapPx = scale >= 14 ? 1.5 : scale >= 7 ? 1 : 0.5;
    const ioColor = color('--chip-io', '#8a7a4a');
    const logicColor = color('--chip-logic', '#2a2c2e');
    ctx.fillStyle = bg;
    ctx.fillRect(view.x - 2, view.y - 2, (map.maxX + 1) * scale + 4, (map.maxY + 1) * scale + 4);
    // Far out the die is drawn as a chip, not as 3000 squares: a plate, a faint fabric,
    // the I/O ring and the memory columns. Your own tiles glow on it.
    const overview = scale < 16;
    if (overview) {
      const dieX = view.x;
      const dieY = view.y;
      const dieW = (map.maxX + 1) * scale;
      const dieH = (map.maxY + 1) * scale;
      const plate = ctx.createLinearGradient(dieX, dieY, dieX + dieW, dieY + dieH);
      plate.addColorStop(0, color('--chip-plate-a', '#1b2023'));
      plate.addColorStop(1, color('--chip-plate-b', '#111416'));
      ctx.fillStyle = plate;
      ctx.beginPath();
      ctx.roundRect(dieX, dieY, dieW, dieH, Math.min(14, scale * 1.5));
      ctx.fill();
      ctx.save();
      ctx.clip();
      // The fabric: a faint grid, stronger every 8 tiles.
      for (let i = 0; i <= Math.max(map.maxX, map.maxY) + 1; i++) {
        ctx.strokeStyle =
          i % 8 === 0 ? color('--chip-grid-major', '#333') : color('--chip-grid-minor', '#222');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(dieX + i * scale) + 0.5, dieY);
        ctx.lineTo(Math.round(dieX + i * scale) + 0.5, dieY + dieH);
        ctx.moveTo(dieX, Math.round(dieY + i * scale) + 0.5);
        ctx.lineTo(dieX + dieW, Math.round(dieY + i * scale) + 0.5);
        ctx.stroke();
      }
      if (layers.has('memory'))
        for (const column of columns) {
          ctx.fillStyle = color('--chip-stripe', 'rgba(165,138,189,0.13)');
          ctx.fillRect(dieX + column * scale, dieY + scale, scale, dieH - scale * 2);
        }
      if (layers.has('pins')) {
        // The I/O ring: a band of pads around the edge.
        ctx.fillStyle = color('--chip-pad', '#6f6335');
        const pad = Math.max(2, scale - 2);
        for (let i = 0; i <= map.maxX; i++) {
          ctx.fillRect(dieX + i * scale + 1, dieY + 1, pad, pad);
          ctx.fillRect(dieX + i * scale + 1, dieY + dieH - scale + 1, pad, pad);
        }
        for (let i = 1; i < map.maxY; i++) {
          ctx.fillRect(dieX + 1, dieY + i * scale + 1, pad, pad);
          ctx.fillRect(dieX + dieW - scale + 1, dieY + i * scale + 1, pad, pad);
        }
      }
      ctx.restore();
      ctx.strokeStyle = color('--chip-edge', '#555');
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(dieX, dieY, dieW, dieH, Math.min(14, scale * 1.5));
      ctx.stroke();
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (overview) continue;
        const edge = x === 0 || y === 0 || x === map.maxX || y === map.maxY;
        if (edge && !layers.has('pins')) continue;
        ctx.fillStyle = edge
          ? ioColor
          : columns.includes(x) && layers.has('memory')
            ? dieColor
            : logicColor;
        roundTile(
          ctx,
          view.x + x * scale + gapPx,
          view.y + y * scale + gapPx,
          scale - gapPx * 2,
          scale - gapPx * 2,
          scale,
        );
      }
    }
    void line;
    // Used tiles.
    const dimmed = module !== null;
    for (const tile of map.tiles) {
      if (tile.x < x0 || tile.x > x1 || tile.y < y0 || tile.y > y1) continue;
      const summary = tileSummary(tile);
      const layer = dominantLayer(summary, layers);
      const heat = layers.has('routing') && tile.routingPips > 0;
      if (!layer && !heat) continue;
      const px = view.x + tile.x * scale;
      const py = view.y + tile.y * scale;
      const key = `${tile.x},${tile.y}`;
      ctx.globalAlpha = dimmed && !moduleTiles.has(key) ? 0.3 : 1;
      if (heat) {
        const level = Math.sqrt(tile.routingPips / maxRouting);
        ctx.fillStyle = layer ? panel : layerColor.routing;
        if (!layer) {
          ctx.globalAlpha *= 0.25 + 0.7 * level;
          ctx.fillRect(px + 1, py + 1, scale - 2, scale - 2);
          ctx.globalAlpha = dimmed && !moduleTiles.has(key) ? 0.3 : 1;
        }
      }
      if (layer && overview) {
        // A lit tile: bigger than its cell so a handful of tiles is still easy to find.
        const size = Math.max(scale, 9);
        const cx = px + scale / 2;
        const cy = py + scale / 2;
        ctx.save();
        ctx.shadowColor = layerColor[layer];
        ctx.shadowBlur = 14;
        ctx.fillStyle = layerColor[layer];
        ctx.beginPath();
        ctx.roundRect(cx - size / 2, cy - size / 2, size, size, 3);
        ctx.fill();
        ctx.restore();
      } else if (layer) {
        if (scale >= 34) drawSlots(ctx, tile, px, py, scale, layers, soft, panel, text);
        else {
          // Fuller tiles are more saturated: 14 slots (8 LUT + 6 DFF) is a full logic tile.
          const fill = Math.min(1, summary.total / 14);
          ctx.fillStyle = layerColor[layer];
          ctx.globalAlpha *= 0.55 + 0.45 * fill;
          roundTile(ctx, px + gapPx, py + gapPx, scale - gapPx * 2, scale - gapPx * 2, scale);
          ctx.globalAlpha = dimmed && !moduleTiles.has(key) ? 0.3 : 1;
        }
      }
      if (heat && layer) {
        ctx.fillStyle = layerColor.routing;
        ctx.globalAlpha *= 0.4 + 0.6 * Math.sqrt(tile.routingPips / maxRouting);
        ctx.fillRect(
          px + 1,
          py + scale - Math.max(3, scale * 0.14) - 1,
          scale - 2,
          Math.max(3, scale * 0.14),
        );
      }
      ctx.globalAlpha = 1;
    }
    if (overview && body) {
      // Where your design sits, named: a dashed frame and a label.
      const pad = 1.6 * scale;
      const fx = view.x + body.minX * scale - pad;
      const fy = view.y + body.minY * scale - pad;
      const fw = (body.maxX - body.minX + 1) * scale + pad * 2;
      const fh = (body.maxY - body.minY + 1) * scale + pad * 2;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(fx, fy, fw, fh, 8);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = t('Ваша схема');
      ctx.font = '600 12px system-ui, sans-serif';
      const lw = ctx.measureText(label).width + 16;
      ctx.fillStyle = accent;
      const lx = Math.max(4, Math.min(fx, viewport.width - lw - 4));
      const ly = fy - 22 < 4 ? fy + fh + 2 : fy - 22;
      ctx.beginPath();
      ctx.roundRect(lx, ly, lw, 20, 6);
      ctx.fill();
      ctx.fillStyle = '#16181a';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(label, lx + 8, ly + 10);
      ctx.restore();
    }
    // Selected module and tile outlines.
    if (module) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      for (const key of moduleTiles) {
        const [tx, ty] = key.split(',').map(Number);
        ctx.strokeRect(view.x + tx * scale + 1, view.y + ty * scale + 1, scale - 2, scale - 2);
      }
    }
    for (const [key, width, stroke] of [
      [selected, 3, text],
      [hover ? `${hover.x},${hover.y}` : null, 1.5, soft],
    ] as const) {
      if (!key) continue;
      const [tx, ty] = key.split(',').map(Number);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.strokeRect(view.x + tx * scale, view.y + ty * scale, scale, scale);
    }
    // Die border.
    if (!overview) {
      ctx.strokeStyle = soft;
      ctx.lineWidth = 2;
      ctx.strokeRect(view.x, view.y, (map.maxX + 1) * scale, (map.maxY + 1) * scale);
    }
    ctx.restore();
    // Coordinate bands.
    ctx.fillStyle = panel;
    ctx.fillRect(0, 0, size.width, AXIS_Y);
    ctx.fillRect(0, 0, AXIS_X, size.height);
    ctx.fillStyle = soft;
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const step = axisStep(scale);
    ctx.textAlign = 'center';
    for (let x = x0; x <= x1; x++)
      if (x % step === 0) ctx.fillText(String(x), AXIS_X + view.x + (x + 0.5) * scale, AXIS_Y / 2);
    ctx.textAlign = 'right';
    for (let y = y0; y <= y1; y++)
      if (y % step === 0) ctx.fillText(String(y), AXIS_X - 5, AXIS_Y + view.y + (y + 0.5) * scale);
    ctx.textAlign = 'left';
  }, [
    themeTick,
    body,
    map,
    view,
    size,
    viewport,
    layers,
    module,
    moduleTiles,
    selected,
    hover,
    columns,
    maxRouting,
  ]);

  // Minimap ---------------------------------------------------------------------------------
  const MINI_W = 150;
  const miniH = Math.round((MINI_W * (map.maxY + 1)) / (map.maxX + 1));
  useEffect(() => {
    const element = mini.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    element.width = MINI_W * dpr;
    element.height = miniH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(element);
    ctx.fillStyle = css.getPropertyValue('--chip-empty').trim() || '#333';
    ctx.fillRect(0, 0, MINI_W, miniH);
    const k = MINI_W / (map.maxX + 1);
    for (const tile of map.tiles) {
      const layer = dominantLayer(
        tileSummary(tile),
        new Set(['logic', 'registers', 'memory', 'pins']),
      );
      if (!layer) continue;
      ctx.fillStyle = layerColor[layer];
      ctx.fillRect(tile.x * k - 1, tile.y * k - 1, Math.max(3, k) + 1, Math.max(3, k) + 1);
    }
    ctx.strokeStyle = css.getPropertyValue('--chip-text').trim() || '#fff';
    ctx.lineWidth = 1.5;
    const v = visibleTiles(view, viewport.width, viewport.height);
    ctx.strokeRect(
      Math.max(0, v.minX) * k,
      Math.max(0, v.minY) * k,
      (Math.min(map.maxX + 1, v.maxX) - Math.max(0, v.minX)) * k,
      (Math.min(map.maxY + 1, v.maxY) - Math.max(0, v.minY)) * k,
    );
  }, [map, view, viewport, miniH]);

  // Pointer ---------------------------------------------------------------------------------
  function local(event: { clientX: number; clientY: number }) {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left - AXIS_X, y: event.clientY - rect.top - AXIS_Y };
  }
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { x, y } = local(event);
      setView((previous) => zoomAt(previous, Math.exp(-event.deltaY * 0.0015), x, y));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [setView]);
  const tileAtEvent = (event: PointerEvent | MouseEvent) => {
    const p = local(event);
    const tile = tileAt(view, p.x, p.y);
    return tile.x >= 0 && tile.y >= 0 && tile.x <= map.maxX && tile.y <= map.maxY ? tile : null;
  };
  const hovered = hover ? tiles.get(`${hover.x},${hover.y}`) : undefined;
  const miniClick = (event: React.MouseEvent) => {
    const rect = mini.current!.getBoundingClientRect();
    const tx = ((event.clientX - rect.left) / rect.width) * (map.maxX + 1);
    const ty = ((event.clientY - rect.top) / rect.height) * (map.maxY + 1);
    setView((previous) => ({
      ...previous,
      x: viewport.width / 2 - tx * previous.scale,
      y: viewport.height / 2 - ty * previous.scale,
    }));
  };
  const hoveredSummary = hovered ? tileSummary(hovered) : null;
  const hoverModules = hovered
    ? [...new Set(hovered.cells.map((cell) => cell.hierarchy))].slice(0, 4)
    : [];
  const moduleCells = module ? map.cells.filter((cell) => cell.hierarchy === module) : [];

  return (
    <div className="chip-map">
      <div className="chip-map-main">
        <div className="chip-map-toolbar" role="toolbar" aria-label={t('Масштаб карты кристалла')}>
          <button
            onClick={() => fit(used ?? whole, used ? 2.5 : 0.5)}
            title={t('Приблизить к области, где разместилась ваша логика')}
          >
            <Focus size={14} /> {t('Моя логика')}
          </button>
          <button onClick={() => fit(whole, 0.5)} title={t('Показать весь кристалл')}>
            <Maximize2 size={14} /> {t('Весь кристалл')}
          </button>
          <button
            disabled={!selectionBounds}
            onClick={() => focusTiles(selectionBounds)}
            title={t('Приблизить к выбранному тайлу или модулю')}
          >
            <ScanSearch size={14} /> {t('К выбору')}
          </button>
          <span className="chip-layer-pills" role="group" aria-label={t('Слои карты')}>
            {chipLayers.map((layer) => (
              <button
                key={layer.id}
                type="button"
                aria-pressed={layers.has(layer.id)}
                className={layers.has(layer.id) ? 'on' : ''}
                aria-label={layer.label}
                title={layer.hint}
                onClick={() => toggleLayer(layer.id)}
              >
                <i style={{ background: layer.color }} />
                {layer.label}
              </button>
            ))}
          </span>
          <span className="chip-zoom-buttons">
            <button
              aria-label={t('Уменьшить')}
              onClick={() =>
                setView((v) => zoomAt(v, 1 / 1.4, viewport.width / 2, viewport.height / 2))
              }
            >
              <Minus size={14} />
            </button>
            <output aria-label={t('Масштаб')}>
              {Math.round(view.scale)} {t('px/тайл')}
            </output>
            <button
              aria-label={t('Увеличить')}
              onClick={() =>
                setView((v) => zoomAt(v, 1.4, viewport.width / 2, viewport.height / 2))
              }
            >
              <Plus size={14} />
            </button>
          </span>
        </div>
        <div className="chip-map-frame" ref={frame}>
          <canvas
            ref={canvas}
            role="img"
            aria-label={t('Тепловая карта размещённых элементов FPGA')}
            style={{ width: size.width, height: size.height }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { x: event.clientX, y: event.clientY, view, moved: false };
            }}
            onPointerMove={(event) => {
              const current = drag.current;
              if (current && event.buttons) {
                const dx = event.clientX - current.x;
                const dy = event.clientY - current.y;
                if (Math.abs(dx) + Math.abs(dy) > 4) current.moved = true;
                if (current.moved)
                  setView({ ...current.view, x: current.view.x + dx, y: current.view.y + dy });
                return;
              }
              const tile = tileAtEvent(event);
              const p = local(event);
              setHover(tile ? { ...tile, px: p.x + AXIS_X, py: p.y + AXIS_Y } : null);
            }}
            onPointerUp={(event) => {
              const current = drag.current;
              drag.current = null;
              if (current && !current.moved) {
                const tile = tileAtEvent(event);
                onSelect(tile ? `${tile.x},${tile.y}` : null);
              }
            }}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={(event) => {
              const p = local(event);
              setView((v) => zoomAt(v, 2, p.x, p.y));
            }}
            tabIndex={0}
            onKeyDown={(event) => {
              const move = (dx: number, dy: number) =>
                setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
              if (event.key === '+' || event.key === '=')
                setView((v) => zoomAt(v, 1.4, viewport.width / 2, viewport.height / 2));
              else if (event.key === '-')
                setView((v) => zoomAt(v, 1 / 1.4, viewport.width / 2, viewport.height / 2));
              else if (event.key === '0') fit(whole, 0.5);
              else if (event.key === 'ArrowLeft') move(40, 0);
              else if (event.key === 'ArrowRight') move(-40, 0);
              else if (event.key === 'ArrowUp') move(0, 40);
              else if (event.key === 'ArrowDown') move(0, -40);
              else return;
              event.preventDefault();
            }}
          />
          {hovered && hover && hoveredSummary && (
            <div
              className="chip-tooltip"
              role="status"
              style={{
                left: Math.min(hover.px + 14, size.width - 230),
                top: Math.min(hover.py + 14, size.height - 120),
              }}
            >
              <strong>{t('Тайл X{x} Y{y}', { x: hovered.x, y: hovered.y })}</strong>
              <span>
                {hovered.cells.length
                  ? `LUT: ${hoveredSummary.logic} · ${t('регистры')}: ${hoveredSummary.registers}${hoveredSummary.pins ? ` · ${t('выводы')}: ${hoveredSummary.pins}` : ''}${hoveredSummary.memory ? ` · ${t('память')}: ${hoveredSummary.memory}` : ''}`
                  : t('Свободный тайл')}
              </span>
              {hovered.cells.length > 0 && hovered.cells.length <= 3 && (
                <span>{hovered.cells.map((cell) => describeCell(cell).title).join(', ')}</span>
              )}
              {!!hovered.routingPips && (
                <span>{t('Включено связей: {count}', { count: hovered.routingPips })}</span>
              )}
              {!!hoverModules.length && (
                <span>{t('Модуль: {names}', { names: hoverModules.join(', ') })}</span>
              )}
            </div>
          )}
          {hover && !hovered && (
            <div
              className="chip-tooltip"
              role="status"
              style={{
                left: Math.min(hover.px + 14, size.width - 230),
                top: Math.min(hover.py + 14, size.height - 80),
              }}
            >
              <strong>{t('Тайл X{x} Y{y}', { x: hover.x, y: hover.y })}</strong>
              <span>
                {isBorderTile(map, hover.x, hover.y)
                  ? t('Край кристалла (ввод-вывод)')
                  : t('Свободный тайл')}
              </span>
            </div>
          )}
        </div>
        <div className="chip-map-subtitle">
          <span>
            {map.family ?? 'Gowin'} · {artifactName}
          </span>
          <span>
            {t('Тайлы X: 0–{maxX} · Y: 0–{maxY} · колесо — масштаб, перетаскивание — сдвиг', {
              maxX: map.maxX,
              maxY: map.maxY,
            })}
          </span>
        </div>
      </div>
      <aside className="chip-map-side">
        {before}
        <div className="chip-minimap-box">
          <small>{t('Где вы на кристалле')}</small>
          <button
            className="chip-minimap"
            aria-label={t('Мини-карта: нажмите, чтобы перейти')}
            title={t('Мини-карта всего кристалла. Рамка показывает, что вы видите сейчас.')}
            onClick={miniClick}
          >
            <canvas ref={mini} style={{ width: MINI_W, height: miniH }} />
          </button>
        </div>
        <div className="chip-modules">
          <strong>{t('Модули вашей схемы')}</strong>
          <small>{t('Выберите модуль: все его ячейки подсветятся на карте.')}</small>
          <ul>
            {modules.map((item) => (
              <li key={item.hierarchy}>
                <button
                  aria-pressed={module === item.hierarchy}
                  className={module === item.hierarchy ? 'active' : ''}
                  onClick={() => setModule(module === item.hierarchy ? null : item.hierarchy)}
                >
                  <span title={item.hierarchy}>{item.hierarchy}</span>
                  <small>
                    {t('{cells} яч. · {tiles} тайл.', { cells: item.cells, tiles: item.tiles })}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          {module && (
            <div className="chip-module-cells" aria-label={t('Ячейки модуля {module}', { module })}>
              {moduleCells.slice(0, 40).map((cell) => (
                <button
                  key={cell.name}
                  title={`${cell.name} · ${cell.bel}`}
                  onClick={() => {
                    onSelect(`${cell.x},${cell.y}`);
                    fit({ minX: cell.x, maxX: cell.x, minY: cell.y, maxY: cell.y }, 3);
                  }}
                >
                  <b>{cell.type}</b>
                  <span>{shortName(cell)}</span>
                  <small>
                    X{cell.x} Y{cell.y}
                  </small>
                </button>
              ))}
              {moduleCells.length > 40 && (
                <small>{t('Показаны первые 40 из {count}.', { count: moduleCells.length })}</small>
              )}
            </div>
          )}
        </div>
        {after}
        <details className="chip-howto">
          <summary>{t('Как читать карту?')}</summary>
          <small>
            {t(
              'Кристалл разбит на тайлы, у каждого есть координаты X и Y из nextpnr. Это карта занятости по координатам: температура, мощность и процент ёмкости тайла не рассчитываются.',
            )}{' '}
            {map.fullChipBounds
              ? t('Размер кристалла по данным Apicula — {x} × {y} тайлов ({family}).', {
                  x: map.maxX + 1,
                  y: map.maxY + 1,
                  family: map.family ?? '',
                })
              : t('Граница показана по максимальным координатам артефакта.')}
          </small>
          <small>
            {t(
              'Тонкая цветная подложка по краю: ряд ввода-вывода. Вертикальная полоса: колонка блочной памяти или DSP (видна, только если схема её использует).',
            )}
          </small>
          <small>
            {t(
              'Цвет тайла: ресурс, которого в нём больше всего. Полоска внизу тайла: плотность трассировки от 1 до {max} связей. Это занятость, а не температура и не мощность.',
              { max: maxRouting },
            )}
          </small>
        </details>
      </aside>
    </div>
  );
}

/** A tile with softly rounded corners once it is big enough to see them. */
function roundTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  scale: number,
) {
  const radius = scale >= 14 ? Math.min(6, scale * 0.12) : 0;
  if (!radius || !ctx.roundRect) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function drawSlots(
  ctx: CanvasRenderingContext2D,
  tile: PlacementTile,
  px: number,
  py: number,
  scale: number,
  layers: ReadonlySet<ChipLayer>,
  soft: string,
  panel: string,
  text: string,
) {
  const pad = 3;
  const inner = scale - pad * 2;
  const usedBySlot = new Map(tile.cells.map((cell) => [slotName(cell), cell] as const));
  const extra = tile.cells.filter(
    (cell) => !LUT_SLOTS.includes(slotName(cell)) && !FF_SLOTS.includes(slotName(cell)),
  );
  ctx.fillStyle = panel;
  ctx.fillRect(px + 1, py + 1, scale - 2, scale - 2);
  if (scale >= 110) {
    // Zoomed far in: a readable list of the placed cells.
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const rows = Math.max(1, Math.floor((scale - 10) / 17));
    tile.cells.slice(0, rows).forEach((cell, index) => {
      const layer = layerOfCell(cell);
      const y = py + 6 + index * 17;
      ctx.fillStyle = layers.has(layer)
        ? chipLayers.find((item) => item.id === layer)!.color
        : soft;
      ctx.fillRect(px + 5, y, 6, 14);
      ctx.fillStyle = text;
      // The kind of element in words; the name the learner wrote follows when there is one.
      const name = visibleName(cell);
      const label = name ? `${describeCell(cell).title} · ${name}` : describeCell(cell).title;
      let shown = label;
      while (shown.length > 2 && ctx.measureText(shown).width > scale - 22)
        shown = shown.slice(0, -2) + '…';
      ctx.fillText(shown, px + 15, y + 7);
    });
    if (tile.cells.length > rows) {
      ctx.fillStyle = soft;
      ctx.fillText(
        t('ещё {count}…', { count: tile.cells.length - rows }),
        px + 15,
        py + 6 + rows * 17 - 6,
      );
    }
    return;
  }
  const gap = 2;
  const cols = 4;
  const sw = (inner - gap * (cols - 1)) / cols;
  const sh = Math.max(3, (inner - gap * 3) / 5);
  const slot = (row: number, col: number, name: string) => {
    const cell = usedBySlot.get(name);
    const x = px + pad + col * (sw + gap);
    const y = py + pad + row * (sh + gap);
    if (cell) {
      const layer = layerOfCell(cell);
      ctx.fillStyle = chipLayers.find((item) => item.id === layer)!.color;
      ctx.fillRect(x, y, sw, sh);
    } else {
      ctx.strokeStyle = soft;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, sw - 1, sh - 1);
      ctx.globalAlpha = 1;
    }
  };
  LUT_SLOTS.forEach((name, i) => slot(Math.floor(i / 4), i % 4, name));
  FF_SLOTS.forEach((name, i) => slot(2 + Math.floor(i / 4), i % 4, name));
  extra.slice(0, 4).forEach((cell, i) => {
    ctx.fillStyle = chipLayers.find((item) => item.id === layerOfCell(cell))!.color;
    ctx.fillRect(px + pad + i * (sw + gap), py + pad + 4 * (sh + gap), sw, sh);
  });
}
