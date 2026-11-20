// Camilla Studio - modello del grafo a nodi della Pipeline ("patch panel").
// Il grafo è la fonte: `compileGraph` (compile.ts) lo traduce nella pipeline di
// CamillaDSP. Qui stanno i tipi, la geometria dei nodi e la disposizione
// automatica a colonne. Tutto puro.

import type { CamillaConfig } from "../types/camilla.ts";

/**
 * "group" esiste solo nella vista: più blocchi filtro in catena mostrati come uno
 * (vedi groups.ts). Non arriva mai a `compileGraph`.
 */
export type NodeKind = "input" | "mixer" | "block" | "output" | "group";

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
  /**
   * Solo blocchi filtro: entità (step Filter) da cui viene il blocco. Alla compilazione i blocchi
   * consecutivi della stessa entità, sugli stessi canali, tornano un solo step (issue #8).
   */
  entity?: string;
  /** Suggerimento per l'ordine degli step a parità di vincoli (posizione nella pipeline originale). */
  order?: number;
  /** Solo gruppi: id dei blocchi raggruppati, nell'ordine della catena. */
  members?: string[];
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
    case "group":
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
/** Margine sopra la prima e sotto l'ultima porta di un blocco multicanale (porte centrate). */
export const BLOCK_PAD = 12;
export const GROUP_W = 204;
export const GROUP_H = 72;
export const IO_W = 96;
/** Le uscite sono un po’ più larghe: a destra c’è il tasto mute. */
export const OUT_W = 120;
export const IO_H = 46;
/** Nodo Mixer: intestazione (titolo + colonne), corsia delle porte d'ingresso, celle, meter delle uscite. */
export const MIXER_ROW = 30;
export const MIXER_PAD = 44;
export const MIXER_GUTTER = 40;
export const MIXER_CELL_W = 56;
export const MIXER_METER_W = 46;
/** Colonna dei tasti mute delle uscite, tra le celle e i meter. */
export const MIXER_MUTE_W = 24;
export const COL_GAP = 70;
export const LANE_H = 88;
export const GRID = 20;

const ceilGrid = (v: number) => Math.ceil(v / GRID) * GRID;

/** Larghezza del nodo Mixer: dipende dal numero di ingressi (le colonne della tabella). */
export const mixerWidth = (inputs: number): number => MIXER_GUTTER + Math.max(1, inputs) * MIXER_CELL_W + MIXER_MUTE_W + MIXER_METER_W;
/** Centro verticale di una riga (uscita) o di una porta d'ingresso del mixer, dall'alto del nodo. */
export const mixerRowY = (index: number): number => MIXER_PAD + (index + 0.5) * MIXER_ROW;

