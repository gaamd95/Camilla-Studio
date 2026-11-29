// Camilla Studio - blocchi raggruppati nel grafo della Pipeline (issue #4).
//
// Stesse regole della vista elenco (pipeline/groups.ts): blocchi filtro in
// catena sugli stessi canali e della stessa categoria diventano un solo nodo.
// È solo una vista: il grafo vero (e quindi la config) non cambia. I cavi che
// entrano nel gruppo sono quelli verso il primo blocco, quelli che escono partono
// dall'ultimo (stesso id): le modifiche ai cavi lavorano sempre sui blocchi veri.

import { filterCategory, groupKind, mergeCategory } from "../pipeline/groups.ts";
import type { FilterCategory } from "../pipeline/groups.ts";
import type { CamillaConfig } from "../types/camilla.ts";
import { entitySpan } from "../pipeline/entities.ts";
import { stepName } from "../pipeline/steps.ts";
import { entityId } from "./compile.ts";
import { GRID, autoLayout, blockPorts, nodeSize, portPoint } from "./model.ts";
import type { Cable, Graph, GraphNode, Layout } from "./model.ts";

export const GROUP_PREFIX = "grp:";

export interface GraphGroup {
  id: string;
  category: FilterCategory;
  /** Id dei blocchi, nell'ordine della catena. */
  members: string[];
  /** Nomi dei filtri, stesso ordine. */
  names: string[];
  /** Canali che il gruppo elabora (porta i → canale). */
  channels: number[];
  /** Tutti i filtri del gruppo sono in bypass. */
  bypassed: boolean;
  /** I filtri del gruppo in bypass: in un'entità divisa possono essere solo alcuni (issue #15). */
  bypassedNames: string[];
}

export interface CollapsedGraph {
  /** Grafo da disegnare: i gruppi al posto dei loro blocchi. */
  graph: Graph;
  groups: Map<string, GraphGroup>;
  /** Id di un blocco raggruppato → id del suo gruppo. */
  memberOf: Map<string, string>;
}

export const isGroupId = (id: string): boolean => id.startsWith(GROUP_PREFIX);

/** Categorie per cui anche un filtro da solo si mostra come blocco (con curva o riassunto). */
const SINGLE_BLOCK: ReadonlySet<FilterCategory> = new Set(["eq", "crossover", "dyn", "fir"]);

/**
 * Entità di un nodo del grafo: i pezzi di uno step diviso dal bypass di un filtro (issue #11)
 * sono una sola entità, `e:<primo step>`.
 */
function entityResolver(config: CamillaConfig): (e: string | undefined) => string | undefined {
  const spanOf = new Map<number, number[]>();
  return (e) => {
    const m = e ? /^e:(\d+)$/.exec(e) : null;
    if (!m) return e;
    const step = Number(m[1]);
    if (!spanOf.has(step)) spanOf.set(step, entitySpan(config, step));
    const span = spanOf.get(step)!;
    return span.length > 0 ? entityId(span[0]) : e;
  };
}

/**
 * Raggruppa le catene di blocchi filtro. Un blocco segue il precedente quando
 * ogni porta d'uscita del primo va, da sola, alla stessa porta del secondo e il
 * secondo non riceve altro: è il caso degli step consecutivi sugli stessi canali.
 * Un filtro in `separated` resta da solo e spezza la catena.
 */
