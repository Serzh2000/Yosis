import type { Point } from './circuit-geometry';

export type Terminal = Point & { dx: number; dy: number };
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Track {
  lo: number;
  hi: number;
  signal: string;
  reserved: boolean;
}
export const GRID = 10;
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const outward = (pin: Terminal, p: Point) => (p.x - pin.x) * pin.dx + (p.y - pin.y) * pin.dy;

/** Drop duplicate waypoints and straight runs without ever rounding a terminal. */
function corners(points: Point[]) {
  const path: Point[] = [];
  for (const p of points) {
    const last = path.at(-1),
      prev = path.at(-2);
    if (last && !distance(last, p)) continue;
    if (
      prev &&
      last &&
      ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))
    )
      path.pop();
    path.push({ x: p.x, y: p.y });
  }
  return path;
}

/** Prefer a single elbow, or a centred Z. Also try the neighbouring tracks before a search. */
function direct(
  a: Terminal,
  b: Terminal,
  s: Point,
  t: Point,
  lane: number,
  free: (p: Point, q: Point) => boolean,
) {
  if (Boolean(a.dx) !== Boolean(b.dx)) {
    const bend = a.dx ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    if (
      outward(a, bend) >= distance(a, s) &&
      outward(b, bend) >= distance(b, t) &&
      free(s, bend) &&
      free(bend, t)
    )
      return [a, bend, b];
    return;
  }
  const axis = a.dx ? 'x' : 'y';
  const da = a.dx || a.dy,
    db = b.dx || b.dy;
  if (a.dx ? a.y === b.y : a.x === b.x) {
    if (da !== db && outward(a, b) > 0 && free(s, t)) return [a, b];
    return;
  }
  const mid =
    da === db
      ? da > 0
        ? Math.max(s[axis], t[axis])
        : Math.min(s[axis], t[axis])
      : (s[axis] + t[axis]) / 2;
  for (const offset of [lane, GRID, -GRID, 2 * GRID, -2 * GRID, s[axis] - mid, t[axis] - mid]) {
    const value = mid + offset;
    if ((value - s[axis]) * da < 0 || (value - t[axis]) * db < 0) continue;
    const p = { ...s, [axis]: value },
      q = { ...t, [axis]: value };
    if (free(p, q) && free(s, p) && free(q, t)) return [a, p, q, b];
  }
}

/** Parallel pins facing away from one another, or a block across a straight run. */
function bypass(
  a: Terminal,
  b: Terminal,
  s: Point,
  t: Point,
  free: (p: Point, q: Point) => boolean,
) {
  if (Boolean(a.dx) !== Boolean(b.dx)) return;
  const axis = a.dx ? 'y' : 'x';
  const mid = (s[axis] + t[axis]) / 2;
  // Try the drawing grid first. In a crowded channel the space between tracks is still usable.
  for (const shift of [0, 3, -3])
    for (let i = 0; i <= 16; i++) {
      const offset = i % 2 ? (i + 1) / 2 : -i / 2;
      const value = mid + offset * GRID + shift;
      if (value === s[axis] || value === t[axis]) continue;
      const p = { ...s, [axis]: value },
        q = { ...t, [axis]: value };
      if (free(p, q) && free(s, p) && free(q, t)) return [a, s, p, q, t, b];
    }
}

interface Visit extends Point {
  i: number;
  j: number;
  cost: number;
  score: number;
  horizontal: boolean;
  previous?: Visit;
}

/**
 * Sparse orthogonal A* for the less common case of a blocked path or a feedback loop.
 * Only the clearances around symbols and leads are useful tracks. Distances in document
 * coordinates can be thousands of steps, so never rasterise the entire sheet.
 */
