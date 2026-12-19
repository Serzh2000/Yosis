import type { GraphEdge, GraphNode, GraphPort, NetlistGraph } from './netlist';
import { getBusTapAnnotation, graphPortBitIndex } from './schematic-labels';

/** A bidirectional pin is both a source and a sink in the logical graph. Its
 * reverse edge or a second path via the pad would draw a loop on a single net.
 * Keep the driver paths first, then only the inout paths that reach a new pin.
 * This is a routing decision. Selection and inspection retain the logical edges. */
export function wiresToRoute(edges: GraphEdge[], ports: Map<string, GraphPort>) {
  const fromPad = (edge: GraphEdge) => ports.get(edge.sourcePort)?.direction === 'inout';
  if (!edges.some(fromPad)) return edges;
  const nets = new Map<string, Map<string, string>>();
  const redundant = new Set<string>();
  function link(edge: GraphEdge) {
    const key = JSON.stringify(edge.bits);
    let parents = nets.get(key);
    if (!parents) {
      parents = new Map();
      nets.set(key, parents);
    }
    const root = (id: string) => {
      while (parents.has(id)) id = parents.get(id)!;
      return id;
    };
    const a = root(edge.sourcePort);
    const b = root(edge.targetPort);
    if (a !== b) parents.set(b, a);
    else if (fromPad(edge)) redundant.add(edge.id);
  }
  for (const edge of edges) if (!fromPad(edge)) link(edge);
  for (const edge of edges) if (fromPad(edge)) link(edge);
  return edges.filter((edge) => !redundant.has(edge.id));
}

/** ELK merges wires at a shared pin. Give distinct lanes their own pins instead,
 * leaving true fan-out on one net. Only the drawing is expanded, never the netlist. */
export function addBusConnectors(graph: NetlistGraph) {
  const nodes = graph.nodes.slice();
  const edges = graph.edges.map((edge) => ({ ...edge }));
  const pins = new Map(
    graph.nodes.flatMap((node) => node.ports.map((port) => [port.id, port] as const)),
  );
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    for (const [groups, pin] of [
      [outgoing, edge.sourcePort],
      [incoming, edge.targetPort],
    ] as const) {
      if ((pins.get(pin)?.bits.length ?? 0) < 2) continue;
      const group = groups.get(pin);
      if (group) group.push(edge);
      else groups.set(pin, [edge]);
    }
  }
  function connect(pin: GraphPort, group: GraphEdge[], split: boolean) {
    if (group.length < 2) return;
    const lanes = new Map<string, GraphEdge[]>();
    for (const edge of group) {
      // Multiple drivers of the same net (for example an I²C inout) share the
      // connection point. Keep every wire, and never merge different bit orders.
      const key = JSON.stringify(edge.bits);
      const peers = lanes.get(key);
      if (peers) peers.push(edge);
      else lanes.set(key, [edge]);
    }
    if (lanes.size < 2) return;
    const id = `bus:${split ? 'split' : 'join'}:${pin.id}`;
    const main: GraphPort = { ...pin, id: id + '/main', direction: split ? 'input' : 'output' };
    const node: GraphNode = {
      id,
      name: pin.name,
      kind: 'bus',
      type: split ? 'split' : 'join',
      ports: [main],
      source: [],
    };
    const owner = split ? group[0].source : group[0].target;
    edges.push({
      id: id + '/wire',
      width: pin.bits.length,
      bits: pin.bits,
      label: pin.name,
      source: split ? owner : id,
      sourcePort: split ? pin.id : main.id,
      target: split ? id : owner,
      targetPort: split ? main.id : pin.id,
    });
    // Yosys stores lanes LSB first. The last occurrence is the highest one,
    // including replicated signals and repeated literals in concatenations.
    const rank = new Map(pin.bits.map((bit, i) => [bit, i]));
    const branches = [...lanes.values()].map((branch) => ({
      branch,
      high: branch[0].bits.reduce<number>(
        (highest, bit) => Math.max(highest, rank.get(bit) ?? -1),
        -1,
      ),
    }));
    branches.sort((a, b) => b.high - a.high);
    for (const { branch } of branches) {
      const edge = branch[0];
      const tap = split
        ? getBusTapAnnotation(edge, pin)
        : getBusTapAnnotation(edge, undefined, pin);
      const port: GraphPort = {
        id: id + '/' + node.ports.length,
        direction: split ? 'output' : 'input',
        name:
          tap?.label ??
          `${pin.name}[${graphPortBitIndex(pin, pin.bits.length - 1)}:${graphPortBitIndex(pin, 0)}]`,
        bits: edge.bits,
      };
      node.ports.push(port);
      for (const wire of branch) {
        if (split) {
          wire.source = id;
          wire.sourcePort = port.id;
        } else {
          wire.target = id;
          wire.targetPort = port.id;
        }
      }
    }
    nodes.push(node);
  }
  for (const [key, group] of outgoing) connect(pins.get(key)!, group, true);
  for (const [key, group] of incoming) connect(pins.get(key)!, group, false);
  return { ...graph, nodes, edges };
}

/**
 * A literal is not a part of the circuit worth a block and a long wire: its value is written at
 * the pin it feeds, as Gowin's schematic viewer does. Only the drawing changes. A literal that
 * feeds a module output stays a block, so the output does not look unconnected.
 */
export function inlineConstants(graph: NetlistGraph): NetlistGraph {
  const constants = new Map(
    graph.nodes.filter((node) => node.kind === 'constant').map((node) => [node.id, node]),
  );
  if (!constants.size) return graph;
  const inlinable = new Set(
    graph.nodes
      .filter((node) => node.kind === 'cell' || node.kind === 'bus')
      .flatMap((node) => node.ports.map((port) => port.id)),
  );
  const values = new Map<string, string>();
  const kept = new Set<string>();
  const edges = graph.edges.filter((edge) => {
    const constant = constants.get(edge.source);
    if (!constant) return true;
    if (!inlinable.has(edge.targetPort)) {
      kept.add(constant.id);
      return true;
    }
    values.set(edge.targetPort, constant.name);
    return false;
  });
  return {
    ...graph,
    edges,
    nodes: graph.nodes
      .filter((node) => node.kind !== 'constant' || kept.has(node.id))
      .map((node) =>
        node.ports.some((port) => values.has(port.id))
          ? {
              ...node,
              ports: node.ports.map((port) =>
                values.has(port.id) ? { ...port, constant: values.get(port.id) } : port,
              ),
            }
          : node,
      ),
  };
}

/** Nets that clock a register, for drawing them apart from data. */
export function clockBits(graph: NetlistGraph): Set<number> {
  const bits = new Set<number>();
  for (const node of graph.nodes) {
    if (node.kind !== 'cell' || !/^\$_?(?:[a-z]*dff|DFF|SDFF)/.test(node.type)) continue;
    for (const port of node.ports)
      if (port.name === 'CLK' || port.name === 'C')
        for (const bit of port.bits) if (typeof bit === 'number') bits.add(bit);
  }
  return bits;
}
