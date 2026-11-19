// Camilla Studio - dal grafo alla pipeline e ritorno (funzioni pure).
//
// `graphFromConfig` legge la pipeline di CamillaDSP e ne ricava il grafo
// equivalente; `compileGraph` fa il contrario: segue i cavi, ordina i nodi in
// modo topologico e produce gli step. Un nodo senza cavi è "libero": resta tra
// i filtri ma non entra nella pipeline.

import { channelCounts, stepChannels } from "../eq/chain.ts";
import { canonical } from "../eq/edit.ts";
import type { CamillaConfig, Filter, Mixer, PipelineStep, Processor } from "../types/camilla.ts";
import { blockPorts, makeCable, portCounts } from "./model.ts";
import type { Cable, Graph, GraphNode, PortRef } from "./model.ts";
import { t } from "../i18n/index.ts";

// ---------------------------------------------------------------------------
// Config -> grafo
// ---------------------------------------------------------------------------

export const inputId = (channel: number): string => `in:${channel}`;
export const outputId = (channel: number): string => `out:${channel}`;
/** Id dell'entità di un blocco filtro: lo step Filter da cui viene. */
export const entityId = (stepIndex: number): string => `e:${stepIndex}`;

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let k = 2; used.has(id); k++) id = `${base}#${k}`;
  used.add(id);
  return id;
}

export function graphFromConfig(config: CamillaConfig): Graph {
  const nodes: GraphNode[] = [];
  const cables: Cable[] = [];
  const used = new Set<string>();
  const inputs = config.devices.capture.channels;
  const outputs = config.devices.playback.channels;

  // porta da cui parte oggi ogni canale
  let cur: Array<PortRef | null> = [];
  for (let c = 0; c < inputs; c++) {
    const id = uniqueId(inputId(c), used);
    nodes.push({ id, kind: "input", channel: c });
    cur.push({ node: id, port: 0 });
  }
  const connect = (from: PortRef | null | undefined, to: PortRef, channel: number) => {
    if (from) cables.push(makeCable(from, to, channel));
  };

  const referenced = { filters: new Set<string>(), mixers: new Set<string>(), processors: new Set<string>() };
  const pipeline = config.pipeline ?? [];
  const counts = channelCounts(config);

  pipeline.forEach((step, stepIndex) => {
    const bypassed = step.bypassed ? true : undefined;
    if (step.type === "Mixer") {
      const mixer = config.mixers?.[step.name];
      if (!mixer) return;
      referenced.mixers.add(step.name);
      const id = uniqueId(`mixer:${step.name}`, used);
      nodes.push({ id, kind: "mixer", mixer: step.name, bypassed, order: stepIndex * 1000 });
      for (let i = 0; i < mixer.channels.in; i++) connect(cur[i], { node: id, port: i }, i);
      cur = Array.from({ length: mixer.channels.out }, (_, j) => ({ node: id, port: j }));
    } else if (step.type === "Filter") {
      const channels = [...new Set(stepChannels(step, counts[stepIndex]).filter((c) => c >= 0 && c < cur.length))].sort((a, b) => a - b);
      step.names.forEach((name, k) => {
        if (!config.filters?.[name]) return;
        referenced.filters.add(name);
        const id = uniqueId(`f:${name}`, used);
        nodes.push({ id, kind: "block", filter: name, ports: Math.max(1, channels.length), bypassed, order: stepIndex * 1000 + k, entity: entityId(stepIndex) });
        channels.forEach((c, p) => {
          connect(cur[c], { node: id, port: p }, c);
          cur[c] = { node: id, port: p };
        });
      });
    } else {
      if (!config.processors?.[step.name]) return;
      referenced.processors.add(step.name);
      const id = uniqueId(`p:${step.name}`, used);
      nodes.push({ id, kind: "block", processor: step.name, ports: Math.max(1, cur.length), bypassed, order: stepIndex * 1000 });
      for (let c = 0; c < cur.length; c++) {
        connect(cur[c], { node: id, port: c }, c);
        cur[c] = { node: id, port: c };
      }
    }
  });

  for (let c = 0; c < outputs; c++) {
    const id = uniqueId(outputId(c), used);
    nodes.push({ id, kind: "output", channel: c });
    connect(cur[c], { node: id, port: 0 }, c);
  }

  // definizioni non usate dalla pipeline: nodi liberi
  for (const name of Object.keys(config.filters ?? {})) {
    if (!referenced.filters.has(name)) nodes.push({ id: uniqueId(`f:${name}`, used), kind: "block", filter: name });
  }
  for (const name of Object.keys(config.processors ?? {})) {
    if (!referenced.processors.has(name)) nodes.push({ id: uniqueId(`p:${name}`, used), kind: "block", processor: name });
  }
  for (const name of Object.keys(config.mixers ?? {})) {
    if (!referenced.mixers.has(name)) nodes.push({ id: uniqueId(`mixer:${name}`, used), kind: "mixer", mixer: name });
  }
  return { nodes, cables };
}