function detour(
  a: Terminal,
  b: Terminal,
  s: Point,
  t: Point,
  xLines: number[],
  yLines: number[],
  free: (p: Point, q: Point) => boolean,
) {
  const tracks = (lines: number[], p: number, q: number) => {
    const values = new Set(lines);
    values.add((p + q) / 2);
    for (let n = -3; n <= 3; n++) values.add(p + n * GRID).add(q + n * GRID);
    values
      .add(p - GRID / 2)
      .add(p + GRID / 2)
      .add(q - GRID / 2)
      .add(q + GRID / 2);
    return [...values].sort((l, r) => l - r);
  };
  const x = tracks(xLines, s.x, t.x),
    y = tracks(yLines, s.y, t.y);
  const open: Visit[] = [
    { ...s, i: x.indexOf(s.x), j: y.indexOf(s.y), cost: 0, score: 0, horizontal: !!a.dx },
  ];
  const best = new Map<number, number>();
  // Bound work even for malformed documents with unreachable pins inside overlapping bodies.
  for (let n = 0; open.length && n < 800; n++) {
    const p = open.pop()!;
    if ((best.get(2 * (p.i * y.length + p.j) + Number(p.horizontal)) ?? Infinity) < p.cost)
      continue;
    if (!distance(p, t)) {
      const path: Point[] = [b];
      for (let q: Visit | undefined = p; q; q = q.previous) path.push(q);
      return [...path, a].reverse();
    }
    for (let dir = 0; dir < 4; dir++) {
      const horizontal = dir < 2,
        delta = dir % 2 ? 1 : -1;
      const i = p.i + (horizontal ? delta : 0),
        j = p.j + (horizontal ? 0 : delta);
      if (i < 0 || i >= x.length || j < 0 || j >= y.length) continue;
      if (p.previous?.i === i && p.previous.j === j) continue;
      const q = { x: x[i], y: y[j] };
      if (!p.previous && outward(a, q) < distance(a, s)) continue;
      if (!distance(q, t) && outward(b, p) < distance(b, t)) continue;
      const key = 2 * (i * y.length + j) + Number(horizontal);
      const cost = p.cost + distance(p, q) + (p.horizontal === horizontal ? 0 : 2 * GRID);
      if ((best.get(key) ?? Infinity) <= cost || !free(p, q)) continue;
      best.set(key, cost);
      const score = cost + distance(q, t);
      const visit = { ...q, i, j, cost, score, horizontal, previous: p };
      let index = open.length;
      while (index > 0 && open[index - 1].score < score) index--;
      open.splice(index, 0, visit);
    }
  }
}

/** Rows and columns are separate: a perpendicular crossing is allowed, a shared rail is not. */
export class WireRouter {
  private readonly rows = new Map<number, Track[]>();
  private readonly columns = new Map<number, Track[]>();
  private readonly bends: { p: Point; signal: string }[] = [];
  private readonly xLines: number[];
  private readonly yLines: number[];
  private readonly rowBoxes = new Map<number, Box[]>();
  private readonly columnBoxes = new Map<number, Box[]>();

  constructor(private readonly boxes: Box[]) {
    this.xLines = [...new Set(boxes.flatMap((box) => [box.left - GRID, box.right + GRID]))];
    this.yLines = [...new Set(boxes.flatMap((box) => [box.top - 3 * GRID, box.bottom + 2 * GRID]))];
  }

  private obstacles(horizontal: boolean, row: number) {
    const table = horizontal ? this.rowBoxes : this.columnBoxes;
    const cached = table.get(row);
    if (cached) return cached;
    const nearby = this.boxes.filter((box) =>
      horizontal
        ? row > box.top - 5 && row < box.bottom + 5
        : row > box.left - 5 && row < box.right + 5,
    );
    table.set(row, nearby);
    return nearby;
  }

  private lead(pin: Terminal, length = GRID) {
    for (const box of this.obstacles(!!pin.dx, pin.dx ? pin.y : pin.x)) {
      const gap = pin.dx
        ? pin.dx > 0
          ? box.left - pin.x
          : pin.x - box.right
        : pin.dy > 0
          ? box.top - pin.y
          : pin.y - box.bottom;
      if (gap > 0 && gap <= 2 * GRID) length = Math.min(length, GRID / 2, gap / 2);
    }
    return { x: pin.x + pin.dx * length, y: pin.y + pin.dy * length };
  }

