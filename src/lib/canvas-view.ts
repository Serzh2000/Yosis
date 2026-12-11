export interface CanvasView {
  x: number;
  y: number;
  scale: number;
}
export const initialCanvasView: CanvasView = { x: 0, y: 0, scale: 1 };
export interface CanvasBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export function fitCanvas(
  width: number,
  height: number,
  bounds?: CanvasBounds,
  maxScale = 5,
  minScale = 0.35,
): CanvasView {
  if (!bounds) return initialCanvasView;
  const scale = Math.max(
    minScale,
    Math.min(maxScale, width / (bounds.width + 96), height / (bounds.height + 96)),
  );
  return {
    scale,
    x: width / 2 - (bounds.x + bounds.width / 2) * scale,
    y: height / 2 - (bounds.y + bounds.height / 2) * scale,
  };
}
export function zoomCanvas(
  view: CanvasView,
  factor: number,
  anchor: { x: number; y: number },
): CanvasView {
  const scale = Math.max(Math.min(0.35, view.scale), Math.min(5, view.scale * factor));
  const ratio = scale / view.scale;
  return {
    scale,
    x: anchor.x - (anchor.x - view.x) * ratio,
    y: anchor.y - (anchor.y - view.y) * ratio,
  };
}
export function canvasPoint(view: CanvasView, point: { x: number; y: number }) {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
}

/**
 * Keeps the drawing from being dragged out of reach: at least a third of the viewport (or the
 * whole drawing, when it is smaller) always stays on screen, so «где чип?» never happens.
 */
export function clampCanvas(
  view: CanvasView,
  width: number,
  height: number,
  bounds: CanvasBounds = { x: 0, y: 0, width, height },
): CanvasView {
  const axis = (offset: number, start: number, size: number, port: number) => {
    const length = size * view.scale;
    const keep = Math.min(port / 3, length);
    const low = keep - (start * view.scale + length);
    const high = port - keep - start * view.scale;
    return Math.min(Math.max(offset, low), Math.max(low, high));
  };
  return {
    scale: view.scale,
    x: axis(view.x, bounds.x, bounds.width, width),
    y: axis(view.y, bounds.y, bounds.height, height),
  };
}
