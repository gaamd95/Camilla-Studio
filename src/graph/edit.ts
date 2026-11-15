// Camilla Studio - modifiche al grafo (funzioni pure): collegare, staccare,
// inserire un blocco su un cavo, estrarlo, rinominare.

import type { CamillaConfig } from "../types/camilla.ts";
import { makeCable, portCounts } from "./model.ts";
import type { Cable, Graph, GraphNode, PortRef } from "./model.ts";

export function uniqueNodeId(graph: Graph, base: string): string {
  const used = new Set(graph.nodes.map((n) => n.id));
  let id = base;
  for (let k = 2; used.has(id); k++) id = `${base}#${k}`;
  return id;
}

const ins = (graph: Graph, id: string) => graph.cables.filter((c) => c.to.node === id);
const outs = (graph: Graph, id: string) => graph.cables.filter((c) => c.from.node === id);

/** Il nodo non ha nessun cavo. */
export const isFree = (graph: Graph, id: string): boolean =>
  !graph.cables.some((c) => c.from.node === id || c.to.node === id);

/** Canali che arrivano all'ingresso di un blocco, ordinati. */
export function channelsInto(graph: Graph, id: string): number[] {
  return [...new Set(ins(graph, id).map((c) => c.channel))].sort((a, b) => a - b);
}

export function addNode(graph: Graph, node: GraphNode): Graph {
  return { ...graph, nodes: [...graph.nodes, node] };
}

export function removeCable(graph: Graph, cableId: string): Graph {
  if (!graph.cables.some((c) => c.id === cableId)) return graph;
  return { ...graph, cables: graph.cables.filter((c) => c.id !== cableId) };
}

export function updateNode(graph: Graph, id: string, patch: Partial<GraphNode>): Graph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

/** Canali che escono da una porta di uscita, se si dovesse trascinare un cavo da lì. */
export function channelsAt(graph: Graph, from: PortRef): number[] {
  const node = graph.nodes.find((n) => n.id === from.node);
  if (!node) return [];
  if (node.kind === "input") return [node.channel ?? 0];
  if (node.kind === "mixer") return [from.port];
  if (node.kind === "block") return channelsInto(graph, node.id);
  return [];
}

export type ConnectResult = { ok: true; graph: Graph; added: Cable[] } | { ok: false; reason: string };

/**
 * Collega una porta di uscita a una d'ingresso: un cavo per ogni canale che
 * passa dalla porta di partenza (e che la destinazione può accettare).
 * Su uscite e ingressi del mixer un cavo già presente viene sostituito.
 */
export function connectPorts(graph: Graph, config: CamillaConfig, from: PortRef, to: PortRef): ConnectResult {
  const a = graph.nodes.find((n) => n.id === from.node);
  const b = graph.nodes.find((n) => n.id === to.node);
  if (!a || !b || a.id === b.id) return { ok: false, reason: "Collegamento non possibile" };
  if (from.port >= portCounts(a, config).outputs || to.port >= portCounts(b, config).inputs) {
    return { ok: false, reason: "Collega una porta di uscita a una porta di ingresso" };
  }
  let channels = channelsAt(graph, from);
  if (a.kind === "block") {
    // un blocco su più canali: i canali già in uscita non si duplicano
    const fresh = channels.filter(
      (c) => !graph.cables.some((k) => k.from.node === from.node && k.from.port === from.port && k.channel === c),
    );
    if (fresh.length > 0) channels = fresh;
  }
  if (channels.length === 0) return { ok: false, reason: "Il blocco non riceve ancora nessun canale: collega prima il suo ingresso" };
  if (b.kind === "output") channels = channels.filter((c) => c === b.channel);
  if (b.kind === "mixer") channels = channels.filter((c) => c === to.port);
  if (channels.length === 0) return { ok: false, reason: "Il canale che passa da qui non corrisponde alla porta di destinazione" };

  let cables = graph.cables;
  const added: Cable[] = [];
  for (const channel of channels) {
    const cable = makeCable(from, to, channel);
    if (cables.some((c) => c.id === cable.id)) continue;
    if (b.kind === "output" || b.kind === "mixer") {
      cables = cables.filter((c) => !(c.to.node === to.node && c.to.port === to.port && c.channel === channel));
    }
    cables = [...cables, cable];
    added.push(cable);
  }
  if (added.length === 0) return { ok: false, reason: "Questi nodi sono già collegati" };
  return { ok: true, graph: { ...graph, cables }, added };
}