  private mark(p: Point, q: Point, signal: string, reserved = false) {
    const h = p.y === q.y,
      table = h ? this.rows : this.columns,
      row = h ? p.y : p.x,
      axis = h ? 'x' : 'y';
    let lo = Math.min(p[axis], q[axis]),
      hi = Math.max(p[axis], q[axis]);
    if (lo === hi) return;
    const tracks = table.get(row) ?? [];
    for (let i = tracks.length - 1; i >= 0; i--) {
      const other = tracks[i];
      if (other.signal !== signal || other.reserved !== reserved || other.hi < lo || other.lo > hi)
        continue;
      lo = Math.min(lo, other.lo);
      hi = Math.max(hi, other.hi);
      tracks.splice(i, 1);
    }
    tracks.push({ lo, hi, signal, reserved });
    table.set(row, tracks);
  }

  reserve(pin: Terminal, signal: string) {
    this.mark(pin, this.lead(pin), signal, true);
  }

  private clear(p: Point, q: Point, signal?: string) {
    if (!distance(p, q)) return true;
    const h = p.y === q.y,
      row = h ? p.y : p.x,
      axis = h ? 'x' : 'y';
    const lo = Math.min(p[axis], q[axis]),
      hi = Math.max(p[axis], q[axis]);
    const tracks = (h ? this.rows : this.columns).get(row);
    if (
      signal !== undefined &&
      tracks?.some((t) => t.signal !== signal && t.lo <= hi && t.hi >= lo)
    )
      return false;
    for (const box of this.obstacles(h, row)) {
      if (h ? lo < box.right + 5 && hi > box.left - 5 : lo < box.bottom + 5 && hi > box.top - 5)
        return false;
    }
    return true;
  }

  route(a: Terminal, b: Terminal, signal: string, lane = 0): Point[] {
    const free = (p: Point, q: Point) => this.clear(p, q, signal);
    const avoidsBodies = (p: Point, q: Point) => this.clear(p, q);
    const s = this.lead(a),
      t = this.lead(b);
    const path = corners(
      direct(a, b, s, t, lane, free) ??
        bypass(a, b, s, t, free) ??
        detour(a, b, s, t, this.xLines, this.yLines, free) ??
        // In a narrow channel it can be necessary to turn before the end of a reserved lead.
        detour(
          a,
          b,
          this.lead(a, GRID / 2),
          this.lead(b, GRID / 2),
          this.xLines,
          this.yLines,
          free,
        ) ??
        bypass(a, b, s, t, avoidsBodies) ??
        // A pin may temporarily be covered by a block being moved. Keep the wire attached.
        direct(a, b, s, t, lane, () => true) ??
        bypass(a, b, s, t, () => true) ?? [
          a,
          s,
          a.dx ? { x: s.x, y: t.y } : { x: t.x, y: s.y },
          t,
          b,
        ],
    );
    for (let i = 1; i < path.length; i++) {
      this.mark(path[i - 1], path[i], signal);
      if (i > 1) this.bends.push({ p: path[i - 1], signal });
    }
    return path;
  }

  junctions(): Point[] {
    // A bend only branches if another wire from the same output continues through it.
    const dots = new Map<string, Point>();
    for (const { p, signal } of this.bends) {
      if (
        this.rows
          .get(p.y)
          ?.some((r) => !r.reserved && r.signal === signal && r.lo < p.x && r.hi > p.x) ||
        this.columns
          .get(p.x)
          ?.some((r) => !r.reserved && r.signal === signal && r.lo < p.y && r.hi > p.y)
      )
        dots.set(`${p.x}:${p.y}`, p);
    }
    return [...dots.values()];
  }
}