export function nodeSize(node: GraphNode, config: CamillaConfig): { w: number; h: number } {
  if (node.kind === "block") {
    const n = blockPorts(node);
    return { w: NODE_W, h: n <= 1 ? NODE_H : Math.max(NODE_H, n * BLOCK_ROW + 2 * BLOCK_PAD) };
  }
  if (node.kind === "group") {
    const n = blockPorts(node);
    return { w: GROUP_W, h: Math.max(GROUP_H, n * BLOCK_ROW + 2 * BLOCK_PAD) };
  }
  if (node.kind === "mixer") {
    const { inputs, outputs } = portCounts(node, config);
    return { w: mixerWidth(inputs), h: MIXER_PAD + Math.max(inputs, outputs, 1) * MIXER_ROW + 8 };
  }
  return { w: node.kind === "output" ? OUT_W : IO_W, h: IO_H };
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
  if (node.kind === "mixer") return { x, y: at.y + mixerRowY(port) };
  // porte centrate in altezza: stesso margine sopra e sotto, il nome del blocco sta in mezzo
  if ((node.kind === "block" || node.kind === "group") && blockPorts(node) > 1) return { x, y: at.y + (h - blockPorts(node) * BLOCK_ROW) / 2 + (port + 0.5) * BLOCK_ROW };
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

/**
 * Quanto è leggibile una disposizione: incroci tra cavi (pesano di più) e cavi che passano dietro
 * a un blocco che non è né la partenza né l'arrivo. Più basso è meglio. I cavi sono approssimati
 * con segmenti dritti: basta per confrontare due disposizioni.
 */
export function layoutScore(graph: Graph, config: CamillaConfig, layout: Layout): number {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const segs: Array<[Point, Point, Cable]> = [];
  for (const c of graph.cables) {
    const a = byId.get(c.from.node);
    const b = byId.get(c.to.node);
    if (!a || !b || !layout[a.id] || !layout[b.id]) continue;
    segs.push([portPoint(a, config, layout[a.id], "out", c.from.port), portPoint(b, config, layout[b.id], "in", c.to.port), c]);
  }
  const side = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const [p, q] = segs[i];
      const [r, t] = segs[j];
      if (side(r, t, p) * side(r, t, q) < 0 && side(p, q, r) * side(p, q, t) < 0) crossings++;
    }
  }
  let behind = 0;
  for (const [p, q, c] of segs) {
    const hit = graph.nodes.some((n) => {
      if (n.id === c.from.node || n.id === c.to.node || !layout[n.id]) return false;
      const { w, h } = nodeSize(n, config);
      const r = layout[n.id];
      for (let k = 1; k < 20; k++) {
        const x = p.x + ((q.x - p.x) * k) / 20;
        const y = p.y + ((q.y - p.y) * k) / 20;
        if (x > r.x && x < r.x + w && y > r.y && y < r.y + h) return true;
      }
      return false;
    });
    if (hit) behind++;
  }
  return crossings * 3 + behind;
}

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
    colX.set(d, ceilGrid(x));
    x = ceilGrid(x) + (widthOf.get(d) ?? 0) + COL_GAP;
  }
  // Altezza: ogni nodo si allinea alla media delle porte da cui riceve i cavi, così i cavi
  // restano corti e quasi orizzontali; se due nodi di una colonna si sovrappongono, si impilano.
  // (Prima ogni canale aveva una corsia fissa di LANE_H: con molti canali le uscite finivano
  // lontanissime e i cavi scendevano a ventaglio incrociandosi.)
  const incomingOf = new Map<string, Cable[]>();
  const outgoingOf = new Map<string, Cable[]>();
  for (const c of graph.cables) {
    if (!byId.has(c.from.node) || !byId.has(c.to.node)) continue;
    incomingOf.set(c.to.node, [...(incomingOf.get(c.to.node) ?? []), c]);
    outgoingOf.set(c.from.node, [...(outgoingOf.get(c.from.node) ?? []), c]);
  }
  const depths = [...columns.keys()].sort((a, b) => a - b);
  const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
  /** Altezza ideale di un nodo rispetto ai vicini già piazzati (prima/dopo di lui). */
  const wanted = (n: GraphNode, side: "in" | "out"): number | null => {
    const list = (side === "in" ? incomingOf : outgoingOf).get(n.id) ?? [];
    const ys = list.flatMap((c) => {
      const other = byId.get(side === "in" ? c.from.node : c.to.node)!;
      if (!layout[other.id]) return [];
      const there = portPoint(other, config, layout[other.id], side === "in" ? "out" : "in", side === "in" ? c.from.port : c.to.port).y;
      const here = portPoint(n, config, { x: 0, y: 0 }, side, side === "in" ? c.to.port : c.from.port).y;
      return [there - here];
    });
    return ys.length ? mean(ys) : null;
  };
  /** Mette i nodi di una colonna all'altezza voluta, impilandoli senza sovrapposizioni. */
  const placeColumn = (d: number, target: Map<string, number>) => {
    const nodes = columns.get(d)!;
    // le uscite restano in ordine di canale; gli altri nodi in ordine di altezza voluta
    nodes.sort(
      (a, b) =>
        (a.kind === "output" && b.kind === "output" ? (a.channel ?? 0) - (b.channel ?? 0) : 0) ||
        (target.get(a.id) ?? 0) - (target.get(b.id) ?? 0) ||
        (lane.get(a.id) ?? 0) - (lane.get(b.id) ?? 0) ||
        (a.order ?? 0) - (b.order ?? 0) ||
        a.id.localeCompare(b.id),
    );
    let y = -Infinity;
    for (const n of nodes) {
      // sulla griglia, come lo Snap: i blocchi spostati a mano restano allineati con questi
      const top = Math.max(Math.round((target.get(n.id) ?? 0) / GRID) * GRID, ceilGrid(y)) || 0;
      layout[n.id] = { x: colX.get(d) ?? 0, y: top };
      y = top + nodeSize(n, config).h + 4;
    }
  };
  // 1) in avanti: ogni colonna si allinea ai cavi che arrivano
  for (const d of depths) {
    const target = new Map<string, number>();
    for (const n of columns.get(d)!) target.set(n.id, wanted(n, "in") ?? (lane.get(n.id) ?? n.channel ?? 0) * (IO_H + 16));
    placeColumn(d, target);
  }
  // 2) indietro e 3) di nuovo in avanti: ogni nodo si mette a metà tra chi gli manda e chi riceve
  const both = (n: GraphNode) => {
    const a = wanted(n, "in");
    const b = wanted(n, "out");
    return a !== null && b !== null ? (a + b) / 2 : (a ?? b ?? layout[n.id]?.y ?? 0);
  };
  for (const d of [...depths].reverse().slice(1)) {
    if (d === depths[0]) continue; // gli ingressi del dispositivo restano in ordine di canale
    const target = new Map<string, number>();
    for (const n of columns.get(d)!) target.set(n.id, both(n));
    placeColumn(d, target);
  }
  // passata finale in avanti solo sui cavi in arrivo: le catene di blocchi tornano dritte.
  // In più un blocco che sta sul percorso di cavi che lo scavalcano (es. dal mixer a un blocco
  // multicanale più avanti) sale sopra quel fascio, e la sua catena lo segue.
  const depthOf2 = (id: string) => depth.get(id) ?? 0;
  /** Altezze occupate dai cavi che attraversano la fascia x [x0, x1] senza fermarsi in questa colonna. */
  const passingBands = (d: number, x0: number, x1: number): Array<[number, number]> => {
    const bands: Array<[number, number]> = [];
    for (const c of graph.cables) {
      const a = byId.get(c.from.node);
      const b = byId.get(c.to.node);
      if (!a || !b || !layout[a.id] || !layout[b.id]) continue;
      if (!(depthOf2(a.id) < d && depthOf2(b.id) > d)) continue;
      const p = portPoint(a, config, layout[a.id], "out", c.from.port);
      const q = portPoint(b, config, layout[b.id], "in", c.to.port);
      // il cavo è una curva a S con tangenti orizzontali: y segue una smoothstep tra i due capi
      const yAt = (x: number) => {
        const t = Math.min(1, Math.max(0, (x - p.x) / Math.max(1, q.x - p.x)));
        return p.y + (q.y - p.y) * (3 * t * t - 2 * t * t * t);
      };
      const ys = [yAt(x0), yAt((x0 + x1) / 2), yAt(x1)];
      bands.push([Math.min(...ys), Math.max(...ys)]);
    }
    return bands;
  };
  const MARGIN_Y = 10;
  for (const d of depths.slice(1)) {
    const target = new Map<string, number>();
    for (const n of columns.get(d)!) target.set(n.id, wanted(n, "in") ?? layout[n.id]?.y ?? 0);
    placeColumn(d, target);
    if (d === depths[depths.length - 1]) continue; // le uscite restano allineate ai loro cavi
    const nodes = columns.get(d)!;
    const x0 = colX.get(d) ?? 0;
    const x1 = x0 + (widthOf.get(d) ?? 0);
    const bands = passingBands(d, x0, x1);
    if (bands.length === 0) continue;
    // si tiene lo spostamento solo se la disposizione diventa più leggibile
    const before = new Map(nodes.map((n) => [n.id, layout[n.id]]));
    const scoreBefore = layoutScore(graph, config, layout);
    // chi sta sul percorso dei cavi si sposta dalla parte più vicina (sopra o sotto il fascio)
    const free = (top: number, h: number) => !bands.some(([lo, hi]) => top < hi + MARGIN_Y && top + h > lo - MARGIN_Y);
    const nearestFree = (top: number, h: number): number => {
      if (free(top, h)) return top;
      for (let step = GRID; step < 4000; step += GRID) {
        if (free(top - step, h)) return top - step;
        if (free(top + step, h)) return top + step;
      }
      return top;
    };
    for (const n of nodes) layout[n.id] = { x: layout[n.id].x, y: nearestFree(layout[n.id].y, nodeSize(n, config).h) };
    // di nuovo in ordine, senza sovrapposizioni tra blocchi
    let y = -Infinity;
    for (const n of [...nodes].sort((p, q) => layout[p.id].y - layout[q.id].y)) {
      const h = nodeSize(n, config).h;
      const top = layout[n.id].y < y ? nearestFree(ceilGrid(y), h) : layout[n.id].y;
      layout[n.id] = { x: layout[n.id].x, y: Math.max(top, ceilGrid(y)) || 0 };
      y = layout[n.id].y + h + 4;
    }
    if (layoutScore(graph, config, layout) >= scoreBefore) for (const [id, pos] of before) layout[id] = pos;
  }
  // tutto il grafo parte da y = 0
  const minY = Math.min(...Object.values(layout).map((p) => p.y));
  if (Number.isFinite(minY) && minY !== 0) for (const id of Object.keys(layout)) layout[id] = { ...layout[id], y: layout[id].y - minY };
  let bottom = 0;
  for (const n of active) if (layout[n.id]) bottom = Math.max(bottom, layout[n.id].y + nodeSize(n, config).h + 16);

  // blocchi liberi: una fila sotto il resto
  let fx = 0;
  const free = graph.nodes.filter((n) => !connected.has(n.id) && n.kind !== "input" && n.kind !== "output");
  const rowTop = active.length ? ceilGrid(bottom + 40) : 0;
  free.forEach((n) => {
    layout[n.id] = { x: fx, y: rowTop };
    fx = ceilGrid(fx + nodeSize(n, config).w + 24);
  });
  // ingressi/uscite scollegati (grafo vuoto): colonne ai lati
  const lonely = graph.nodes.filter((n) => !connected.has(n.id) && (n.kind === "input" || n.kind === "output"));
  const outX = ceilGrid((x || 0) + 40);
  for (const n of lonely) {
    layout[n.id] = n.kind === "input" ? { x: 0, y: ceilGrid((n.channel ?? 0) * 56) } : { x: outX + 400, y: ceilGrid((n.channel ?? 0) * 56) };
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

// ---------------------------------------------------------------------------
// Snap: griglia e guide di allineamento
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SnapResult {
  x: number;
  y: number;
  /** Coordinate x delle guide verticali (allineamento orizzontale) e y delle guide orizzontali. */
  guides: { x: number[]; y: number[] };
}

/** Migliore spostamento (entro la soglia) che allinea sinistra/centro/destra del blocco a quelli degli altri. */
function alignAxis(start: number, size: number, others: ReadonlyArray<[number, number]>, threshold: number): { delta: number; at: number[] } | null {
  let best: number | null = null;
  const mine = [start, start + size / 2, start + size];
  for (const [o, os] of others) {
    for (const t of [o, o + os / 2, o + os]) {
      for (const m of mine) {
        const d = t - m;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
  }
  if (best === null) return null;
  const moved = [start + best, start + best + size / 2, start + best + size];
  const at: number[] = [];
  for (const [o, os] of others) {
    for (const t of [o, o + os / 2, o + os]) {
      if (moved.some((m) => Math.abs(m - t) < 0.01) && !at.includes(t)) at.push(t);
    }
  }
  return { delta: best, at };
}

/**
 * Posizione agganciata di un blocco trascinato: prima gli allineamenti con gli
 * altri blocchi (bordi e centri, entro `threshold` px), altrimenti la griglia.
 * Ogni asse è indipendente.
 */
export function snapPosition(rect: Rect, others: readonly Rect[], grid = GRID, threshold = 6): SnapResult {
  const ax = alignAxis(rect.x, rect.w, others.map((o) => [o.x, o.w] as [number, number]), threshold);
  const ay = alignAxis(rect.y, rect.h, others.map((o) => [o.y, o.h] as [number, number]), threshold);
  return {
    x: ax ? rect.x + ax.delta : Math.round(rect.x / grid) * grid,
    y: ay ? rect.y + ay.delta : Math.round(rect.y / grid) * grid,
    guides: { x: ax?.at ?? [], y: ay?.at ?? [] },
  };
}

// ---------------------------------------------------------------------------
// Da una porta al canale del dispositivo (per i meter)
// ---------------------------------------------------------------------------

/**
 * Segue i cavi da una porta fino a un ingresso o a un'uscita del dispositivo,
 * attraversando i blocchi corsia per corsia (mai i mixer). Restituisce il lato
 * e il canale da cui leggere il livello, o null se non è determinabile.
 */
export function tracePortChannel(
  graph: Graph,
  nodeId: string,
  side: "in" | "out",
  port: number,
): { side: "capture" | "playback"; channel: number } | null {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  let id = nodeId;
  let p = port;
  let dir = side;
  for (let hop = 0; hop < 24; hop++) {
    const cable =
      dir === "in"
        ? graph.cables.find((c) => c.to.node === id && c.to.port === p)
        : graph.cables.find((c) => c.from.node === id && c.from.port === p);
    if (!cable) return null;
    const next = byId.get(dir === "in" ? cable.from.node : cable.to.node);
    if (!next) return null;
    if (next.kind === "input") return { side: "capture", channel: next.channel ?? 0 };
    if (next.kind === "output") return { side: "playback", channel: next.channel ?? 0 };
    if (next.kind !== "block") return null;
    id = next.id;
    p = dir === "in" ? cable.from.port : cable.to.port;
  }
  return null;
}