/** Sposta un'estremità di un cavo su un'altra porta (stesso canale). */
export function moveCableEnd(
  graph: Graph,
  config: CamillaConfig,
  cableId: string,
  end: "from" | "to",
  target: PortRef,
): ConnectResult {
  const cable = graph.cables.find((c) => c.id === cableId);
  if (!cable) return { ok: false, reason: "Cavo non trovato" };
  const rest = removeCable(graph, cableId);
  const from = end === "from" ? target : cable.from;
  const to = end === "to" ? target : cable.to;
  const a = rest.nodes.find((n) => n.id === from.node);
  const b = rest.nodes.find((n) => n.id === to.node);
  if (!a || !b || a.id === b.id) return { ok: false, reason: "Collegamento non possibile" };
  if (from.port >= portCounts(a, config).outputs || to.port >= portCounts(b, config).inputs) {
    return { ok: false, reason: "Collega una porta di uscita a una porta di ingresso" };
  }
  if (b.kind === "output" && b.channel !== cable.channel) {
    return { ok: false, reason: "Questa uscita accetta un altro canale" };
  }
  if (b.kind === "mixer" && to.port !== cable.channel) {
    return { ok: false, reason: "Questo ingresso del mixer accetta un altro canale" };
  }
  if (a.kind === "mixer" && from.port !== cable.channel) {
    return { ok: false, reason: "Da questa uscita del mixer esce un altro canale" };
  }
  if (a.kind === "input" && a.channel !== cable.channel) {
    return { ok: false, reason: "Questo ingresso porta un altro canale" };
  }
  if (a.kind === "block" && !channelsInto(rest, a.id).includes(cable.channel)) {
    return { ok: false, reason: "Il blocco non riceve questo canale" };
  }
  const moved = makeCable(from, to, cable.channel);
  if (rest.cables.some((c) => c.id === moved.id)) return { ok: false, reason: "Questi nodi sono già collegati" };
  let cables = rest.cables;
  if (b.kind === "output" || b.kind === "mixer") {
    cables = cables.filter((c) => !(c.to.node === to.node && c.to.port === to.port && c.channel === cable.channel));
  }
  return { ok: true, graph: { ...rest, cables: [...cables, moved] }, added: [moved] };
}

/** Mette un blocco libero in mezzo a un cavo (per il canale di quel cavo). */
export function insertOnCable(graph: Graph, nodeId: string, cableId: string): Graph | null {
  const cable = graph.cables.find((c) => c.id === cableId);
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!cable || node?.kind !== "block" || !isFree(graph, nodeId)) return null;
  const into: PortRef = { node: nodeId, port: 0 };
  const cables = graph.cables.filter((c) => c.id !== cableId);
  cables.push(makeCable(cable.from, into, cable.channel), makeCable(into, cable.to, cable.channel));
  return { ...graph, cables };
}

/** Stacca un blocco e ricollega tra loro i suoi vicini, canale per canale. */
export function liftBlock(graph: Graph, nodeId: string): Graph {
  const inCables = ins(graph, nodeId);
  const outCables = outs(graph, nodeId);
  const rest = graph.cables.filter((c) => c.from.node !== nodeId && c.to.node !== nodeId);
  for (const i of inCables) {
    const o = outCables.find((c) => c.channel === i.channel);
    if (!o) continue;
    const joined = makeCable(i.from, o.to, i.channel);
    if (!rest.some((c) => c.id === joined.id)) rest.push(joined);
  }
  return { ...graph, cables: rest };
}

/** Elimina un nodo; per i blocchi i vicini restano collegati tra loro. */
export function deleteNode(graph: Graph, nodeId: string): Graph {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node || node.kind === "input" || node.kind === "output") return graph;
  const lifted = node.kind === "block" ? liftBlock(graph, nodeId) : graph;
  return {
    nodes: lifted.nodes.filter((n) => n.id !== nodeId),
    cables: lifted.cables.filter((c) => c.from.node !== nodeId && c.to.node !== nodeId),
  };
}

/** Duplicato libero di un blocco (stesso tipo, riferimento diverso). */
export function freeBlock(graph: Graph, ref: { filter: string } | { processor: string }): { graph: Graph; node: GraphNode } {
  const prefix = "filter" in ref ? "f" : "p";
  const id = uniqueNodeId(graph, `${prefix}:${"filter" in ref ? ref.filter : ref.processor}`);
  const node: GraphNode = { id, kind: "block", ...ref };
  return { graph: addNode(graph, node), node };
}

/** Un nuovo nodo mixer libero. */
export function freeMixer(graph: Graph, mixer: string): { graph: Graph; node: GraphNode } {
  const node: GraphNode = { id: uniqueNodeId(graph, `mixer:${mixer}`), kind: "mixer", mixer };
  return { graph: addNode(graph, node), node };
}

/** Cambia nome al filtro/processor riferito dai nodi e aggiorna l'id dei nodi; `idMap` serve per il layout. */
export function renameRef(
  graph: Graph,
  kind: "filter" | "processor" | "mixer",
  from: string,
  to: string,
): { graph: Graph; idMap: Record<string, string> } {
  const idMap: Record<string, string> = {};
  const prefix = kind === "filter" ? "f" : kind === "processor" ? "p" : "mixer";
  const taken = new Set(graph.nodes.map((n) => n.id));
  const nodes = graph.nodes.map((n) => {
    if (n[kind] !== from) return n;
    const old = n.id;
    let id = `${prefix}:${to}`;
    for (let k = 2; taken.has(id); k++) id = `${prefix}:${to}#${k}`;
    taken.add(id);
    idMap[old] = id;
    return { ...n, id, [kind]: to };
  });
  const map = (r: PortRef): PortRef => (idMap[r.node] ? { ...r, node: idMap[r.node] } : r);
  const cables = graph.cables.map((c) => (idMap[c.from.node] || idMap[c.to.node] ? makeCable(map(c.from), map(c.to), c.channel) : c));
  return { graph: { nodes, cables }, idMap };
}

/** Toglie i cavi che puntano a porte di un mixer che non esistono più. */
export function dropInvalidPorts(graph: Graph, config: CamillaConfig): Graph {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const cables = graph.cables.filter((c) => {
    const a = byId.get(c.from.node);
    const b = byId.get(c.to.node);
    if (!a || !b) return false;
    return c.from.port < portCounts(a, config).outputs && c.to.port < portCounts(b, config).inputs;
  });
  return cables.length === graph.cables.length ? graph : { ...graph, cables };
}
