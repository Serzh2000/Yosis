import type { ElkNode, ElkPoint } from 'elkjs/lib/elk-api.js';
import type { GraphEdge, GraphPort } from './netlist';
import { getBusTapAnnotation } from './schematic-labels';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface WireLabel extends ElkPoint {
  text: string;
}

// Index in drawing coordinates. Zoom, pan and highlighting don't invalidate the layout.
class Obstacles {
  private tiles = new Map<string, Box[]>();

  private *keys(box: Box) {
    for (let x = Math.floor(box.left / 96); x <= Math.floor(box.right / 96); x++)
      for (let y = Math.floor(box.top / 96); y <= Math.floor(box.bottom / 96); y++)
        yield `${x},${y}`;
  }

  add(box: Box, padding: number) {
    const padded = {
      left: box.left - padding,
      top: box.top - padding,
      right: box.right + padding,
      bottom: box.bottom + padding,
    };
    for (const key of this.keys(padded)) {
      const bucket = this.tiles.get(key);
      if (bucket) bucket.push(padded);
      else this.tiles.set(key, [padded]);
    }
  }

  free(box: Box) {
    for (const key of this.keys(box)) {
      if (
        this.tiles
          .get(key)
          ?.some(
            (other) =>
              box.left < other.right &&
              box.right > other.left &&
              box.top < other.bottom &&
              box.bottom > other.top,
          )
      )
        return false;
    }
    return true;
  }
}

function placeLabel(segments: Box[], text: string, obstacles: Obstacles): WireLabel | undefined {
  // 12px JetBrains Mono, including room for the SVG stroke and fallback glyphs.
  const halfWidth = Math.ceil(text.length * 3.8) + 3;
  const halfHeight = 9;
  for (const segment of segments) {
    const { left, right, top, bottom } = segment;
    const horizontal = top === bottom;
    const room = horizontal ? right - left - 2 * halfWidth : bottom - top - 2 * halfHeight;
    if (room < 10) continue;
    for (const fraction of [0, -0.25, 0.25, -0.5, 0.5]) {
      const along = (room - 10) * fraction;
      for (const side of [-1, 1]) {
        const x = (left + right) / 2 + (horizontal ? along : side * (halfWidth + 5));
        const y = (top + bottom) / 2 + (horizontal ? side * (halfHeight + 5) : along);
        const box = {
          left: x - halfWidth,
          right: x + halfWidth,
          top: y - halfHeight,
          bottom: y + halfHeight,
        };
        if (!obstacles.free(box)) continue;
        obstacles.add(box, 4);
        return { x, y: y + 4, text };
      }
    }
  }
}

/** Plan all annotations together, after ELK has finished routing all nets. */
export function routeSchematic(
  layout: ElkNode,
  edges: Map<string, GraphEdge>,
  ports: Map<string, GraphPort>,
) {
  const obstacles = new Obstacles();
  for (const node of layout.children ?? []) {
    const { x = 0, y = 0, width = 0, height = 0 } = node;
    obstacles.add({ left: x, top: y, right: x + width, bottom: y + height }, 6);
  }
  const junctions = new Map<string, ElkPoint>();
  const routes = (layout.edges ?? []).flatMap((edge) => {
    const data = edges.get(edge.id);
    if (!data) return [];
    const tap = getBusTapAnnotation(data, ports.get(data.sourcePort), ports.get(data.targetPort));
    const segments: Box[] = [];
    const paths = (edge.sections ?? []).map((section) => {
      const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const line = {
          left: Math.min(a.x, b.x),
          right: Math.max(a.x, b.x),
          top: Math.min(a.y, b.y),
          bottom: Math.max(a.y, b.y),
        };
        obstacles.add(line, 3);
        segments.push(line);
      }
      return points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');
    });
    for (const point of edge.junctionPoints ?? []) junctions.set(`${point.x},${point.y}`, point);
    return [{ data, tap, segments, paths }];
  });

  // Slices and replications carry information that a plain bus width cannot convey.
  const labels: WireLabel[] = [];
  const byPriority = routes
    .filter(({ data, tap }) => tap || data.width > 1)
    .sort((a, b) => Number(!!b.tap) - Number(!!a.tap) || a.segments.length - b.segments.length);
  for (const { data, tap, segments } of byPriority) {
    segments.sort((a, b) => b.right - b.left - (a.right - a.left));
    const width = data.width > 1 ? `/${data.width}` : '';
    const text = tap?.short || width;
    const label =
      placeLabel(segments, text, obstacles) ??
      (tap && !tap.repeat && width ? placeLabel(segments, width, obstacles) : undefined);
    if (label) labels.push(label);
  }
  return { routes, labels, junctions: [...junctions.values()] };
}