// ---------------------------------------------------------------------------
// Grafo -> pipeline
// ---------------------------------------------------------------------------

export interface GraphError {
  message: string;
  cableId?: string;
  nodeId?: string;
  /** Porta del blocco a cui si riferisce l'errore. */
  port?: number;
}

export interface CompileResult {
  ok: boolean;
  pipeline: PipelineStep[];
  filters: Record<string, Filter>;
  mixers: Record<string, Mixer>;
  processors: Record<string, Processor>;
  errors: GraphError[];
}

const chName = (c: number) => t("canale {n}", { n: c + 1 });

const portKey = (p: PortRef) => `${p.node}#${p.port}`;

export function compileGraph(graph: Graph, config: CamillaConfig): CompileResult {
  const errors: GraphError[] = [];
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const describe = (n: GraphNode): string => {
    if (n.kind === "input") return t("Ingresso {n}", { n: (n.channel ?? 0) + 1 });
    if (n.kind === "output") return t("Uscita {n}", { n: (n.channel ?? 0) + 1 });
    if (n.kind === "mixer") return t("il mixer \"{name}\"", { name: n.mixer ?? "" });
    return t("il blocco \"{name}\"", { name: n.filter ?? n.processor ?? "" });
  };

  // 1. cavi ben formati
  const cables: Cable[] = [];
  for (const cable of graph.cables) {
    const a = nodes.get(cable.from.node);
    const b = nodes.get(cable.to.node);
    if (!a || !b) {
      errors.push({ message: t("Il cavo collega un nodo che non esiste"), cableId: cable.id });
      continue;
    }
    const pa = portCounts(a, config);
    const pb = portCounts(b, config);
    if (!Number.isInteger(cable.from.port) || !Number.isInteger(cable.to.port) || cable.from.port < 0 || cable.from.port >= pa.outputs || cable.to.port < 0 || cable.to.port >= pb.inputs) {
      errors.push({ message: t("Il cavo usa una porta che non esiste"), cableId: cable.id });
      continue;
    }
    if (a.kind === "input" && cable.channel !== a.channel) {
      errors.push({ message: t("{d} porta solo il suo canale", { d: describe(a) }), cableId: cable.id });
      continue;
    }
    if (a.kind === "mixer" && cable.channel !== cable.from.port) {
      errors.push({ message: t("Dall'uscita {n} del mixer esce solo il {ch}", { n: cable.from.port + 1, ch: chName(cable.from.port) }), cableId: cable.id });
      continue;
    }
    if (b.kind === "output" && cable.channel !== b.channel) {
      errors.push({ message: t("{d} accetta solo il {ch}", { d: describe(b), ch: chName(b.channel ?? 0) }), cableId: cable.id });
      continue;
    }
    if (b.kind === "mixer" && cable.channel !== cable.to.port) {
      errors.push({ message: t("All'ingresso {n} del mixer entra solo il {ch}", { n: cable.to.port + 1, ch: chName(cable.to.port) }), cableId: cable.id });
      continue;
    }
    cables.push(cable);
  }

  // 2. divisioni e fusioni senza mixer
  const seenOut = new Set<string>();
  const seenIn = new Set<string>();
  const seenPair = new Set<string>();
  const dedup: Cable[] = [];
  for (const cable of cables) {
    if (seenPair.has(cable.id)) continue;
    seenPair.add(cable.id);
    const ko = portKey(cable.from);
    const ki = portKey(cable.to);
    if (seenOut.has(ko)) {
      errors.push({ message: t("Il {ch} non si può dividere senza un mixer", { ch: chName(cable.channel) }), cableId: cable.id });
      continue;
    }
    if (seenIn.has(ki)) {
      errors.push({ message: t("Una porta accetta un solo cavo: per unire più canali serve un mixer"), cableId: cable.id });
      continue;
    }
    seenOut.add(ko);
    seenIn.add(ki);
    dedup.push(cable);
  }

  const incoming = new Map<string, Cable[]>();
  const outgoing = new Map<string, Cable[]>();
  for (const c of dedup) {
    incoming.set(c.to.node, [...(incoming.get(c.to.node) ?? []), c]);
    outgoing.set(c.from.node, [...(outgoing.get(c.from.node) ?? []), c]);
  }
  const active = graph.nodes.filter((n) => incoming.has(n.id) || outgoing.has(n.id));
  const activeIds = new Set(active.map((n) => n.id));

  // 3. controlli per nodo
  for (const n of graph.nodes) {
    const ins = incoming.get(n.id) ?? [];
    const outs = outgoing.get(n.id) ?? [];
    if (n.kind === "input" && outs.length === 0) {
      errors.push({ message: t("{d} non è collegato", { d: describe(n) }), nodeId: n.id });
    } else if (n.kind === "output" && ins.length === 0) {
      errors.push({ message: t("{d} non è collegata", { d: describe(n) }), nodeId: n.id });
    } else if (n.kind === "block") {
      if (n.filter !== undefined && !config.filters?.[n.filter]) {
        errors.push({ message: t("Il filtro \"{name}\" non è definito", { name: n.filter }), nodeId: n.id });
      }
      if (n.processor !== undefined && !config.processors?.[n.processor]) {
        errors.push({ message: t("Il processor \"{name}\" non è definito", { name: n.processor }), nodeId: n.id });
      }
      if (ins.length + outs.length === 0) continue;
      const seenCh = new Map<number, number>();
      for (let i = 0; i < blockPorts(n); i++) {
        const cin = ins.find((c) => c.to.port === i);
        const cout = outs.find((c) => c.from.port === i);
        if (cin && !cout) {
          errors.push({ message: t("{d}, porta {p}: il {ch} entra ma non esce, collega l'uscita", { d: describe(n), p: i + 1, ch: chName(cin.channel) }), cableId: cin.id, nodeId: n.id, port: i });
        } else if (cout && !cin) {
          errors.push({ message: t("{d}, porta {p}: il {ch} esce ma non vi entra, collega l'ingresso", { d: describe(n), p: i + 1, ch: chName(cout.channel) }), cableId: cout.id, nodeId: n.id, port: i });
        } else if (cin && cout) {
          if (cin.channel !== cout.channel) {
            errors.push({ message: t("{d}, porta {p}: entra il {ch} ma esce il {ch2}", { d: describe(n), p: i + 1, ch: chName(cin.channel), ch2: chName(cout.channel) }), cableId: cout.id, nodeId: n.id, port: i });
          }
          if (seenCh.has(cin.channel)) {
            errors.push({
              message: t("{d}: il {ch} è su due porte ({a} e {b})", { d: describe(n), ch: chName(cin.channel), a: seenCh.get(cin.channel)! + 1, b: i + 1 }),
              cableId: cin.id,
              nodeId: n.id,
              port: i,
            });
          }
          seenCh.set(cin.channel, i);
        }
      }
    } else if (n.kind === "mixer") {
      const mixer = config.mixers?.[n.mixer ?? ""];
      if (!mixer) {
        errors.push({ message: t("Il mixer \"{name}\" non è definito", { name: n.mixer ?? "" }), nodeId: n.id });
        continue;
      }
      if (ins.length + outs.length === 0) continue;
      for (let i = 0; i < mixer.channels.in; i++) {
        if (!ins.some((c) => c.to.port === i)) {
          errors.push({ message: t("{d}: l'ingresso {n} non è collegato", { d: describe(n), n: i + 1 }), nodeId: n.id });
        }
      }
      for (let j = 0; j < mixer.channels.out; j++) {
        if (!outs.some((c) => c.from.port === j)) {
          errors.push({ message: t("{d}: l'uscita {n} non è collegata", { d: describe(n), n: j + 1 }), nodeId: n.id });
        }
      }
    }
  }

  // 4. ordine topologico (Kahn, a parità di vincoli vale l'ordine originale)
  const rank = (n: GraphNode) => n.order ?? Number.MAX_SAFE_INTEGER;
  const remaining = new Map<string, number>();
  for (const n of active) remaining.set(n.id, (incoming.get(n.id) ?? []).length);
  const order: GraphNode[] = [];
  const ready = active.filter((n) => remaining.get(n.id) === 0);
  while (ready.length > 0) {
    ready.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
    const n = ready.shift()!;
    order.push(n);
    for (const c of outgoing.get(n.id) ?? []) {
      if (!activeIds.has(c.to.node)) continue;
      const left = (remaining.get(c.to.node) ?? 0) - 1;
      remaining.set(c.to.node, left);
      if (left === 0) ready.push(nodes.get(c.to.node)!);
    }
  }
  let cyclic = false;
  if (order.length < active.length) {
    cyclic = true;
    const left = new Set(active.filter((n) => !order.some((o) => o.id === n.id)).map((n) => n.id));
    const cycle = findCycle(dedup.filter((c) => left.has(c.from.node) && left.has(c.to.node)), left);
    if (cycle) {
      const channels = new Set(cycle.map((c) => c.channel));
      const closing = cycle[cycle.length - 1];
      errors.push({
        message:
          channels.size > 1
            ? t("Ordine incompatibile: i canali attraversano gli stessi blocchi in ordine diverso")
            : t("Ciclo nel grafo ({ch})", { ch: chName(closing.channel) }),
        cableId: closing.id,
      });
    } else {
      errors.push({ message: t("Ciclo nel grafo") });
    }
  }

  // 5. tutti i canali devono attraversare gli stessi mixer; i processor lavorano su tutti i canali
  if (errors.length === 0) {
    const outLevel = new Map<string, number>();
    const mixerAtLevel = new Map<number, GraphNode>();
    const mixerCount = active.filter((n) => n.kind === "mixer").length;
    for (const n of order) {
      let level = 0;
      let first = true;
      for (const c of incoming.get(n.id) ?? []) {
        const l = outLevel.get(c.from.node) ?? 0;
        if (first) level = l;
        else if (l !== level) {
          errors.push({ message: t("I canali che si incontrano qui hanno attraversato mixer diversi"), cableId: c.id });
        }
        first = false;
      }
      if (n.kind === "mixer") mixerAtLevel.set(level, n);
      if (n.kind === "output" && level !== mixerCount) {
        errors.push({ message: t("{d}: ogni canale deve attraversare tutti i mixer", { d: describe(n) }), nodeId: n.id });
      }
      if (n.kind === "block" && n.processor !== undefined) {
        const total =
          level === 0
            ? config.devices.capture.channels
            : (config.mixers?.[mixerAtLevel.get(level - 1)?.mixer ?? ""]?.channels.out ?? 0);
        if ((incoming.get(n.id) ?? []).length !== total) {
          errors.push({ message: t("{d} lavora su tutti i canali ({total}): collegali tutti", { d: describe(n), total }), nodeId: n.id });
        }
      }
      outLevel.set(n.id, level + (n.kind === "mixer" ? 1 : 0));
    }
  }

  // 6. step
  const filters: Record<string, Filter> = {};
  const processors: Record<string, Processor> = {};
  const mixers: Record<string, Mixer> = {};
  for (const n of graph.nodes) {
    if (n.kind === "block" && n.filter !== undefined && config.filters?.[n.filter]) filters[n.filter] = config.filters[n.filter];
    if (n.kind === "block" && n.processor !== undefined && config.processors?.[n.processor]) {
      processors[n.processor] = config.processors[n.processor];
    }
    if (n.kind === "mixer" && n.mixer !== undefined && config.mixers?.[n.mixer]) mixers[n.mixer] = config.mixers[n.mixer];
  }

  // Campi dello step originale (descrizione e altri sconosciuti) da conservare, per nome del nodo.
  const originalSteps = config.pipeline ?? [];
  const extras = (type: PipelineStep["type"], name: string): Record<string, unknown> => {
    const step = originalSteps.find((s) =>
      s.type !== type ? false : s.type === "Filter" ? s.names.includes(name) : (s as { name: string }).name === name,
    );
    if (!step) return {};
    const { type: _t, channels: _c, names: _n, name: _m, bypassed: _b, ...rest } = step as unknown as Record<string, unknown>;
    return rest;
  };

  const pipeline: PipelineStep[] = [];
  /** Entità dell'ultimo step Filter aggiunto: per riunire i blocchi consecutivi della stessa entità. */
  let lastEntity: string | undefined;
  if (errors.length === 0 && !cyclic) {
    for (const n of order) {
      const bypassed = n.bypassed === true;
      const prev = pipeline[pipeline.length - 1];
      if (n.kind === "mixer") {
        pipeline.push({ description: null, ...extras("Mixer", n.mixer!), type: "Mixer", name: n.mixer!, bypassed } as PipelineStep);
        lastEntity = undefined;
      } else if (n.kind === "block" && n.filter !== undefined) {
        const channels = [...new Set((incoming.get(n.id) ?? []).map((c) => c.channel))].sort((a, b) => a - b);
        // stessa entità, subito dopo, stessi canali e bypass: si allunga lo step (stessa elaborazione)
        if (
          n.entity !== undefined &&
          n.entity === lastEntity &&
          prev?.type === "Filter" &&
          (prev.bypassed === true) === bypassed &&
          (prev.channels ?? []).join(",") === channels.join(",")
        ) {
          prev.names = [...prev.names, n.filter];
          continue;
        }
        pipeline.push({ description: null, ...extras("Filter", n.filter), type: "Filter", channels, names: [n.filter], bypassed } as PipelineStep);
        lastEntity = n.entity;
        continue;
      } else if (n.kind === "block" && n.processor !== undefined) {
        pipeline.push({ description: null, ...extras("Processor", n.processor), type: "Processor", name: n.processor, bypassed } as PipelineStep);
        lastEntity = undefined;
      }
    }
  }

  return { ok: errors.length === 0, pipeline: errors.length === 0 ? pipeline : [], filters, mixers, processors, errors };
}

