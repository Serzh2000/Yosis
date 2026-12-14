import { blocks, circuitPins } from './circuit-registry';
import type { CircuitDocument, CircuitNode, EvalContext, Params, State } from './circuit-types';
import { resolveSource } from './schematic';
import { mask, settlingCycle, Unknown } from './circuit-util';
import { t } from './i18n';

/**
 * Быстрый предпросмотр схемы в браузере. Двузначная модель (0/1) плюс «неизвестно» (null)
 * для триггеров без начального значения. Настоящая проверка — симуляция Icarus на вкладках
 * «Диаграммы» и «Виртуальная»; тесты сравнивают этот вычислитель с Verilog.
 */
export type PreviewState = Record<string, State>;
export interface PreviewOptions {
  /** Ускорить делители и антидребезг: период становится несколькими тактами. */
  fast?: boolean;
}
export type PreviewValues = Map<string, bigint | null>;

function effectiveParams(node: CircuitNode, options: PreviewOptions): Params {
  if (!options.fast) return node.params;
  if (node.kind === 'divider') {
    const hz = node.params.hz as number;
    return { ...node.params, clockHz: Math.max(1, Math.round(hz * 4)) };
  }
  if (node.kind === 'debounce')
    return { ...node.params, clockHz: Math.max(1, Math.round(3000 / (node.params.ms as number))) };
  return node.params;
}

const orders = new WeakMap<CircuitDocument, CircuitNode[]>();
function order(doc: CircuitDocument): CircuitNode[] {
  const cached = orders.get(doc);
  if (cached) return cached;
  const byId = new Map(doc.nodes.map((node) => [node.id, node])),
    next = new Map(doc.nodes.map((node) => [node.id, [] as string[]]));
  const tagOuts = new Map(
    doc.nodes.filter((node) => node.kind === 'tag_out').map((node) => [node.name, node.id]),
  );
  for (const node of doc.nodes.filter((value) => value.kind === 'tag_in')) {
    const out = tagOuts.get(node.name);
    if (out) next.get(out)!.push(node.id);
  }
  for (const wire of doc.wires) {
    const target = byId.get(wire.to.node);
    if (!target || !next.has(wire.from.node)) continue;
    const comb =
      blocks[target.kind].comb?.(target.params) ?? circuitPins(target).map((pin) => pin.name);
    if (comb.includes(wire.to.pin)) next.get(wire.from.node)!.push(target.id);
  }
  const seen = new Set<string>(),
    result: CircuitNode[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const child of next.get(id) ?? []) visit(child);
    result.push(byId.get(id)!);
  };
  for (const node of doc.nodes) visit(node.id);
  result.reverse();
  orders.set(doc, result);
  return result;
}

export function previewInit(doc: CircuitDocument, options: PreviewOptions = {}): PreviewState {
  return Object.fromEntries(
    doc.nodes.map((node) => [
      node.id,
      blocks[node.kind].init?.(effectiveParams(node, options)) ?? {},
    ]),
  );
}
export function previewSetInput(
  state: PreviewState,
  nodeId: string,
  value: bigint,
  width: number,
): PreviewState {
  return { ...state, [nodeId]: { v: value & mask(width) } };
}