export function collapseGraph(graph: Graph, config: CamillaConfig, separated: ReadonlySet<string> = new Set()): CollapsedGraph {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const entityOf = entityResolver(config);
  const outgoing = new Map<string, Cable[]>();
  const incoming = new Map<string, Cable[]>();
  for (const c of graph.cables) {
    outgoing.set(c.from.node, [...(outgoing.get(c.from.node) ?? []), c]);
    incoming.set(c.to.node, [...(incoming.get(c.to.node) ?? []), c]);
  }
  const categoryOf = (n: GraphNode): FilterCategory | null => {
    if (n.kind !== "block" || !n.filter || separated.has(n.filter)) return null;
    const filter = config.filters?.[n.filter];
    return filter ? filterCategory(filter) : null;
  };

  /** Il blocco che segue `n` nella stessa catena, se c'è. */
  const nextOf = (n: GraphNode): GraphNode | null => {
    const cat = categoryOf(n);
    if (!cat) return null;
    const ports = blockPorts(n);
    const out = outgoing.get(n.id) ?? [];
    if (out.length !== ports) return null;
    const target = byId.get(out[0].to.node);
    if (!target || blockPorts(target) !== ports) return null;
    const targetCat = categoryOf(target);
    if (!targetCat || groupKind(targetCat) !== groupKind(cat)) return null;
    // bypass diverso: restano insieme solo i pezzi della stessa entità divisa (issue #15)
    if ((target.bypassed === true) !== (n.bypassed === true)) {
      const entity = entityOf(n.entity);
      if (entity === undefined || entity !== entityOf(target.entity)) return null;
    }
    const seen = new Set<number>();
    for (const c of out) {
      if (c.to.node !== target.id || c.to.port !== c.from.port || seen.has(c.from.port)) return null;
      seen.add(c.from.port);
    }
    const into = incoming.get(target.id) ?? [];
    if (into.length !== ports || into.some((c) => c.from.node !== n.id)) return null;
    return target;
  };

  const next = new Map<string, string>();
  const hasPrev = new Set<string>();
  for (const n of graph.nodes) {
    const m = nextOf(n);
    if (m) {
      next.set(n.id, m.id);
      hasPrev.add(m.id);
    }
  }

  const groups = new Map<string, GraphGroup>();
  const memberOf = new Map<string, string>();
  for (const n of graph.nodes) {
    if (hasPrev.has(n.id)) continue;
    // anche un filtro da solo diventa un blocco del suo tipo (curva o riassunto), se è collegato,
    // non è stato separato a mano ed è di un tipo che ha un blocco (EQ, crossover, ritardo/guadagno, FIR)
    if (!next.has(n.id)) {
      const cat = categoryOf(n);
      if (!cat || !SINGLE_BLOCK.has(cat) || !incoming.has(n.id)) continue;
    }
    const members = [n.id];
    for (let id = next.get(n.id); id && members.length < 10_000; id = next.get(id)) members.push(id);
    const id = `${GROUP_PREFIX}${n.id}`;
    const channels = (incoming.get(n.id) ?? []).slice().sort((a, b) => a.to.port - b.to.port).map((c) => c.channel);
    groups.set(id, {
      id,
      category: members.map((m) => categoryOf(byId.get(m)!)!).reduce(mergeCategory),
      members,
      names: members.map((m) => byId.get(m)!.filter!),
      channels,
      bypassed: members.every((m) => byId.get(m)!.bypassed === true),
      bypassedNames: members.filter((m) => byId.get(m)!.bypassed === true).map((m) => byId.get(m)!.filter!),
    });
    for (const m of members) memberOf.set(m, id);
  }
  if (groups.size === 0) return { graph, groups, memberOf };

  const nodes: GraphNode[] = [];
  for (const n of graph.nodes) {
    const gid = memberOf.get(n.id);
    if (!gid) nodes.push(n);
    else if (groups.get(gid)!.members[0] === n.id) {
      const g = groups.get(gid)!;
      nodes.push({ id: gid, kind: "group", ports: blockPorts(n), bypassed: g.bypassed || undefined, order: n.order, members: g.members });
    }
  }
  // i cavi interni al gruppo non si vedono; gli altri arrivano al gruppo (per disegno e
  // disposizione) ma tengono l'id del cavo vero, così selezionarli o staccarli lavora sul grafo vero
  const cables: Cable[] = [];
  for (const c of graph.cables) {
    const a = memberOf.get(c.from.node);
    const b = memberOf.get(c.to.node);
    if (a && a === b) continue;
    cables.push(a || b ? { ...c, from: a ? { node: a, port: c.from.port } : c.from, to: b ? { node: b, port: c.to.port } : c.to } : c);
  }
  return { graph: { nodes, cables }, groups, memberOf };
}

// ---------------------------------------------------------------------------
// Riquadri delle entità (issue #8)
// ---------------------------------------------------------------------------

export interface EntityFrame {
  entity: string;
  /** Nodi della vista (blocchi o gruppi) che stanno nel riquadro. */
  nodes: string[];
  /** Filtri dell'entità, in ordine di catena. */
  names: string[];
  /** Indice dello step Filter della config attuale che contiene quei filtri (-1 se non c'è). */
  step: number;
  /** Tutti gli step dell'entità: più di uno se un filtro in mezzo è in bypass (issue #11). */
  steps: number[];
  /** Nome dell'entità (description dello step), "" se non ce l'ha. */
  name: string;
}