/** Un ciclo tra i cavi dati (l'ultimo cavo chiude il ciclo). */
function findCycle(cables: Cable[], nodes: Set<string>): Cable[] | null {
  const out = new Map<string, Cable[]>();
  for (const c of cables) out.set(c.from.node, [...(out.get(c.from.node) ?? []), c]);
  const state = new Map<string, 1 | 2>();
  const stack: Cable[] = [];
  const visit = (id: string): Cable[] | null => {
    state.set(id, 1);
    for (const c of out.get(id) ?? []) {
      const s = state.get(c.to.node);
      if (s === 1) {
        const start = stack.findIndex((k) => k.from.node === c.to.node);
        return [...stack.slice(start < 0 ? 0 : start), c];
      }
      if (s === undefined) {
        stack.push(c);
        const found = visit(c.to.node);
        if (found) return found;
        stack.pop();
      }
    }
    state.set(id, 2);
    return null;
  };
  for (const id of nodes) {
    if (!state.has(id)) {
      const found = visit(id);
      if (found) return found;
    }
  }
  return null;
}

const typesOf = (record: Record<string, { type: string }> | null | undefined) =>
  Object.fromEntries(Object.entries(record ?? {}).map(([k, v]) => [k, v.type]));

function structureOf(parts: {
  pipeline?: PipelineStep[] | null;
  filters?: Record<string, Filter> | null;
  mixers?: Record<string, Mixer> | null;
  processors?: Record<string, Processor> | null;
}): string {
  return canonical({
    pipeline: parts.pipeline ?? [],
    filters: typesOf(parts.filters),
    mixers: Object.fromEntries(Object.entries(parts.mixers ?? {}).map(([k, v]) => [k, v.channels])),
    processors: typesOf(parts.processors),
  });
}

/** Firma della struttura (pipeline, nomi e tipi, canali dei mixer): ignora parametri e mappature. */
export const configStructureSig = (config: CamillaConfig): string => structureOf(config);
export const compiledStructureSig = (compiled: CompileResult): string => structureOf(compiled);

/** Config con pipeline, filtri, mixer e processor presi dal risultato della compilazione. */
export function applyCompiled(config: CamillaConfig, compiled: CompileResult): CamillaConfig {
  return {
    ...config,
    filters: compiled.filters,
    mixers: Object.keys(compiled.mixers).length > 0 || config.mixers ? compiled.mixers : config.mixers,
    processors: Object.keys(compiled.processors).length > 0 || config.processors ? compiled.processors : config.processors,
    pipeline: compiled.pipeline,
  };
}