/** Changing the period discards the elapsed ticks of each accelerated block. */
export function previewChangeSpeed(
  doc: CircuitDocument,
  state: PreviewState,
  options: PreviewOptions,
): PreviewState {
  const updated = { ...state };
  for (const node of doc.nodes) {
    if (node.kind === 'divider' || node.kind === 'debounce')
      updated[node.id] = { ...updated[node.id], cnt: 0n };
  }
  return previewSettle(doc, updated, options).state;
}
function context(
  doc: CircuitDocument,
  node: CircuitNode,
  state: PreviewState,
  values: PreviewValues,
  options: PreviewOptions,
  sources: Map<string, string>,
): EvalContext {
  const pins = circuitPins(node);
  return {
    p: effectiveParams(node, options),
    state: state[node.id] ?? {},
    in: (pin) => {
      const from = sources.get(`${node.id}.${pin}`);
      return from === undefined ? null : (values.get(from) ?? null);
    },
    width: (pin) => pins.find((value) => value.name === pin)?.width ?? 1,
  };
}
function evaluate(
  doc: CircuitDocument,
  state: PreviewState,
  options: PreviewOptions,
): { values: PreviewValues; sources: Map<string, string> } {
  const values: PreviewValues = new Map(),
    tags = new Map<string, bigint | null>(),
    sources = new Map(
      doc.wires.map((wire) => [
        `${wire.to.node}.${wire.to.pin}`,
        `${wire.from.node}.${wire.from.pin}`,
      ]),
    );
  for (const node of order(doc)) {
    const ctx = context(doc, node, state, values, options, sources);
    if (node.kind === 'tag_out') {
      tags.set(node.name, ctx.in('A'));
      continue;
    }
    if (node.kind === 'tag_in') {
      values.set(`${node.id}.Y`, tags.get(node.name) ?? null);
      continue;
    }
    for (const [pin, value] of Object.entries(blocks[node.kind].outputs(ctx)))
      values.set(`${node.id}.${pin}`, value);
  }
  return { values, sources };
}
/** Применяет асинхронные сбросы и возвращает установившиеся значения. */
export function previewSettle(
  doc: CircuitDocument,
  state: PreviewState,
  options: PreviewOptions = {},
): { state: PreviewState; values: PreviewValues; error?: string } {
  const asyncNodes = doc.nodes.filter((node) => blocks[node.kind].async);
  let current = state;
  // A cascade can be as long as the chain of stateful blocks it crosses.
  const limit = Math.max(64, asyncNodes.length * 4 + 1);
  let repeats: ReturnType<typeof settlingCycle> | undefined;
  let repeated = false;
  for (let round = 0; round < limit; round++) {
    const { values, sources } = evaluate(doc, current, options);
    let changed = false;
    const updated = { ...current };
    for (const node of asyncNodes) {
      const ctx = context(doc, node, current, values, options, sources),
        result = blocks[node.kind].async!(ctx);
      if (!result) continue;
      const before = current[node.id] ?? {};
      if (Object.keys(result).some((key) => before[key] !== result[key])) {
        updated[node.id] = { ...before, ...result };
        changed = true;
      }
    }
    if (!changed) return { state: current, values };
    if (round > 1) {
      repeats ??= settlingCycle();
      const key = JSON.stringify(
        asyncNodes.map((node) =>
          Object.entries(current[node.id] ?? {}).map(([pin, value]) => [pin, value?.toString()]),
        ),
      );
      if (repeats(key)) {
        repeated = true;
        break;
      }
    }
    current = updated;
  }
  return {
    state,
    values: evaluate(doc, state, options).values,
    error: repeated
      ? t('Асинхронные сигналы зациклились.')
      : t('Превышен предел расчёта асинхронных сигналов.'),
  };
}
const clockWires = new WeakMap<CircuitDocument, Map<string, CircuitNode[]>>();
function clockTargets(doc: CircuitDocument): Map<string, CircuitNode[]> {
  const cached = clockWires.get(doc);
  if (cached) return cached;
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const result = new Map<string, CircuitNode[]>(
    doc.nodes.filter((node) => node.kind === 'clock27').map((node) => [node.id, []]),
  );
  for (const wire of doc.wires) {
    const target = nodes.get(wire.to.node);
    if (
      !target ||
      !blocks[target.kind].next ||
      !circuitPins(target).some((pin) => pin.name === wire.to.pin && pin.clock)
    )
      continue;
    const origin = resolveSource(doc, wire.from);
    const source = origin && nodes.get(origin.node);
    if (
      !source ||
      blocks[source.kind].port?.direction !== 'input' ||
      circuitPins(source)[0].width !== 1
    )
      continue;
    const targets = result.get(source.id);
    if (targets) {
      if (!targets.includes(target)) targets.push(target);
    } else result.set(source.id, [target]);
  }
  clockWires.set(doc, result);
  return result;
}
/** Узлы-входы, на которые можно подать такт. */
export function previewClockSources(doc: CircuitDocument): string[] {
  return [...clockTargets(doc).keys()];
}

/** Update an input and sample the receivers of its rising edge together. */
export function previewDriveInput(
  doc: CircuitDocument,
  state: PreviewState,
  nodeId: string,
  value: bigint,
  width: number,
  options: PreviewOptions = {},
): PreviewState {
  const driven = previewSetInput(state, nodeId, value, width);
  const targets = clockTargets(doc).get(nodeId);
  if (!targets?.length || driven[nodeId].v !== 1n || (state[nodeId]?.v ?? 0n) !== 0n)
    return previewSettle(doc, driven, options).state;

  // The new input level is visible as data, while each register still reads the old register state.
  const { values, sources } = evaluate(doc, driven, options);
  const updated: PreviewState = { ...driven };
  for (const node of targets) {
    const ctx = context(doc, node, driven, values, options, sources);
    try {
      updated[node.id] = { ...ctx.state, ...blocks[node.kind].next!(ctx) };
    } catch (error) {
      if (!(error instanceof Unknown)) throw error;
      updated[node.id] = Object.fromEntries(Object.keys(ctx.state).map((key) => [key, null]));
    }
  }
  return previewSettle(doc, updated, options).state;
}

/** Send a complete low–high–low pulse to a single external clock. */
export function previewStep(
  doc: CircuitDocument,
  state: PreviewState,
  clockNode = previewClockSources(doc)[0],
  options: PreviewOptions = {},
): PreviewState {
  if (!clockNode || !clockTargets(doc).has(clockNode)) return state;
  const low = previewDriveInput(doc, state, clockNode, 0n, 1, options);
  const high = previewDriveInput(doc, low, clockNode, 1n, 1, options);
  return previewDriveInput(doc, high, clockNode, 0n, 1, options);
}
export function previewValues(
  doc: CircuitDocument,
  state: PreviewState,
  options: PreviewOptions = {},
): PreviewValues {
  return previewSettle(doc, state, options).values;
}