/**
 * I riquadri da disegnare: uno per ogni entità con almeno due filtri o con un nome, quando
 * tutti i suoi nodi nella vista sono suoi. Step consecutivi sugli stessi canali finiscono negli
 * stessi gruppi (come nella vista elenco, dove si uniscono con «Unisci in un'entità»): niente riquadro.
 */
export function entityFrames(graph: Graph, view: Graph, config: CamillaConfig): EntityFrame[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const entityOf = entityResolver(config);
  const blocksOf = new Map<string, GraphNode[]>();
  for (const n of graph.nodes) {
    const entity = entityOf(n.entity);
    if (n.kind === "block" && n.filter && entity) blocksOf.set(entity, [...(blocksOf.get(entity) ?? []), n]);
  }
  const viewEntities = (v: GraphNode): Set<string | undefined> =>
    new Set(v.kind === "group" ? (v.members ?? []).map((m) => entityOf(byId.get(m)?.entity)) : [entityOf(v.entity)]);
  const frames: EntityFrame[] = [];
  for (const [entity, blocks] of blocksOf) {
    const owned = view.nodes.filter((v) => viewEntities(v).has(entity));
    if (owned.some((v) => viewEntities(v).size > 1)) continue;
    const names = blocks.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((b) => b.filter!);
    const first = (config.pipeline ?? []).findIndex((s) => s.type === "Filter" && s.names.includes(names[0]));
    const steps = first >= 0 ? entitySpan(config, first) : [];
    const step = steps.length > 0 ? steps[0] : -1;
    const name = stepName(config.pipeline?.[step]);
    if (names.length < 2 && name === "") continue;
    if (owned.length === 0) continue;
    frames.push({ entity, nodes: owned.map((v) => v.id), names, step, steps, name });
  }
  return frames;
}

// ---------------------------------------------------------------------------
// Disposizione automatica con le entità come blocchi fisici
// ---------------------------------------------------------------------------

/** Margine del riquadro attorno ai nodi (come nella vista) e spazio per la linguetta del nome. */
export const FRAME_PAD = 5;
const FRAME_TAB = 10;
/** Spazio minimo tra due blocchi della stessa entità e tra due unità impilate. */
const ENTITY_GAP = 30;
const UNIT_GAP = 30;

const snap = (v: number) => Math.round(v / GRID) * GRID;

interface Unit {
  ids: string[];
  x: number;
  y: number;
  r: number;
  b: number;
}

/**
 * Disposizione automatica in cui ogni entità è un blocco fisico: i suoi nodi restano nelle loro
 * colonne ma stanno su una sola riga, centrati sulla stessa linea orizzontale; poi entità e nodi
 * che si sovrappongono vengono spinti in basso, l'entità tutta insieme (riquadro e nome compresi).
 */
export function layoutWithEntities(view: Graph, real: Graph, config: CamillaConfig): Layout {
  return keepIoOrder(view, layoutBlocks(view, real, config));
}

/**
 * Ingressi e uscite sempre dall'1 in giù, come sulla scheda audio: i posti trovati dalla disposizione
 * restano, ma vengono riassegnati in ordine di canale (mai la 3 sopra la 2).
 */
function keepIoOrder(view: Graph, layout: Layout): Layout {
  for (const kind of ["input", "output"] as const) {
    const nodes = view.nodes.filter((n) => n.kind === kind && layout[n.id]);
    const slots = nodes.map((n) => layout[n.id]).sort((a, b) => a.y - b.y);
    nodes.sort((a, b) => (a.channel ?? 0) - (b.channel ?? 0)).forEach((n, i) => (layout[n.id] = { x: layout[n.id].x, y: slots[i].y }));
  }
  return layout;
}

