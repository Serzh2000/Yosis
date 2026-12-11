import type { CircuitNode, Endpoint } from '../../shared/schematic';
import { canvasPoint, fitCanvas, type CanvasBounds, type CanvasView } from './canvas-view';
import { circuitGeometry, GRID, snap, type Point } from './circuit-geometry';

export function fitCircuit(
  area: CanvasBounds,
  bounds: CanvasBounds,
  selection = false,
): CanvasView {
  const fit = fitCanvas(area.width, area.height, bounds, selection ? 2.5 : 1.6, 0.001);
  return { x: area.x + fit.x, y: area.y + fit.y, scale: fit.scale };
}

export function centerOf(area: CanvasBounds) {
  return { x: area.x + area.width / 2, y: area.y + area.height / 2 };
}

export function visibleWorld(view: CanvasView, area: CanvasBounds): CanvasBounds {
  return {
    ...canvasPoint(view, area),
    width: area.width / view.scale,
    height: area.height / view.scale,
  };
}

export function fits(area: CanvasBounds, box: CanvasBounds) {
  return (
    box.x >= area.x &&
    box.y >= area.y &&
    box.x + box.width <= area.x + area.width &&
    box.y + box.height <= area.y + area.height
  );
}

export function nodeBox(node: CircuitNode): CanvasBounds {
  const { width, height } = circuitGeometry(node);
  return { x: node.x, y: node.y, width, height };
}

/** Start a left-to-right signal path on the visible sheet, without moving existing elements. */
export function libraryPosition(node: CircuitNode, others: CircuitNode[], visible: CanvasBounds) {
  const geo = circuitGeometry(node);
  const inputs = geo.pins.some((pin) => pin.direction === 'input');
  const outputs = geo.pins.some((pin) => pin.direction === 'output');
  const target = centerOf(visible);
  const pitch = Math.min(220, visible.width / 3);
  if (outputs && !inputs) target.x -= pitch;
  if (inputs && !outputs) target.x += pitch;
  return freePosition(geo, others.map(nodeBox), visible, target);
}

// Test the centre and the nearest free edges in both axes. Unlike a fixed step downwards,
// this also finds gaps above and to the left and never iterates over the whole grid.
export function freePosition(
  size: Pick<CanvasBounds, 'width' | 'height'>,
  occupied: CanvasBounds[],
  visible: CanvasBounds,
  center = centerOf(visible),
): Point {
  const { width, height } = size;
  const x = snap(center.x - width / 2),
    y = snap(center.y - height / 2);
  const gapX = 40,
    gapY = 50;
  const up = (n: number) => Math.ceil(n / GRID) * GRID;
  const down = (n: number) => Math.floor(n / GRID) * GRID;
  const xs = new Set([x, up(visible.x + 16), down(visible.x + visible.width - width - 16)]);
  const ys = new Set([y, up(visible.y + 26), down(visible.y + visible.height - height - 18)]);
  for (const box of occupied) {
    xs.add(down(box.x - gapX - width)).add(up(box.x + box.width + gapX));
    ys.add(down(box.y - gapY - height)).add(up(box.y + box.height + gapY));
  }
  const orderedX = [...xs]
    .filter((n) => Math.abs(n) <= 10000)
    .sort((a, b) => Math.abs(a - x) - Math.abs(b - x) || b - a);
  // On a tie grow down and to the right, so the first two inputs match pins A then B.
  const orderedY = [...ys]
    .filter((n) => Math.abs(n) <= 10000)
    .sort((a, b) => Math.abs(a - y) - Math.abs(b - y) || b - a);
  let result: Point | undefined;
  let best = Infinity;
  for (const left of orderedX) {
    const dx2 = (left - x) ** 2;
    if (dx2 >= best) break;
    const column = occupied.filter(
      (box) => left < box.x + box.width + gapX && left + width + gapX > box.x,
    );
    for (const top of orderedY) {
      const score = dx2 + (top - y) ** 2;
      if (score >= best) break;
      const inView = fits(visible, {
        x: left - 16,
        y: top - 26,
        width: width + 32,
        height: height + 44,
      });
      // Only grow the view if there is no free location on the visible sheet.
      const cost = score + (inView ? 0 : 1e10);
      if (
        cost >= best ||
        column.some((box) => top < box.y + box.height + gapY && top + height + gapY > box.y)
      )
        continue;
      result = { x: left, y: top };
      best = cost;
    }
  }
  return result ?? { x: 0, y: 0 };
}

export function nearestPin(
  nodes: Iterable<CircuitNode>,
  at: Point,
  scale: number,
  touch: boolean,
): Endpoint | null {
  let limit = Math.max(11, (touch ? 22 : 13) / scale);
  let target: Endpoint | null = null;
  for (const node of nodes) {
    const geo = circuitGeometry(node);
    if (
      at.x < node.x - limit ||
      at.x > node.x + geo.width + limit ||
      at.y < node.y - limit ||
      at.y > node.y + geo.height + limit
    )
      continue;
    for (const pin of geo.pins) {
      const distance = Math.hypot(node.x + pin.x - at.x, node.y + pin.y - at.y);
      if (distance <= limit) {
        limit = distance;
        target = { node: node.id, pin: pin.name };
      }
    }
  }
  return target;
}

/** Place a live value next to a long run, outside symbols, wires and previously placed values. */
export function wireLabelPosition(path: Point[], text: string, obstacles: CanvasBounds[]) {
  const width = text.length * 8 + 8;
  const runs = path
    .slice(1)
    .map((end, index) => {
      const start = path[index];
      const horizontal = start.y === end.y;
      return {
        start,
        end,
        horizontal,
        length: Math.abs(start.x - end.x) + Math.abs(start.y - end.y),
      };
    })
    .sort((a, b) => b.length - a.length);
  for (const { start, end, horizontal, length } of runs) {
    if (length < (horizontal ? width : 18)) continue;
    for (const amount of [0.5, 0.25, 0.75])
      for (const dir of [-1, 1]) {
        const x = start.x + (end.x - start.x) * amount + (horizontal ? 0 : dir * (width / 2 + 5));
        const y = start.y + (end.y - start.y) * amount + (horizontal ? dir * 14 : 0);
        const left = x - width / 2;
        if (
          obstacles.some(
            (box) =>
              left < box.x + box.width &&
              left + width > box.x &&
              y - 9 < box.y + box.height &&
              y + 9 > box.y,
          )
        )
          continue;
        obstacles.push({ x: left, y: y - 9, width, height: 18 });
        return { x, y };
      }
  }
  // Hover still exposes the value on a link too short for a legible label.
  return null;
}
