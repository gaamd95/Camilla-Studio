// Camilla Studio - modello del grafo a nodi della Pipeline ("patch panel").
// Il grafo è la fonte: `compileGraph` (compile.ts) lo traduce nella pipeline di
// CamillaDSP. Qui stanno i tipi, la geometria dei nodi e la disposizione
// automatica a colonne. Tutto puro.

import type { CamillaConfig } from "../types/camilla.ts";

export type NodeKind = "input" | "mixer" | "block" | "output";

export interface GraphNode {
  id: string;
  kind: NodeKind;
  /** Canale (solo input e output). */
  channel?: number;
  /** Nome del mixer (solo mixer). */
  mixer?: string;
  /** Nome del filtro (solo blocchi filtro). */
  filter?: string;
  /** Nome del processor (solo blocchi processor). */
  processor?: string;
  /** Numero di porte (solo blocchi, almeno 1): la porta d'ingresso i è la corsia della porta d'uscita i. */
  ports?: number;
  bypassed?: boolean;
  /** Suggerimento per l'ordine degli step a parità di vincoli (posizione nella pipeline originale). */
  order?: number;
}

export interface PortRef {
  node: string;
  port: number;
}

/** Un cavo porta un solo canale. */
export interface Cable {
  id: string;
  from: PortRef;
  to: PortRef;
  channel: number;
}

export interface Graph {
  nodes: GraphNode[];
  cables: Cable[];
}

export const cableId = (from: PortRef, to: PortRef, channel: number): string =>
  `${from.node}#${from.port}>${to.node}#${to.port}@${channel}`;

export const makeCable = (from: PortRef, to: PortRef, channel: number): Cable => ({
  id: cableId(from, to, channel),
  from,
  to,
  channel,
});

export const blockPorts = (node: GraphNode): number => Math.max(1, Math.floor(node.ports ?? 1));

/** Numero di porte (ingresso, uscita) di un nodo. */
export function portCounts(node: GraphNode, config: CamillaConfig): { inputs: number; outputs: number } {
  switch (node.kind) {
    case "input":
      return { inputs: 0, outputs: 1 };
    case "output":
      return { inputs: 1, outputs: 0 };
    case "block":
      return { inputs: blockPorts(node), outputs: blockPorts(node) };
    case "mixer": {
      const channels = config.mixers?.[node.mixer ?? ""]?.channels;
      return { inputs: channels?.in ?? 0, outputs: channels?.out ?? 0 };
    }
  }
}

// ---------------------------------------------------------------------------
// Geometria
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export const NODE_W = 132;
export const NODE_H = 56;
export const BLOCK_ROW = 22;
export const BLOCK_PAD = 34;
export const IO_W = 96;
export const IO_H = 40;
export const MIXER_W = 150;
export const MIXER_ROW = 26;
export const MIXER_PAD = 30;
export const COL_GAP = 70;
export const LANE_H = 88;

export function nodeSize(node: GraphNode, config: CamillaConfig): { w: number; h: number } {
  if (node.kind === "block") {
    const n = blockPorts(node);
    return { w: NODE_W, h: n <= 1 ? NODE_H : Math.max(NODE_H, BLOCK_PAD + n * BLOCK_ROW + 8) };
  }
  if (node.kind === "mixer") {
    const { inputs, outputs } = portCounts(node, config);
    return { w: MIXER_W, h: MIXER_PAD + Math.max(inputs, outputs, 1) * MIXER_ROW + 8 };
  }
  return { w: IO_W, h: IO_H };
}

/** Posizione di una porta, dato l'angolo in alto a sinistra del nodo. */
export function portPoint(
  node: GraphNode,
  config: CamillaConfig,
  at: Point,
  side: "in" | "out",
  port: number,
): Point {
  const { w, h } = nodeSize(node, config);
  const x = side === "in" ? at.x : at.x + w;
  if (node.kind === "mixer") return { x, y: at.y + MIXER_PAD + (port + 0.5) * MIXER_ROW };
  if (node.kind === "block" && blockPorts(node) > 1) return { x, y: at.y + BLOCK_PAD + (port + 0.5) * BLOCK_ROW };
  return { x, y: at.y + h / 2 };
}