function layoutBlocks(view: Graph, real: Graph, config: CamillaConfig): Layout {
  const layout = autoLayout(view, config);
  const frames = entityFrames(real, view, config);
  if (frames.length === 0) return layout;
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const size = (id: string) => nodeSize(byId.get(id)!, config);

  // 1. ogni entità su una riga: stesso centro verticale, nessun nodo addosso all'altro
  const inFrame = new Set<string>();
  for (const f of frames) {
    const ids = f.nodes.filter((id) => layout[id] && byId.has(id)).sort((a, b) => layout[a].x - layout[b].x);
    if (ids.length === 0) continue;
    ids.forEach((id) => inFrame.add(id));
    const center = ids.reduce((sum, id) => sum + layout[id].y + size(id).h / 2, 0) / ids.length;
    let minX = -Infinity;
    for (const id of ids) {
      const s = size(id);
      const x = Math.max(layout[id].x, minX);
      layout[id] = { x, y: snap(center - s.h / 2) };
      minX = Math.ceil((x + s.w + ENTITY_GAP) / GRID) * GRID;
    }
  }

  // 2. unità: un'entità (con riquadro e linguetta) oppure un nodo da solo
  const units: Unit[] = [];
  for (const f of frames) {
    const ids = f.nodes.filter((id) => layout[id] && byId.has(id));
    if (ids.length === 0) continue;
    units.push({
      ids,
      x: Math.min(...ids.map((id) => layout[id].x)) - FRAME_PAD,
      y: Math.min(...ids.map((id) => layout[id].y)) - FRAME_PAD - FRAME_TAB,
      r: Math.max(...ids.map((id) => layout[id].x + size(id).w)) + FRAME_PAD,
      b: Math.max(...ids.map((id) => layout[id].y + size(id).h)) + FRAME_PAD,
    });
  }
  for (const n of view.nodes) {
    if (inFrame.has(n.id) || !layout[n.id]) continue;
    const s = size(n.id);
    units.push({ ids: [n.id], x: layout[n.id].x, y: layout[n.id].y, r: layout[n.id].x + s.w, b: layout[n.id].y + s.h });
  }

  // 3. dall'alto in basso: chi si sovrappone a un'unità già sistemata scende sotto di lei
  units.sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: Unit[] = [];
  for (const u of units) {
    let dy = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const hit = placed.find((p) => u.x < p.r && u.r > p.x && u.y + dy < p.b + UNIT_GAP / 2 && u.b + dy > p.y - UNIT_GAP / 2);
      if (!hit) break;
      dy = Math.ceil((hit.b + UNIT_GAP - u.y) / GRID) * GRID;
    }
    if (dy !== 0) {
      for (const id of u.ids) layout[id] = { x: layout[id].x, y: layout[id].y + dy };
      u.y += dy;
      u.b += dy;
    }
    placed.push(u);
  }

  // 4. colonne centrate: la colonna più alta (di solito le entità) resta dov'è; le altre si mettono al
  //    baricentro dei nodi a cui sono collegate (a sinistra: quelli che alimentano, a destra: quelli da
  //    cui ricevono), poi si allargano quel tanto che basta per non sovrapporsi
  centerColumns(units, view, layout, config);

  // 5. ogni uscita con la porta alla stessa altezza della porta che la alimenta (cavo dritto)
  const outputs = view.nodes.filter((n) => n.kind === "output" && layout[n.id]);
  const target = new Map<string, number>();
  for (const o of outputs) {
    const c = view.cables.find((k) => k.to.node === o.id);
    const src = c ? byId.get(c.from.node) : undefined;
    if (!src || !layout[src.id]) continue;
    const from = portPoint(src, config, layout[src.id], "out", c!.from.port).y;
    const into = portPoint(o, config, { x: 0, y: 0 }, "in", 0).y;
    target.set(o.id, from - into);
  }
  // impilate in ordine di canale (come sulla scheda audio: mai la 3 sopra la 2, anche se la sua porta
  // sta più in alto), senza accavallarsi, poi tutto il gruppo spostato per restare centrato sulle porte
  const sorted = outputs.slice().sort((a, b) => (a.channel ?? 0) - (b.channel ?? 0));
  let floor = -Infinity;
  let drift = 0;
  for (const o of sorted) {
    const want = target.get(o.id) ?? layout[o.id].y;
    const y = Math.max(want, floor);
    drift += y - want;
    layout[o.id] = { x: layout[o.id].x, y };
    floor = y + size(o.id).h + 10;
  }
  if (sorted.length > 0 && drift > 0) {
    const shift = drift / sorted.length;
    for (const o of sorted) layout[o.id] = { x: layout[o.id].x, y: layout[o.id].y - shift };
  }
  return layout;
}

