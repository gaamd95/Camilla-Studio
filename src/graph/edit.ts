// Camilla Studio - modifiche al grafo (funzioni pure): collegare, staccare,
// inserire un blocco su un cavo, estrarlo, rinominare.

import type { CamillaConfig } from "../types/camilla.ts";
import { blockPorts, makeCable, portCounts } from "./model.ts";
import type { Cable, Graph, GraphNode, PortRef } from "./model.ts";
import { t } from "../i18n/index.ts";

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

/** Canale che passa per ogni porta di un blocco (null = porta senza cavo d'ingresso). */
export function portChannels(graph: Graph, node: GraphNode): Array<number | null> {
  return Array.from({ length: blockPorts(node) }, (_, i) => ins(graph, node.id).find((c) => c.to.port === i)?.channel ?? null);
}

/** Canali che escono da una porta di uscita, se si dovesse trascinare un cavo da lì. */
export function channelsAt(graph: Graph, from: PortRef): number[] {
  const node = graph.nodes.find((n) => n.id === from.node);
  if (!node) return [];
  if (node.kind === "input") return [node.channel ?? 0];
  if (node.kind === "mixer") return [from.port];
  if (node.kind === "block") {
    const c = ins(graph, node.id).find((k) => k.to.port === from.port);
    return c ? [c.channel] : [];
  }
  return [];
}

export type ConnectResult = { ok: true; graph: Graph; added: Cable[] } | { ok: false; reason: string };

/** Mette un cavo nel grafo `rest` (senza di esso): controlla le porte, sostituisce il cavo già sulla porta d'ingresso. */
function place(rest: Graph, config: CamillaConfig, from: PortRef, to: PortRef, channel: number): ConnectResult {
  const a = rest.nodes.find((n) => n.id === from.node);
  const b = rest.nodes.find((n) => n.id === to.node);
  if (!a || !b || a.id === b.id) return { ok: false, reason: t("Collegamento non possibile") };
  if (from.port < 0 || to.port < 0 || from.port >= portCounts(a, config).outputs || to.port >= portCounts(b, config).inputs) {
    return { ok: false, reason: t("Collega una porta di uscita a una porta di ingresso") };
  }
  if (b.kind === "output" && b.channel !== channel) return { ok: false, reason: t("Questa uscita accetta un altro canale") };
  if (b.kind === "mixer" && to.port !== channel) return { ok: false, reason: t("Questo ingresso del mixer accetta un altro canale") };
  if (a.kind === "mixer" && from.port !== channel) return { ok: false, reason: t("Da questa uscita del mixer esce un altro canale") };
  if (a.kind === "input" && a.channel !== channel) return { ok: false, reason: t("Questo ingresso porta un altro canale") };
  if (a.kind === "block" && !channelsAt(rest, from).includes(channel)) {
    return { ok: false, reason: t("Il blocco non riceve questo canale su questa porta: collega prima il suo ingresso") };
  }
  if (rest.cables.some((c) => c.from.node === from.node && c.from.port === from.port)) {
    return { ok: false, reason: t("Questa uscita è già collegata: un canale non si divide senza un mixer") };
  }
  if (b.kind === "block" && rest.cables.some((c) => c.to.node === b.id && c.to.port !== to.port && c.channel === channel)) {
    return { ok: false, reason: t("Questo canale entra già in un'altra porta del blocco") };
  }
  const cable = makeCable(from, to, channel);
  let cables = rest.cables.filter((c) => !(c.to.node === to.node && c.to.port === to.port));
  if (b.kind === "block") {
    // la corsia cambia canale: il cavo in uscita di quella porta non vale più
    const old = rest.cables.find((c) => c.to.node === to.node && c.to.port === to.port);
    if (old && old.channel !== channel) cables = cables.filter((c) => !(c.from.node === to.node && c.from.port === to.port));
  }
  return { ok: true, graph: { ...rest, cables: [...cables, cable] }, added: [cable] };
}

/**
 * Collega una porta di uscita a una d'ingresso con un cavo (il canale è quello che
 * passa dalla porta di partenza). Il cavo già presente sulla porta d'ingresso
 * viene sostituito.
 */
