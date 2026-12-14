import {
  MAX_NODES,
  MAX_WIRES,
  blocks,
  circuitPins,
  fail,
  nextNodeId,
  nextWireId,
  parseCircuit,
  type CircuitDocument,
  type CircuitNode,
  type Params,
} from './schematic';
import { MAX_VERILOG_IDENTIFIER_LENGTH } from './verilog-identifiers';
import { t } from './i18n';
import { tn } from './circuit-util';

/** Приводит параметры к допустимым: меняет размеры таблицы, обрезает числа по границам. */
export function normalizeParams(
  node: Pick<CircuitNode, 'kind' | 'params'>,
  changes: Params,
): Params {
  const def = blocks[node.kind],
    next: Params = { ...node.params, ...changes };
  for (let round = 0; round < 2; round++)
    for (const spec of def.params) {
      const value = next[spec.key];
      if (spec.type === 'int' && typeof value === 'number') {
        const max = typeof spec.max === 'function' ? spec.max(next) : spec.max;
        next[spec.key] = Math.min(max, Math.max(spec.min, Math.round(value)));
      } else if (spec.type === 'table') {
        const size = 2 ** (next[spec.lengthKey] as number),
          words = (value as string[]).slice(0, size);
        while (words.length < size) words.push('0');
        next[spec.key] = words;
      }
    }
  return next;
}

/** Удаляет провода, у которых контакта больше нет (например, после уменьшения числа входов). */
export function dropDanglingWires(doc: CircuitDocument): CircuitDocument {
  const pins = new Map(
    doc.nodes.map((node) => [node.id, new Set(circuitPins(node).map((pin) => pin.name))]),
  );
  return {
    ...doc,
    wires: doc.wires.filter(
      (wire) =>
        pins.get(wire.from.node)?.has(wire.from.pin) && pins.get(wire.to.node)?.has(wire.to.pin),
    ),
  };
}
export function updateNode(
  doc: CircuitDocument,
  id: string,
  changes: { name?: string; params?: Params; x?: number; y?: number },
): CircuitDocument {
  const nodes = doc.nodes.map((node) =>
    node.id === id
      ? {
          ...node,
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(changes.x !== undefined ? { x: changes.x } : {}),
          ...(changes.y !== undefined ? { y: changes.y } : {}),
          params: changes.params ? normalizeParams(node, changes.params) : node.params,
        }
      : node,
  );
  return dropDanglingWires(parseCircuit(JSON.stringify({ ...doc, nodes })));
}
/** Clamp the translation once, so even a group at the document limit keeps its spacing. */
export function limitedTranslation(nodes: Iterable<CircuitNode>, x: number, y: number) {
  for (const node of nodes) {
    x = Math.max(-10000 - node.x, Math.min(10000 - node.x, x));
    y = Math.max(-10000 - node.y, Math.min(10000 - node.y, y));
  }
  return { x, y };
}
export function moveNodes(
  doc: CircuitDocument,
  ids: Iterable<string>,
  dx: number,
  dy: number,
): CircuitDocument {
  const set = new Set(ids);
  const delta = limitedTranslation(
    doc.nodes.filter((node) => set.has(node.id)),
    dx,
    dy,
  );
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      set.has(node.id) ? { ...node, x: node.x + delta.x, y: node.y + delta.y } : node,
    ),
  };
}
export function rotateNodes(
  doc: CircuitDocument,
  ids: Iterable<string>,
  flip = false,
): CircuitDocument {
  const set = new Set(ids);
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      set.has(node.id)
        ? flip
          ? { ...node, flip: !node.flip }
          : { ...node, rot: ((node.rot + 90) % 360) as CircuitNode['rot'] }
        : node,
    ),
  };
}
export type AlignMode =
  'left' | 'right' | 'top' | 'bottom' | 'hcenter' | 'vcenter' | 'hdistribute' | 'vdistribute';
