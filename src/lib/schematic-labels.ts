import { bitsLabel, t } from './i18n';
import type { Bit } from '../../shared/types';
import type { GraphEdge, GraphNode, GraphPort } from './netlist';

export interface BusTapAnnotation {
  label: string;
  /** One scalar driving all lanes of a vector, as in {6{state}}. */
  repeat?: number;
  /** The label cut to what fits beside a wire; the full one stays in the tooltip. */
  short: string;
  description: string;
}

export function getHighlightedGraphItems(
  graph: { edges: GraphEdge[]; nodes: GraphNode[] },
  highlightedBits?: number[],
) {
  const edges = new Set<string>();
  const nodes = new Set<string>();
  if (highlightedBits?.length) {
    const selected = new Set(highlightedBits);
    const overlaps = (bits: Bit[]) =>
      bits.some((bit) => typeof bit === 'number' && selected.has(bit));
    for (const edge of graph.edges) if (overlaps(edge.bits)) edges.add(edge.id);
    for (const node of graph.nodes)
      if (node.ports.some((port) => overlaps(port.bits))) nodes.add(node.id);
  }
  return { edges, nodes };
}

/** Yosys stores vectors LSB first, including vectors declared with ascending indices. */
export function graphPortBitIndex(port: GraphPort, position: number): number {
  return (port.offset ?? 0) + (port.upto ? port.bits.length - position - 1 : position);
}

const portPositions = new WeakMap<GraphPort, Map<Bit, number[]>>();

function slice(
  port: GraphPort | undefined,
  bits: Bit[],
): { label: string; aliases: boolean } | null {
  if (!port || port.bits.length < 2) return null;
  if (port.bits.length === bits.length && port.bits.every((bit, index) => bit === bits[index]))
    return null;
  let positions = portPositions.get(port);
  if (!positions) {
    const index = new Map<Bit, number[]>();
    port.bits.forEach((bit, position) => {
      const existing = index.get(bit);
      if (existing) existing.push(position);
      else index.set(bit, [position]);
    });
    portPositions.set(port, index);
    positions = index;
  }
  const selected = bits.flatMap((bit) => {
    const found = positions.get(bit);
    return found ? [found] : [];
  });
  if (!selected.length) return null;
  const aliases = selected.some((lanes) => lanes.length > 1);
  // A permutation or replication needs an explicit ordered list. A slice keeps
  // the declaration's direction and actual offset instead of guessing [n:0].
  const ordered = aliases
    ? [...new Set(selected)].flat().sort((a, b) => a - b)
    : selected.map(([position]) => position);
  const reordered = !aliases && ordered.some((position, i) => i > 0 && position <= ordered[i - 1]);
  const indices = ordered.map((position) => graphPortBitIndex(port, position)).reverse();
  const contiguous =
    indices.length > 1 &&
    indices.every(
      (value, index) => index === 0 || value - indices[index - 1] === indices[1] - indices[0],
    ) &&
    Math.abs(indices[1] - indices[0]) === 1;
  const suffix = reordered
    ? `{${indices.join(',')}}`
    : indices.length === 1
      ? `[${indices[0]}]`
      : contiguous
        ? `[${indices[0]}:${indices.at(-1)}]`
        : `{${indices.join(',')}}`;
  return {
    label: `${port.name}${suffix}`,
    aliases:
      bits.some((bit) => typeof bit === 'number') &&
      (aliases || new Set(ordered).size !== ordered.length),
  };
}

/** A shared vector endpoint gathers labelled lanes; it does not tie the lanes together. */
export function getBusTapAnnotation(
  edge: GraphEdge,
  source?: GraphPort,
  target?: GraphPort,
): BusTapAnnotation | null {
  if (
    source?.bits.length === 1 &&
    target &&
    edge.width > 1 &&
    edge.width === target.bits.length &&
    typeof source.bits[0] === 'number' &&
    edge.bits.every((bit, index) => bit === source.bits[0] && bit === target.bits[index])
  ) {
    const high = graphPortBitIndex(target, edge.width - 1);
    const low = graphPortBitIndex(target, 0);
    const short = `×${edge.width}`;
    const label = `${source.name} → ${target.name}[${high}:${low}] (${short})`;
    return {
      label,
      short,
      repeat: edge.width,
      description: `${label} · ${t('Повторяющиеся позиции содержат один и тот же сигнал.')}`,
    };
  }
  const from = slice(source, edge.bits);
  const to = slice(target, edge.bits);
  if (!from && !to) return null;
  const label = [from?.label, to?.label].filter(Boolean).join(' → ');
  return {
    label,
    short: label.length > 20 ? `${label.slice(0, 19)}…` : label,
    description: `${label} · ${bitsLabel(edge.width) + '.'} ${t('Подпись указывает разряды этой ветви в общей шине.')} ${from?.aliases || to?.aliases ? t('Повторяющиеся позиции содержат один и тот же сигнал.') : t('Остальные разряды шины подключаются отдельными ветвями.')}`,
  };
}

/**
 * Yosys names the cells it creates itself like `$ternary$top.v:7$157`. A beginner cannot read
 * that, so show «top.v · строка 7»; internal cells without a source position get no label.
 * Names written by the user (instances, named cells) stay as they are.
 */
export function friendlyCellName(name: string): string {
  if (!name.startsWith('$')) return name;
  const located = /^\$[^$]*\$(.+?):(\d+)(?:\.\d+(?:-\d+(?:\.\d+)?)?)?\$\d+$/.exec(name);
  if (located) {
    const file = located[1].split('/').pop();
    return `${file} · ${t('строка {line}', { line: located[2] })}`;
  }
  return '';
}