export function connectPorts(graph: Graph, config: CamillaConfig, from: PortRef, to: PortRef): ConnectResult {
  const [channel] = channelsAt(graph, from);
  if (channel === undefined) return { ok: false, reason: t("Questa porta non riceve ancora nessun canale: collega prima il suo ingresso") };
  if (graph.cables.some((c) => c.from.node === from.node && c.from.port === from.port && c.to.node === to.node && c.to.port === to.port)) {
    return { ok: false, reason: t("Questi nodi sono già collegati") };
  }
  return place(graph, config, from, to, channel);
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
  if (!cable) return { ok: false, reason: t("Cavo non trovato") };
  const rest = removeCable(graph, cableId);
  const from = end === "from" ? target : cable.from;
  const to = end === "to" ? target : cable.to;
  return place(rest, config, from, to, cable.channel);
}

/**
 * Mette un blocco in mezzo a un cavo (per il canale di quel cavo): nella porta 0 di
 * un blocco libero a una porta, altrimenti nella prima coppia di porte libere.
 */
export function insertOnCable(graph: Graph, nodeId: string, cableId: string): Graph | null {
  const cable = graph.cables.find((c) => c.id === cableId);
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!cable || node?.kind !== "block") return null;
  const taken = new Set(ins(graph, nodeId).map((c) => c.channel));
  if (taken.has(cable.channel)) return null;
  let port = -1;
  for (let i = 0; i < blockPorts(node) && port < 0; i++) {
    if (!graph.cables.some((c) => (c.to.node === nodeId && c.to.port === i) || (c.from.node === nodeId && c.from.port === i))) port = i;
  }
  if (port < 0) return null;
  const into: PortRef = { node: nodeId, port };
  const cables = graph.cables.filter((c) => c.id !== cableId);
  cables.push(makeCable(cable.from, into, cable.channel), makeCable(into, cable.to, cable.channel));
  return { ...graph, cables };
}

/** La coppia di porte `port` di un blocco è del tutto libera: niente in ingresso né in uscita. */
export function freePortPair(graph: Graph, nodeId: string, port: number): boolean {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (node?.kind !== "block" || port < 0 || port >= blockPorts(node)) return false;
  return !graph.cables.some((c) => (c.to.node === nodeId && c.to.port === port) || (c.from.node === nodeId && c.from.port === port));
}

/**
 * Come insertOnCable, ma sulla coppia di porte scelta: l'estremità di un cavo lasciata su una
 * porta libera di un blocco (ingresso o uscita) mette il blocco in mezzo al cavo.
 * Null se la coppia non è libera o il blocco riceve già quel canale.
 */
export function insertOnCableAt(graph: Graph, nodeId: string, cableId: string, port: number): Graph | null {
  const cable = graph.cables.find((c) => c.id === cableId);
  if (!cable || cable.from.node === nodeId || cable.to.node === nodeId) return null;
  if (!freePortPair(graph, nodeId, port)) return null;
  if (ins(graph, nodeId).some((c) => c.channel === cable.channel)) return null;
  const into: PortRef = { node: nodeId, port };
  const cables = graph.cables.filter((c) => c.id !== cableId);
  cables.push(makeCable(cable.from, into, cable.channel), makeCable(into, cable.to, cable.channel));
  return { ...graph, cables };
}

/** Cambia il numero di porte di un blocco: le nuove sono vuote, quelle tolte (le ultime) perdono i cavi. */
export function setBlockPorts(graph: Graph, nodeId: string, count: number): Graph {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node || node.kind !== "block") return graph;
  const n = Math.max(1, Math.floor(count));
  if (n === blockPorts(node)) return graph;
  const cables = graph.cables.filter(
    (c) => !((c.to.node === nodeId && c.to.port >= n) || (c.from.node === nodeId && c.from.port >= n)),
  );
  return { nodes: graph.nodes.map((k) => (k.id === nodeId ? { ...k, ports: n } : k)), cables };
}

/** Stacca un blocco e ricollega tra loro i suoi vicini, canale per canale. */
export function liftBlock(graph: Graph, nodeId: string): Graph {
  const inCables = ins(graph, nodeId);
  const outCables = outs(graph, nodeId);
  const rest = graph.cables.filter((c) => c.from.node !== nodeId && c.to.node !== nodeId);
  for (const i of inCables) {
    const o = outCables.find((c) => c.from.port === i.to.port && c.channel === i.channel);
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
export function freeBlock(
  graph: Graph,
  ref: { filter: string } | { processor: string },
  ports = 1,
): { graph: Graph; node: GraphNode } {
  const prefix = "filter" in ref ? "f" : "p";
  const id = uniqueNodeId(graph, `${prefix}:${"filter" in ref ? ref.filter : ref.processor}`);
  const node: GraphNode = { id, kind: "block", ...ref, ports: Math.max(1, Math.floor(ports)) };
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