export function alignNodes(
  doc: CircuitDocument,
  ids: Iterable<string>,
  mode: AlignMode,
  size: (node: CircuitNode) => { width: number; height: number },
): CircuitDocument {
  const set = new Set(ids),
    picked = doc.nodes.filter((node) => set.has(node.id));
  if (picked.length < 2) return doc;
  const box = (node: CircuitNode) => ({ ...size(node), x: node.x, y: node.y });
  const boxes = new Map(picked.map((node) => [node.id, box(node)]));
  const left = Math.min(...picked.map((node) => node.x)),
    right = Math.max(...picked.map((node) => node.x + boxes.get(node.id)!.width)),
    top = Math.min(...picked.map((node) => node.y)),
    bottom = Math.max(...picked.map((node) => node.y + boxes.get(node.id)!.height));
  const snap = (value: number) => Math.round(value / 10) * 10;
  const positions = new Map<string, { x?: number; y?: number }>();
  if (mode === 'hdistribute' || mode === 'vdistribute') {
    if (picked.length < 3) return doc;
    const horizontal = mode === 'hdistribute',
      sorted = [...picked].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y)),
      total = sorted.reduce(
        (sum, node) => sum + (horizontal ? boxes.get(node.id)!.width : boxes.get(node.id)!.height),
        0,
      ),
      span = horizontal ? right - left : bottom - top,
      gap = (span - total) / (sorted.length - 1);
    let cursor = horizontal ? left : top;
    for (const node of sorted) {
      positions.set(node.id, horizontal ? { x: snap(cursor) } : { y: snap(cursor) });
      cursor += (horizontal ? boxes.get(node.id)!.width : boxes.get(node.id)!.height) + gap;
    }
  } else
    for (const node of picked) {
      const b = boxes.get(node.id)!;
      positions.set(
        node.id,
        mode === 'left'
          ? { x: left }
          : mode === 'right'
            ? { x: snap(right - b.width) }
            : mode === 'top'
              ? { y: top }
              : mode === 'bottom'
                ? { y: snap(bottom - b.height) }
                : mode === 'hcenter'
                  ? { x: snap((left + right) / 2 - b.width / 2) }
                  : { y: snap((top + bottom) / 2 - b.height / 2) },
      );
    }
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      positions.has(node.id) ? { ...node, ...positions.get(node.id) } : node,
    ),
  };
}

export const CLIPBOARD_FORMAT = 'yosis-schematic-clip';
/** Выделение → текст для буфера обмена. Проводы берутся только между выделенными элементами. */
export function serializeSelection(doc: CircuitDocument, ids: Iterable<string>): string {
  const set = new Set(ids);
  return JSON.stringify({
    format: CLIPBOARD_FORMAT,
    version: 2,
    nodes: doc.nodes.filter((node) => set.has(node.id)),
    wires: doc.wires.filter((wire) => set.has(wire.from.node) && set.has(wire.to.node)),
  });
}
export function isClipboardText(text: string): boolean {
  return text.trimStart().startsWith('{') && text.includes(CLIPBOARD_FORMAT);
}
/** Вставка из текста: элементы получают новые ID и уникальные имена. Возвращает новый документ и ID вставленного. */
export function pasteSelection(
  doc: CircuitDocument,
  text: string,
  dx: number,
  dy: number,
): { doc: CircuitDocument; ids: string[] } {
  let clip: { format?: string; version?: number; nodes?: unknown; wires?: unknown };
  try {
    clip = JSON.parse(text);
  } catch {
    return fail(t('в буфере обмена нет схемы.'));
  }
  if (clip?.format !== CLIPBOARD_FORMAT || clip.version !== 2)
    return fail(t('в буфере обмена нет схемы Logra.'));
  // Проверяем фрагмент теми же правилами, что и документ.
  const parsed = parseCircuit(
    JSON.stringify({ format: 'yosis-schematic', version: 2, nodes: clip.nodes, wires: clip.wires }),
  );
  if (doc.nodes.length + parsed.nodes.length > MAX_NODES)
    return fail(tn(t('достигнут предел {MAX_NODES} элементов.'), { MAX_NODES }));
  if (doc.wires.length + parsed.wires.length > MAX_WIRES)
    return fail(t('достигнут предел соединений.'));
  const names = new Set(doc.nodes.map((node) => node.name));
  const originalNames = new Set(parsed.nodes.map((node) => node.name));
  const copiedNames = new Map<string, string>();
  const tagNames = new Map<string, string>();
  for (const node of parsed.nodes) {
    if (node.kind === 'tag_in') continue;
    let name = node.name;
    if (names.has(name)) {
      const stem = name.replace(/_copy\d*$/, '') || name;
      for (let index = 1; ; index++) {
        const suffix = `_copy${index}`;
        name = stem.slice(0, MAX_VERILOG_IDENTIFIER_LENGTH - suffix.length) + suffix;
        if (!names.has(name) && !originalNames.has(name)) break;
      }
    }
    names.add(name);
    copiedNames.set(node.id, name);
    if (node.kind === 'tag_out') tagNames.set(node.name, name);
  }

  const idMap = new Map<string, string>(),
    nodes = [...doc.nodes],
    ids: string[] = [];
  const delta = limitedTranslation(parsed.nodes, dx, dy);
  for (const node of parsed.nodes) {
    const id = nextNodeId(nodes);
    ids.push(id);
    idMap.set(node.id, id);
    const name =
      (node.kind === 'tag_in' ? tagNames.get(node.name) : copiedNames.get(node.id)) ?? node.name;
    nodes.push({
      ...node,
      id,
      name,
      x: node.x + delta.x,
      y: node.y + delta.y,
    });
  }
  const next = { ...doc, nodes, wires: [...doc.wires] };
  for (const wire of parsed.wires) {
    const from = idMap.get(wire.from.node),
      to = idMap.get(wire.to.node);
    if (!from || !to) return fail(t('в буфере обмена нет схемы Logra.'));
    next.wires.push({
      id: nextWireId(next),
      from: { node: from, pin: wire.from.pin },
      to: { node: to, pin: wire.to.pin },
    });
  }
  return { doc: next, ids };
}