/** Cavo cubico da una porta di uscita (a destra) a una d'ingresso (a sinistra). */
export function cablePath(from: Point, to: Point): string {
  const dx = Math.max(36, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
}

export const cableMid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// ---------------------------------------------------------------------------
// Disposizione automatica
// ---------------------------------------------------------------------------

export type Layout = Record<string, Point>;

/** Disposizione a colonne: profondità = cammino più lungo dagli ingressi; riga = canale più basso del nodo. */
export function autoLayout(graph: Graph, config: CamillaConfig): Layout {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const connected = new Set<string>();
  for (const c of graph.cables) {
    connected.add(c.from.node);
    connected.add(c.to.node);
  }
  const active = graph.nodes.filter((n) => connected.has(n.id));

  const depth = new Map<string, number>();
  const lane = new Map<string, number>();
  const incoming = new Map<string, Array<{ from: string; channel: number }>>();
  for (const c of graph.cables) {
    if (!byId.has(c.from.node) || !byId.has(c.to.node)) continue;
    const list = incoming.get(c.to.node) ?? [];
    list.push({ from: c.from.node, channel: c.channel });
    incoming.set(c.to.node, list);
    lane.set(c.to.node, Math.min(lane.get(c.to.node) ?? Infinity, c.channel));
    lane.set(c.from.node, Math.min(lane.get(c.from.node) ?? Infinity, c.channel));
  }
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0; // ciclo: il grafo non è valido, basta non andare in loop
    visiting.add(id);
    const d = Math.max(-1, ...(incoming.get(id) ?? []).map((i) => depthOf(i.from))) + 1;
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const n of active) depthOf(n.id);
  // le uscite stanno tutte nell'ultima colonna
  const maxDepth = Math.max(0, ...active.map((n) => depth.get(n.id) ?? 0));
  for (const n of active) if (n.kind === "output") depth.set(n.id, maxDepth);

  const layout: Layout = {};
  const columns = new Map<number, GraphNode[]>();
  for (const n of active) {
    const d = depth.get(n.id) ?? 0;
    columns.set(d, [...(columns.get(d) ?? []), n]);
  }
  const widthOf = new Map<number, number>();
  for (const [d, nodes] of columns) widthOf.set(d, Math.max(...nodes.map((n) => nodeSize(n, config).w)));
  const colX = new Map<number, number>();
  let x = 0;
  for (const d of [...columns.keys()].sort((a, b) => a - b)) {
    colX.set(d, x);
    x += (widthOf.get(d) ?? 0) + COL_GAP;
  }
  let bottom = 0;
  for (const [d, nodes] of columns) {
    nodes.sort(
      (a, b) =>
        (lane.get(a.id) ?? 0) - (lane.get(b.id) ?? 0) || (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id),
    );
    let y = 0;
    for (const n of nodes) {
      const size = nodeSize(n, config);
      const top = Math.max(y, (lane.get(n.id) ?? 0) * LANE_H);
      layout[n.id] = { x: colX.get(d) ?? 0, y: top };
      y = top + size.h + 16;
      bottom = Math.max(bottom, y);
    }
  }

  // blocchi liberi: una fila sotto il resto
  let fx = 0;
  const free = graph.nodes.filter((n) => !connected.has(n.id) && n.kind !== "input" && n.kind !== "output");
  const rowTop = active.length ? bottom + 40 : 0;
  free.forEach((n) => {
    layout[n.id] = { x: fx, y: rowTop };
    fx += nodeSize(n, config).w + 24;
  });
  // ingressi/uscite scollegati (grafo vuoto): colonne ai lati
  const lonely = graph.nodes.filter((n) => !connected.has(n.id) && (n.kind === "input" || n.kind === "output"));
  const outX = (x || 0) + 40;
  for (const n of lonely) {
    layout[n.id] = n.kind === "input" ? { x: 0, y: (n.channel ?? 0) * 56 } : { x: outX + 400, y: (n.channel ?? 0) * 56 };
  }
  return layout;
}

/** Posizioni salvate dove ci sono, disposizione automatica per i nodi nuovi. */
export function resolveLayout(graph: Graph, config: CamillaConfig, saved: Layout | null): Layout {
  const auto = autoLayout(graph, config);
  if (!saved) return auto;
  const result: Layout = {};
  for (const n of graph.nodes) {
    const s = saved[n.id];
    result[n.id] = s && Number.isFinite(s.x) && Number.isFinite(s.y) ? s : auto[n.id] ?? { x: 0, y: 0 };
  }
  return result;
}

export function graphBounds(graph: Graph, config: CamillaConfig, layout: Layout): { x: number; y: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of graph.nodes) {
    const p = layout[n.id];
    if (!p) continue;
    const s = nodeSize(n, config);
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + s.w);
    maxY = Math.max(maxY, p.y + s.h);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 400, h: 300 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
