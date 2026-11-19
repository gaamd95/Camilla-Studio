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
import { blockPorts } from "./model.ts";
import type { Cable, Graph, GraphNode } from "./model.ts";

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
  bypassed: boolean;
}

export interface CollapsedGraph {
  /** Grafo da disegnare: i gruppi al posto dei loro blocchi. */
  graph: Graph;
  groups: Map<string, GraphGroup>;
  /** Id di un blocco raggruppato → id del suo gruppo. */
  memberOf: Map<string, string>;
}

export const isGroupId = (id: string): boolean => id.startsWith(GROUP_PREFIX);

/**
 * Raggruppa le catene di blocchi filtro. Un blocco segue il precedente quando
 * ogni porta d'uscita del primo va, da sola, alla stessa porta del secondo e il
 * secondo non riceve altro: è il caso degli step consecutivi sugli stessi canali.
 * Un filtro in `separated` resta da solo e spezza la catena.
 */
export function collapseGraph(graph: Graph, config: CamillaConfig, separated: ReadonlySet<string> = new Set()): CollapsedGraph {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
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
    if ((target.bypassed === true) !== (n.bypassed === true)) return null;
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
    if (!next.has(n.id) || hasPrev.has(n.id)) continue;
    const members = [n.id];
    for (let id = next.get(n.id); id && members.length < 10_000; id = next.get(id)) members.push(id);
    if (members.length < 2) continue;
    const id = `${GROUP_PREFIX}${n.id}`;
    const channels = (incoming.get(n.id) ?? []).slice().sort((a, b) => a.to.port - b.to.port).map((c) => c.channel);
    groups.set(id, {
      id,
      category: members.map((m) => categoryOf(byId.get(m)!)!).reduce(mergeCategory),
      members,
      names: members.map((m) => byId.get(m)!.filter!),
      channels,
      bypassed: n.bypassed === true,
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
