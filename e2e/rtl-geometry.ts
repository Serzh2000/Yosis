/** Run inside the page. Test actual SVG text metrics after fonts, independent of the placer. */
export async function inspectSchematic() {
  await document.fonts.ready;
  const svg = document.querySelector<SVGSVGElement>('.schematic-canvas')!;
  const drawing = svg.querySelector<SVGGElement>(':scope > g')!;
  const scale = drawing.getScreenCTM()!.a;
  const issues: string[] = [];
  const labels = [...drawing.querySelectorAll('text')]
    .filter((el) => el.textContent?.trim())
    .map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, text: el.textContent! };
    })
    .sort((a, b) => a.left - b.left);
  const canvas = svg.getBoundingClientRect();
  const gap = scale * 0.5;
  const fit = svg.dataset.fit !== 'false';
  const clipped = (box: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>) =>
    box.left < canvas.left - 1 ||
    box.top < canvas.top - 1 ||
    box.right > canvas.right + 1 ||
    box.bottom > canvas.bottom + 1;
  if (fit) {
    const bounds = drawing.getBoundingClientRect();
    if (clipped(bounds)) issues.push('clipped: drawing');
    const controls = svg
      .closest('.schematic-root')
      ?.querySelectorAll('.schematic-hint, .schematic-limit, .schematic-toolbar');
    for (const control of controls ?? []) {
      const box = control.getBoundingClientRect();
      if (
        box.width &&
        box.height &&
        bounds.left < box.right &&
        bounds.right > box.left &&
        bounds.top < box.bottom &&
        bounds.bottom > box.top
      )
        issues.push(`drawing overlaps: ${control.className}`);
    }
  }
  for (const [i, a] of labels.entries()) {
    if (fit && clipped(a)) issues.push(`clipped: ${a.text}`);
    for (let j = i + 1; j < labels.length && labels[j].left < a.right - gap; j++) {
      const b = labels[j];
      if (b.top < a.bottom - gap && b.bottom > a.top + gap)
        issues.push(`overlap: ${a.text} / ${b.text}`);
    }
  }

  // Compare everything in screen coordinates, including the transforms on individual nodes.
  // A symbol's lead starts at its actual anchor. Circles and bus slashes straddle theirs.
  const anchors = new Map<string, DOMPoint>();
  for (const terminal of drawing.querySelectorAll<SVGGeometryElement>('[data-port]')) {
    const id = terminal.dataset.port!;
    const box = terminal.getBoundingClientRect();
    const anchor = terminal.matches('.rtl-pin-line')
      ? terminal.getPointAtLength(0).matrixTransform(terminal.getScreenCTM()!)
      : new DOMPoint(box.left + box.width / 2, box.top + box.height / 2);
    anchors.set(id, anchor);
  }
  const nodes = [...drawing.querySelectorAll('.rtl-hit-area, .schematic-node-body')].map(
    (body) => ({
      box: body.getBoundingClientRect(),
      name:
        body.closest('.schematic-node')?.getAttribute('aria-label') ?? body.getAttribute('class'),
    }),
  );
  for (const edge of drawing.querySelectorAll<SVGGElement>('.schematic-edge')) {
    if (!edge.querySelector('.schematic-edge-line'))
      issues.push(`missing wire: ${edge.dataset.edge}`);
  }
  const wires = [
    ...drawing.querySelectorAll<SVGPathElement>('.schematic-edge-line, .rtl-pin-line'),
  ];
  // Parallel wires may share a trunk only when they meet at a common terminal.
  // Keep horizontal and vertical tracks separate so a normal crossing remains valid.
  type Run = { start: number; end: number; edge: DOMStringMap };
  const tracks = new Map<string, Run[]>();
  for (const path of wires) {
    const matrix = path.getScreenCTM()!;
    // Both kinds of path are polylines specified with absolute M/L commands.
    const points = [...path.getAttribute('d')!.matchAll(/[ML]([-.\d]+),([-.\d]+)/g)].map(
      ([, x, y]) => new DOMPoint(Number(x), Number(y)).matrixTransform(matrix),
    );
    if (points.length < 2) {
      issues.push(`invalid path: ${path.getAttribute('d')}`);
      continue;
    }
    const routed = path.matches('.schematic-edge-line');
    const edge = path.closest<SVGGElement>('.schematic-edge')?.dataset;
    if (routed) {
      const ends = [
        ['source', edge?.sourcePort, points[0]],
        ['target', edge?.targetPort, points.at(-1)!],
      ] as const;
      for (const [side, id, point] of ends) {
        const anchor = id && anchors.get(id);
        if (!anchor) issues.push(`missing ${side} port: ${id} on ${edge?.edge}`);
        else if (Math.hypot(point.x - anchor.x, point.y - anchor.y) > gap)
          issues.push(`detached ${side} port: ${id} on ${edge?.edge}`);
      }
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      // ELK routes are orthogonal, so intersect each segment's span with the open
      // interior. A contact on the boundary is expected at both terminal anchors.
      if (routed) {
        if (right - left > gap && bottom - top > gap) issues.push(`diagonal wire: ${edge?.edge}`);
        if (edge) {
          const horizontal = bottom - top <= gap;
          const track = (horizontal ? 'h' : 'v') + (horizontal ? top : left).toFixed(3);
          const start = horizontal ? left : top;
          const end = horizontal ? right : bottom;
          const runs = tracks.get(track) ?? [];
          for (const run of runs) {
            if (
              edge.sourcePort !== run.edge.sourcePort &&
              edge.targetPort !== run.edge.targetPort &&
              Math.min(end, run.end) - Math.max(start, run.start) > gap
            )
              issues.push(`shared wire: ${run.edge.edge} / ${edge.edge}`);
          }
          runs.push({ start, end, edge });
          tracks.set(track, runs);
        }
        for (const { box, name } of nodes) {
          if (
            left < box.right - gap &&
            right > box.left + gap &&
            top < box.bottom - gap &&
            bottom > box.top + gap
          )
            issues.push(`wire crosses node: ${edge?.edge} / ${name}`);
        }
      }
      for (const label of labels) {
        if (label.left > right + gap) break;
        if (label.right + gap > left && label.top < bottom + gap && label.bottom + gap > top)
          issues.push(`wire crosses: ${label.text}`);
      }
    }
  }
  return { labels: labels.length, wires: wires.length, issues };
}
