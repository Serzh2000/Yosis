import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import {
  clampCanvas,
  fitCanvas,
  zoomCanvas,
  type CanvasBounds,
  type CanvasView,
} from '../lib/canvas-view';
import { attachPinch } from '../lib/pinch';
import './canvas-viewport.css';
import { t } from '../lib/i18n';

type CanvasFocus = { x: number; y: number; scale: number; key: string | number };

function centredView({ x, y, scale }: CanvasFocus, width: number, height: number): CanvasView {
  return { scale, x: width / 2 - x * scale, y: height / 2 - y * scale };
}

function viewTransform({ x, y, scale }: CanvasView) {
  return `translate(${x} ${y}) scale(${scale})`;
}

export function CanvasViewport({
  label,
  width,
  height,
  children,
  className = '',
  bounds,
  focus,
}: {
  label: string;
  width: number;
  height: number;
  className?: string;
  bounds?: CanvasBounds;
  /** Centres the view on a point at a zoom whenever `key` changes (and once on mount). */
  focus?: CanvasFocus;
  children: ReactNode;
}) {
  const [initialView] = useState(() =>
    focus ? centredView(focus, width, height) : fitCanvas(width, height, bounds),
  );
  const [zoomPercent, setZoomPercent] = useState(() => Math.round(initialView.scale * 100));
  const view = useRef(initialView);
  const previousPercent = useRef(zoomPercent);
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const frame = useRef<number | null>(null);
  const setView = useCallback(
    (requested: CanvasView) => {
      const next = clampCanvas(requested, width, height, bounds);
      view.current = next;
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        const latest = view.current;
        layer.current?.setAttribute('transform', viewTransform(latest));
        const percent = Math.round(latest.scale * 100);
        if (previousPercent.current !== percent) {
          previousPercent.current = percent;
          setZoomPercent(percent);
        }
      });
    },
    [width, height, bounds],
  );
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );
  const focusKey = focus?.key;
  useEffect(() => {
    if (!focus) return;
    setView(centredView(focus, width, height));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new key moves the view
  }, [focusKey]);
  const pan = useRef<{
    id: number;
    matrix: DOMMatrix;
    x: number;
    y: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  function zoom(factor: number) {
    setView(zoomCanvas(view.current, factor, { x: width / 2, y: height / 2 }));
  }
  useEffect(() => {
    const surface = svg.current;
    if (!surface) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const matrix = surface.getScreenCTM();
      if (!matrix) return;
      const anchor = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const delta =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
      setView(zoomCanvas(view.current, Math.exp(-delta * 0.002), anchor));
    };
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => surface.removeEventListener('wheel', wheel);
  }, [height, setView]);
  useEffect(() => {
    const surface = svg.current;
    if (!surface) return;
    let pixelsPerUnit = 1;
    let leftInset = 0;
    let topInset = 0;
    return attachPinch(surface, {
      getView: () => {
        const current = view.current;
        return {
          scale: current.scale,
          x: current.x * pixelsPerUnit + leftInset,
          y: current.y * pixelsPerUnit + topInset,
        };
      },
      setView: (next) => {
        setView({
          scale: next.scale,
          x: (next.x - leftInset) / pixelsPerUnit,
          y: (next.y - topInset) / pixelsPerUnit,
        });
      },
      onStart: () => {
        pan.current = null;
        lastTap.current = null;
        suppressClick.current = true;
        const matrix = surface.getScreenCTM();
        const box = surface.getBoundingClientRect();
        // Pinch coordinates start at the SVG element's edge, which can include letterboxing.
        pixelsPerUnit = matrix?.a || 1;
        leftInset = matrix ? matrix.e - box.left : 0;
        topInset = matrix ? matrix.f - box.top : 0;
      },
    });
  }, [setView]);
  return (
    <div className={`canvas-viewport ${className}`}>
      <div className="canvas-controls" role="group" aria-label={t('Масштаб: {label}', { label })}>
        <button
          aria-label={t('Уменьшить масштаб')}
          onClick={() => zoom(1 / 1.25)}
          disabled={zoomPercent <= 35}
        >
          <Minus size={14} />
        </button>
        <output aria-label={t('Текущий масштаб')}>{zoomPercent}%</output>
        <button
          aria-label={t('Увеличить масштаб')}
          onClick={() => zoom(1.25)}
          disabled={zoomPercent >= 500}
        >
          <Plus size={14} />
        </button>
        <button
          aria-label={t('Показать целиком')}
          onClick={() => setView(fitCanvas(width, height, bounds))}
        >
          <Maximize size={14} />
        </button>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={label}
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          suppressClick.current = false;
          if ((event.target as Element).closest('[data-no-pan]')) return;
          const matrix = event.currentTarget.getScreenCTM()?.inverse();
          if (!matrix) return;
          const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
          pan.current = {
            id: event.pointerId,
            matrix,
            x,
            y,
            originX: view.current.x,
            originY: view.current.y,
            moved: false,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = pan.current;
          if (!current || current.id !== event.pointerId) return;
          const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(current.matrix),
            dx = p.x - current.x,
            dy = p.y - current.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) current.moved = true;
          if (current.moved)
            setView({
              ...view.current,
              x: current.originX + dx,
              y: current.originY + dy,
            });
        }}
        onPointerUp={(event) => {
          const current = pan.current;
          if (!current || event.pointerId !== current.id) return;
          // A quick second tap on bare canvas shows everything (a finger has no double click).
          if (event.pointerType === 'touch' && !current.moved) {
            const now = performance.now(),
              last = lastTap.current;
            if (
              last &&
              now - last.t < 320 &&
              Math.hypot(event.clientX - last.x, event.clientY - last.y) < 24
            ) {
              setView(fitCanvas(width, height, bounds));
              lastTap.current = null;
            } else lastTap.current = { t: now, x: event.clientX, y: event.clientY };
          }
          suppressClick.current = current.moved;
          pan.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          pan.current = null;
        }}
        onClickCapture={(event) => {
          if (suppressClick.current) {
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === '+' || event.key === '=') zoom(1.25);
          else if (event.key === '-') zoom(1 / 1.25);
          else if (event.key === '0' || event.key === 'Home')
            setView(fitCanvas(width, height, bounds));
          else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key))
            setView({
              ...view.current,
              x:
                view.current.x +
                (event.key === 'ArrowLeft' ? 35 : event.key === 'ArrowRight' ? -35 : 0),
              y:
                view.current.y +
                (event.key === 'ArrowUp' ? 35 : event.key === 'ArrowDown' ? -35 : 0),
            });
          else return;
          event.preventDefault();
        }}
      >
        <g ref={layer} transform={viewTransform(initialView)}>
          {children}
        </g>
      </svg>
      <span className="canvas-hint">{t('Колесо — масштаб · фон — перемещение · 0 — целиком')}</span>
    </div>
  );
}