/**
 * Colonne (unità che si sovrappongono in orizzontale) centrate sui vicini. Ancora: la colonna più
 * alta; le colonne a sinistra si mettono al baricentro di ciò che alimentano, quelle a destra di ciò
 * da cui ricevono. Dentro una colonna l'ordine resta quello di partenza e nessuno si sovrappone.
 */
function centerColumns(units: Unit[], view: Graph, layout: Layout, config: CamillaConfig): void {
  if (units.length < 2) return;
  const nodeById = new Map(view.nodes.map((n) => [n.id, n]));
  const portY = (id: string, side: "in" | "out", port: number) => portPoint(nodeById.get(id)!, config, layout[id], side, port).y;
  const unitOf = new Map<string, Unit>();
  for (const u of units) for (const id of u.ids) unitOf.set(id, u);
  // colonne: intervalli orizzontali che si sovrappongono
  const byX = units.slice().sort((a, b) => a.x - b.x);
  const columns: Unit[][] = [];
  let end = -Infinity;
  for (const u of byX) {
    if (columns.length > 0 && u.x < end - 1) {
      columns[columns.length - 1].push(u);
      end = Math.max(end, u.r);
    } else {
      columns.push([u]);
      end = u.r;
    }
  }
  if (columns.length < 2) return;
  const height = (col: Unit[]) => Math.max(...col.map((u) => u.b)) - Math.min(...col.map((u) => u.y));
  let anchor = 0;
  columns.forEach((col, i) => {
    if (height(col) > height(columns[anchor])) anchor = i;
  });
  const center = (u: Unit) => (u.y + u.b) / 2;
  const move = (u: Unit, dy: number) => {
    if (dy === 0) return;
    for (const id of u.ids) layout[id] = { x: layout[id].x, y: layout[id].y + dy };
    u.y += dy;
    u.b += dy;
  };
  /**
   * Centro che allinea le porte dell'unità a quelle dei vicini già sistemati a cui è collegata
   * (cavi il più possibile dritti), o null. Contano le porte vere, non il centro del vicino: un blocco
   * sui canali 3-4 si mette davanti alle porte 3-4, non a metà di tutto il blocco che lo alimenta.
   */
  const wanted = (u: Unit, side: "right" | "left", done: Set<Unit>): number | null => {
    const ds: number[] = [];
    for (const c of view.cables) {
      const from = unitOf.get(c.from.node);
      const to = unitOf.get(c.to.node);
      if (!nodeById.has(c.from.node) || !nodeById.has(c.to.node) || !layout[c.from.node] || !layout[c.to.node]) continue;
      if (side === "right" && from === u && to && to !== u && done.has(to)) ds.push(portY(c.to.node, "in", c.to.port) - portY(c.from.node, "out", c.from.port));
      if (side === "left" && to === u && from && from !== u && done.has(from)) ds.push(portY(c.from.node, "out", c.from.port) - portY(c.to.node, "in", c.to.port));
    }
    return ds.length > 0 ? center(u) + ds.reduce((a, b) => a + b, 0) / ds.length : null;
  };
  const place = (col: Unit[], side: "right" | "left", done: Set<Unit>) => {
    const targets = col.map((u) => ({ u, c: wanted(u, side, done) ?? center(u) }));
    targets.sort((a, b) => a.c - b.c || a.u.y - b.u.y);
    // dall'alto: ognuno al suo baricentro, spinto giù se tocca il precedente
    let floor = -Infinity;
    let drift = 0;
    for (const { u, c } of targets) {
      const h = u.b - u.y;
      const top = Math.max(c - h / 2, floor);
      drift += top - (c - h / 2);
      move(u, top - u.y);
      floor = u.b + 30;
    }
    // il gruppo spinto in giù torna su di metà, così resta centrato sui baricentri
    if (drift > 0) for (const { u } of targets) move(u, -drift / targets.length);
    for (const { u } of targets) done.add(u);
  };
  const done = new Set<Unit>(columns[anchor]);
  for (let i = anchor - 1; i >= 0; i--) place(columns[i], "right", done);
  for (let i = anchor + 1; i < columns.length; i++) place(columns[i], "left", done);
  // sulla griglia, come lo Snap
  for (const u of units) move(u, snap(u.y) - u.y);
}

