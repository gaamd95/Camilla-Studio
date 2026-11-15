// Camilla Studio - modello e layout della vista "Pipeline" a nodi.
// Funzioni pure: dalla config ricavano nodi, cavi e posizioni; le funzioni
// `plan*` restituiscono la nuova config (o il motivo del rifiuto).
//
// Scelta per il Main: i blocchi che agiscono su tutte le uscite stanno in una
// corsia in alto, subito dopo i mixer; da ognuno parte un cavo tratteggiato
// verso un punto di giunzione (pallino) nella corsia di ogni uscita, nella
// posizione che il blocco ha nell'ordine della pipeline rispetto ai blocchi
// dell'uscita.

import { addOwnGain } from "../channels/edit.ts";
import { buildStrips, formatDelay, formatSignedDb, gainDb } from "../channels/model.ts";
import type { BlockKind, BlockModel, StripLabels } from "../channels/model.ts";
import { channelCounts, computeChannelChain, outputChannelCount, stepChannels } from "../eq/chain.ts";
import {
  addStudioNode,
  appendToStudioStep,
  parkedStudioFilters,
  parseStudioName,
  removeFilter,
  setNodeBypass,
} from "../eq/edit.ts";
import { formatFreq, newPeaking, nodeFromFilter, subtypeLabel } from "../eq/nodes.ts";
import { MAIN_CHANNEL, computeViewChain, nodeColor } from "../eq/plot.ts";
import { moveStep, setStepBypass, toggleMixerSource } from "../pipeline/edit.ts";
import type { CamillaConfig, DelayParameters, FilterStep, GainParameters } from "../types/camilla.ts";

// ---------------------------------------------------------------------------
// Geometria
// ---------------------------------------------------------------------------

export const NODE_W = 124;
export const NODE_H = 56;
export const NODE_GAP = 52;
export const LANE_H = 92;
export const INPUT_W = 96;
export const OUTPUT_W = 96;
export const MIXER_W = 240;
export const COL_GAP = 90;
export const JUNCTION_W = 12;
export const ADD_GAP = 44;
const MAIN_COLOR = "#f5a524";
const NEUTRAL = "#6b7686";

export interface Point {
  x: number;
  y: number;
}

export interface Port extends Point {
  channel: number;
}

export type GNodeKind = "input" | "mixer" | "block" | "main" | "output" | "junction" | "parked";

export interface GNode {
  id: string;
  kind: GNodeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  detail: string | null;
  title: string;
  /** Uscita della corsia (MAIN_CHANNEL per il Main), null per ingressi e mixer. */
  lane: number | null;
  color: string;
  bypassed: boolean;
  shared: boolean;
  sharedWith: number[];
  /** Colore del badge di condivisione (uguale per tutte le copie dello stesso filtro). */
  sharedColor: string | null;
  blockKind: BlockKind | null;
  block: BlockModel | null;
  /** Filtri della config rappresentati dal nodo. */
  filterNames: string[];
  /** Posizione tra i blocchi della corsia (solo kind "block"). */
  index: number;
  mixerName?: string;
  mixerStep?: number;
  inPorts?: Port[];
  outPorts?: Port[];
  channel?: number;
}

export type CableKind = "mixer" | "link" | "serial" | "main";

export interface GCable {
  id: string;
  kind: CableKind;
  from: Point;
  to: Point;
  color: string;
  label: string | null;
  muted: boolean;
  inverted: boolean;
  gainDb: number | null;
  lane: number | null;
  mixerName?: string;
  dest?: number;
  channel?: number;
}

export interface AddButton extends Point {
  channel: number;
}

export interface GraphModel {
  nodes: GNode[];
  cables: GCable[];
  addButtons: AddButton[];
  width: number;
  height: number;
  outputs: number;
  laneTop: number;
}

/** Cavo cubico da una porta di uscita (a destra) a una d'ingresso (a sinistra). */
export function cablePath(from: Point, to: Point): string {
  const dx = Math.max(36, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
}

export const cableMid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// ---------------------------------------------------------------------------
// Modello
// ---------------------------------------------------------------------------

const GRID = [1000];

function stripsOf(config: CamillaConfig, labels: StripLabels) {
  const outputs = outputChannelCount(config);
  const main = computeViewChain(config, MAIN_CHANNEL, GRID);
  const chains = Array.from({ length: outputs }, (_, c) => computeChannelChain(config, c, GRID));
  return buildStrips(config, main, chains, labels);
}

function mixerLabel(source: { gain?: number | null; scale?: "dB" | "linear" | null; inverted?: boolean | null }): string {
  const db = gainDb(source);
  const text = Number.isFinite(db) ? formatSignedDb(db) : "−∞ dB";
  return source.inverted ? `Ø ${text}` : text;
}

function parkedLabel(config: CamillaConfig, name: string): { label: string; kind: BlockKind } {
  const filter = config.filters?.[name];
  if (filter?.type === "Gain") return { label: formatSignedDb(gainDb(filter.parameters as GainParameters)), kind: "gain" };
  if (filter?.type === "Delay") return { label: formatDelay(filter.parameters as DelayParameters), kind: "delay" };
  const node = nodeFromFilter(name, filter);
  if (node) return { label: `${subtypeLabel(node.subtype)} ${formatFreq(node.freq)}`, kind: "eq" };
  return { label: name, kind: "other" };
}

const plainCable = (id: string, kind: CableKind, from: Point, to: Point, color: string, lane: number | null): GCable => ({
  id,
  kind,
  from,
  to,
  color,
  label: null,
  muted: false,
  inverted: false,
  gainDb: null,
  lane,
});

export function buildGraph(config: CamillaConfig, labels: StripLabels): GraphModel {
  const strips = stripsOf(config, labels);
  const mainStrip = strips[0];
  const lanes = strips.slice(1);
  const outputs = lanes.length;
  const nodes: GNode[] = [];
  const cables: GCable[] = [];
  const addButtons: AddButton[] = [];

  const hasMain = mainStrip.blocks.length > 0;
  const laneTop = hasMain ? LANE_H + 16 : 0;
  const laneCenter = (c: number) => laneTop + c * LANE_H + LANE_H / 2;
  const laneColor = (c: number) => nodeColor(c);

  // badge di condivisione: stesso colore per lo stesso filtro
  const sharedNames = [
    ...new Set(lanes.flatMap((l) => l.blocks.filter((b) => b.shared).map((b) => b.items[0].name))),
  ].sort();
  const sharedColor = (name: string) => nodeColor(sharedNames.indexOf(name) + 3);

  const base = {
    detail: null,
    title: "",
    lane: null,
    color: NEUTRAL,
    bypassed: false,
    shared: false,
    sharedWith: [] as number[],
    sharedColor: null,
    blockKind: null,
    block: null,
    filterNames: [] as string[],
    index: -1,
  };

  // --- mixer ---
  const mixerSteps = (config.pipeline ?? []).flatMap((step, stepIndex) =>
    step.type === "Mixer" && config.mixers?.[step.name] ? [{ name: step.name, stepIndex }] : [],
  );
  const inputCount = mixerSteps.length ? config.mixers![mixerSteps[0].name].channels.in : config.devices.capture.channels;

  const mixerX = (k: number) => INPUT_W + COL_GAP + k * (MIXER_W + COL_GAP);
  const laneX0 = (mixerSteps.length ? mixerX(mixerSteps.length - 1) + MIXER_W : INPUT_W) + COL_GAP;

  const mixerNodes: GNode[] = mixerSteps.map(({ name, stepIndex }, k) => {
    const mixer = config.mixers![name];
    const count = Math.max(mixer.channels.in, mixer.channels.out, 1);
    const h = count * LANE_H - 8;
    const x = mixerX(k);
    const top = laneTop + 4;
    const inPorts: Port[] = Array.from({ length: mixer.channels.in }, (_, i) => ({
      channel: i,
      x,
      y: top + ((i + 0.5) * h) / mixer.channels.in,
    }));
    const outPorts: Port[] = Array.from({ length: mixer.channels.out }, (_, j) => ({
      channel: j,
      x: x + MIXER_W,
      y: laneCenter(j),
    }));
    return {
      ...base,
      id: `mixer:${stepIndex}`,
      kind: "mixer" as const,
      x,
      y: top,
      w: MIXER_W,
      h,
      label: name,
      title: mixer.description ?? name,
      mixerName: name,
      mixerStep: stepIndex,
      inPorts,
      outPorts,
    };
  });
  nodes.push(...mixerNodes);

  // --- ingressi ---
  const inputPorts: Port[] = mixerNodes.length
    ? mixerNodes[0].inPorts!
    : Array.from({ length: inputCount }, (_, i) => ({ channel: i, x: 0, y: laneCenter(i) }));
  const inputNodes: GNode[] = inputPorts.map((p) => ({
    ...base,
    id: `input:${p.channel}`,
    kind: "input" as const,
    x: 0,
    y: p.y - 20,
    w: INPUT_W,
    h: 40,
    label: labels.capture[p.channel] ?? `In ${p.channel + 1}`,
    channel: p.channel,
  }));
  nodes.push(...inputNodes);
  const inOut = (ch: number): Point => ({ x: INPUT_W, y: (inputNodes[ch]?.y ?? 0) + 20 });

  // --- cavi del mixer ---
  mixerNodes.forEach((m, k) => {
    const mixer = config.mixers![m.mixerName!];
    const last = k === mixerNodes.length - 1;
    for (const p of m.inPorts!) {
      const src = k === 0 ? inOut(p.channel) : mixerNodes[k - 1].outPorts![p.channel];
      if (src) cables.push(plainCable(`link:${k}:${p.channel}`, "link", src, p, NEUTRAL, null));
    }
    for (const mapping of mixer.mapping) {
      const dest = m.outPorts![mapping.dest];
      if (!dest) continue;
      for (const source of mapping.sources) {
        const from = m.inPorts![source.channel];
        if (!from) continue;
        const db = gainDb(source);
        cables.push({
          id: `mix:${m.mixerStep}:${mapping.dest}:${source.channel}`,
          kind: "mixer",
          from,
          to: dest,
          color: last ? laneColor(mapping.dest) : NEUTRAL,
          label: mixerLabel(source),
          muted: source.mute === true || mapping.mute === true,
          inverted: source.inverted === true,
          gainDb: Number.isFinite(db) ? db : null,
          lane: mapping.dest,
          mixerName: m.mixerName,
          dest: mapping.dest,
          channel: source.channel,
        });
      }
    }
  });

  // --- corsia Main ---
  const mainNodes: GNode[] = mainStrip.blocks.map((block, i) => ({
    ...base,
    id: `main:${block.id}`,
    kind: "main" as const,
    x: laneX0 + i * (NODE_W + NODE_GAP),
    y: LANE_H / 2 - NODE_H / 2,
    w: NODE_W,
    h: NODE_H,
    label: block.label,
    detail: block.detail ?? "Tutte le uscite",
    title: block.title,
    lane: MAIN_CHANNEL,
    color: MAIN_COLOR,
    bypassed: block.bypassed,
    blockKind: block.kind,
    block,
    filterNames: block.items.map((it) => it.name),
    index: i,
  }));
  nodes.push(...mainNodes);
  mainNodes.forEach((n, i) => {
    if (i === 0) return;
    const prev = mainNodes[i - 1];
    cables.push(
      plainCable(`main-ser:${i}`, "serial", { x: prev.x + prev.w, y: prev.y + NODE_H / 2 }, { x: n.x, y: n.y + NODE_H / 2 }, MAIN_COLOR, MAIN_CHANNEL),
    );
  });

  // --- corsie delle uscite ---
  let maxX = laneX0;
  for (const strip of lanes) {
    const c = strip.channel;
    const color = laneColor(c);
    const cy = laneCenter(c);
    const entries: GNode[] = [];
    let x = laneX0;
    const push = (node: GNode) => {
      node.x = x;
      entries.push(node);
      nodes.push(node);
      x += node.w + NODE_GAP;
    };
    const addJunctions = (i: number) => {
      mainStrip.blocks.forEach((mb, mi) => {
        const before = strip.blocks.filter((b) => b.items[0].stepIndex < mb.items[0].stepIndex).length;
        if (before !== i) return;
        push({
          ...base,
          id: `junction:${c}:${mi}`,
          kind: "junction",
          x: 0,
          y: cy - JUNCTION_W / 2,
          w: JUNCTION_W,
          h: JUNCTION_W,
          label: "Main",
          title: `Qui agisce il Main: ${mb.title}`,
          lane: c,
          color: MAIN_COLOR,
          channel: mi,
        });
      });
    };
    strip.blocks.forEach((block, i) => {
      addJunctions(i);
      push({
        ...base,
        id: `${c}:${block.id}`,
        kind: "block",
        x: 0,
        y: cy - NODE_H / 2,
        w: NODE_W,
        h: NODE_H,
        label: block.label,
        detail: block.detail,
        title: block.title,
        lane: c,
        color,
        bypassed: block.bypassed,
        shared: block.shared,
        sharedWith: block.sharedWith,
        sharedColor: block.shared ? sharedColor(block.items[0].name) : null,
        blockKind: block.kind,
        block,
        filterNames: block.items.map((it) => it.name),
        index: i,
      });
    });
    addJunctions(strip.blocks.length);
    for (const name of parkedStudioFilters(config, c)) {
      const parked = parkedLabel(config, name);
      push({
        ...base,
        id: `parked:${c}:${name}`,
        kind: "parked",
        x: 0,
        y: cy - NODE_H / 2,
        w: NODE_W,
        h: NODE_H,
        label: parked.label,
        detail: "in bypass",
        title: name,
        lane: c,
        color,
        bypassed: true,
        blockKind: parked.kind,
        filterNames: [name],
      });
    }
    const endX = x - NODE_GAP + ADD_GAP + NODE_GAP;
    const out: GNode = {
      ...base,
      id: `output:${c}`,
      kind: "output",
      x: endX,
      y: cy - 20,
      w: OUTPUT_W,
      h: 40,
      label: strip.title,
      lane: c,
      color,
      channel: c,
    };
    nodes.push(out);
    maxX = Math.max(maxX, endX + OUTPUT_W);

    // cavi seriali: dalla fine del mixer (o dall'ingresso) ai nodi, fino all'uscita
    const lastMixer = mixerNodes[mixerNodes.length - 1];
    const start: Point = lastMixer
      ? (lastMixer.outPorts![c] ?? { x: laneX0 - COL_GAP, y: cy })
      : { x: INPUT_W, y: cy };
    const seq = [...entries, out];
    let prev: Point = start;
    seq.forEach((n, i) => {
      cables.push(plainCable(`ser:${c}:${i}`, "serial", prev, { x: n.x, y: cy }, color, c));
      prev = { x: n.x + n.w, y: cy };
    });
    const tail = entries[entries.length - 1];
    addButtons.push({ channel: c, x: ((tail ? tail.x + tail.w : start.x) + endX) / 2, y: cy });

    // cavi del Main verso le giunzioni
    for (const n of entries) {
      if (n.kind !== "junction") continue;
      const mn = mainNodes[n.channel!];
      cables.push(
        plainCable(`main:${n.channel}:${c}`, "main", { x: mn.x + mn.w, y: mn.y + NODE_H / 2 }, { x: n.x, y: cy }, MAIN_COLOR, c),
      );
    }
  }

  const mainRight = mainNodes.length ? mainNodes[mainNodes.length - 1].x + NODE_W : 0;
  const height = Math.max(laneTop + outputs * LANE_H, mixerNodes.reduce((m, n) => Math.max(m, n.y + n.h), 0));
  return { nodes, cables, addButtons, width: Math.max(maxX, mainRight), height, outputs, laneTop };
}

// ---------------------------------------------------------------------------
// Spostamento dei blocchi in una corsia
// ---------------------------------------------------------------------------

export type MoveResult = { ok: true; config: CamillaConfig } | { ok: false; reason: string };

const outName = (labels: StripLabels, c: number) => labels.playback[c] ?? `Out ${c + 1}`;

function laneBlocks(config: CamillaConfig, channel: number, labels: StripLabels): BlockModel[] {
  return stripsOf(config, labels).find((s) => s.channel === channel)?.blocks ?? [];
}

function stepOutputs(config: CamillaConfig, stepIndex: number): number[] {
  const step = config.pipeline?.[stepIndex];
  if (!step || step.type !== "Filter") return [];
  return stepChannels(step, channelCounts(config)[stepIndex]);
}

/** Lo step contiene solo questo blocco e agisce solo su questa uscita. */
function exclusiveStep(config: CamillaConfig, block: BlockModel, channel: number): number | null {
  const s = block.items[0].stepIndex;
  if (block.items.some((i) => i.stepIndex !== s)) return null;
  const step = config.pipeline![s] as FilterStep;
  const outs = stepOutputs(config, s);
  const names = block.items.map((i) => i.name);
  if (outs.length !== 1 || outs[0] !== channel) return null;
  return step.names.length === names.length && names.every((n) => step.names.includes(n)) ? s : null;
}

function sharedReason(config: CamillaConfig, block: BlockModel, channel: number, labels: StripLabels): string | null {
  for (const item of block.items) {
    const others = stepOutputs(config, item.stepIndex).filter((o) => o !== channel);
    if (others.length > 0) {
      return `Questo blocco è condiviso con ${others.map((o) => outName(labels, o)).join(", ")}: spostalo dalla vista Avanzata`;
    }
  }
  return null;
}

const GENERIC_REASON = "Questo spostamento non è possibile da qui: usa la vista Avanzata";

/** Scambia due blocchi adiacenti (`i` e `i+1`) di una corsia. */
function swapAdjacent(
  config: CamillaConfig,
  channel: number,
  i: number,
  movedIsLower: boolean,
  labels: StripLabels,
): MoveResult {
  const blocks = laneBlocks(config, channel, labels);
  const a = blocks[i];
  const b = blocks[i + 1];
  if (!a || !b) return { ok: false, reason: GENERIC_REASON };
  const dragged = movedIsLower ? a : b;
  const other = movedIsLower ? b : a;
  const reason = () =>
    sharedReason(config, dragged, channel, labels) ?? sharedReason(config, other, channel, labels) ?? GENERIC_REASON;
  const sa = new Set(a.items.map((it) => it.stepIndex));
  const sb = new Set(b.items.map((it) => it.stepIndex));
  const pipeline = config.pipeline ?? [];

  if (sa.size === 1 && sb.size === 1 && [...sa][0] === [...sb][0]) {
    const s = [...sa][0];
    const step = pipeline[s] as FilterStep;
    const outs = stepOutputs(config, s);
    if (outs.length !== 1 || outs[0] !== channel) return { ok: false, reason: reason() };
    const an = a.items.map((it) => it.name);
    const bn = b.items.map((it) => it.name);
    const ia = step.names.indexOf(an[0]);
    const contiguous =
      ia >= 0 && step.names.slice(ia, ia + an.length + bn.length).join("\0") === [...an, ...bn].join("\0");
    if (!contiguous) return { ok: false, reason: GENERIC_REASON };
    const names = [...step.names.slice(0, ia), ...bn, ...an, ...step.names.slice(ia + an.length + bn.length)];
    return { ok: true, config: { ...config, pipeline: pipeline.map((st, k) => (k === s ? { ...step, names } : st)) } };
  }

  if (sa.size !== 1 || sb.size !== 1) return { ok: false, reason: reason() };
  const from = [...sa][0];
  const to = [...sb][0];
  if (pipeline.slice(from, to + 1).some((st) => st.type === "Mixer")) return { ok: false, reason: GENERIC_REASON };
  const exA = exclusiveStep(config, a, channel);
  if (exA !== null) return { ok: true, config: moveStep(config, exA, to) };
  const exB = exclusiveStep(config, b, channel);
  if (exB !== null) return { ok: true, config: moveStep(config, exB, from) };
  return { ok: false, reason: reason() };
}

/** Sposta il blocco `from` della corsia nella posizione `to` (indici tra i blocchi della corsia). */
export function planMove(
  config: CamillaConfig,
  channel: number,
  from: number,
  to: number,
  labels: StripLabels,
): MoveResult {
  let cur = config;
  let pos = from;
  while (pos < to) {
    const r = swapAdjacent(cur, channel, pos, true, labels);
    if (!r.ok) return r;
    cur = r.config;
    pos++;
  }
  while (pos > to) {
    const r = swapAdjacent(cur, channel, pos - 1, false, labels);
    if (!r.ok) return r;
    cur = r.config;
    pos--;
  }
  return { ok: true, config: cur };
}

/** Motivo per cui il blocco non si può spostare in nessuna direzione (null se si può). */
export function moveBlockedReason(
  config: CamillaConfig,
  channel: number,
  index: number,
  labels: StripLabels,
): string | null {
  const count = laneBlocks(config, channel, labels).length;
  let first: string | null = null;
  for (const to of [index - 1, index + 1]) {
    if (to < 0 || to >= count) continue;
    const r = planMove(config, channel, index, to, labels);
    if (r.ok) return null;
    first ??= r.reason;
  }
  return first;
}

// ---------------------------------------------------------------------------
// Altre modifiche
// ---------------------------------------------------------------------------

function hasSource(config: CamillaConfig, mixerName: string, dest: number, channel: number): boolean {
  return (
    config.mixers?.[mixerName]?.mapping.find((m) => m.dest === dest)?.sources.some((s) => s.channel === channel) ?? false
  );
}

/** Collega l'ingresso all'uscita del mixer; invariata se il cavo c'è già. */
export function connectMixer(config: CamillaConfig, mixerName: string, dest: number, channel: number): CamillaConfig {
  return hasSource(config, mixerName, dest, channel) ? config : toggleMixerSource(config, mixerName, dest, channel);
}

export function disconnectMixer(config: CamillaConfig, mixerName: string, dest: number, channel: number): CamillaConfig {
  return hasSource(config, mixerName, dest, channel) ? toggleMixerSource(config, mixerName, dest, channel) : config;
}

export type NewBlockKind = "gain" | "delay" | "eq";

function ownName(config: CamillaConfig, prefix: string, channel: number): string {
  const filters = config.filters ?? {};
  const base = `${prefix}_${channel + 1}`;
  if (!(base in filters)) return base;
  for (let i = 2; ; i++) if (!(`${base}_${i}` in filters)) return `${base}_${i}`;
}

/** Aggiunge in coda all'uscita un blocco nuovo, in uno step di Studio. */
export function addBlock(
  config: CamillaConfig,
  channel: number,
  kind: NewBlockKind,
): { config: CamillaConfig; name: string } {
  if (kind === "gain") return addOwnGain(config, channel);
  if (kind === "eq") return addStudioNode(config, [channel], newPeaking(1000, 0, config.devices.samplerate));
  const name = ownName(config, "delay", channel);
  return {
    name,
    config: {
      ...config,
      filters: {
        ...(config.filters ?? {}),
        [name]: { type: "Delay", description: null, parameters: { delay: 0, unit: "ms", subsample: false } },
      },
      pipeline: appendToStudioStep(config, [channel], name),
    },
  };
}

const STUDIO_OWN = /^(gain|delay)_\d+(_\d+)?$/;

/** Filtro creato da Camilla Studio (si può eliminare senza toccare la config dell'utente). */
export function isStudioCreated(name: string): boolean {
  return parseStudioName(name) !== null || STUDIO_OWN.test(name);
}

export function canDeleteBlock(names: readonly string[]): boolean {
  return names.length > 0 && names.every(isStudioCreated);
}

export function deleteBlock(config: CamillaConfig, names: readonly string[]): CamillaConfig | null {
  if (!canDeleteBlock(names)) return null;
  return names.reduce((c, n) => removeFilter(c, n), config);
}

/** Bypass di un blocco: per filtro se possibile, altrimenti per step se il blocco lo occupa da solo. */
export function setBlockBypass(config: CamillaConfig, names: readonly string[], bypassed: boolean): CamillaConfig | null {
  let cur: CamillaConfig | null = config;
  for (const name of names) {
    cur = cur && setNodeBypass(cur, name, bypassed);
    if (!cur) break;
  }
  if (cur) return cur;
  const pipeline = config.pipeline ?? [];
  const steps = new Set<number>();
  pipeline.forEach((st, i) => {
    if (st.type === "Filter" && names.some((n) => st.names.includes(n))) steps.add(i);
  });
  if (steps.size !== 1) return null;
  const s = [...steps][0];
  const step = pipeline[s] as FilterStep;
  if (step.names.length !== names.length || stepOutputs(config, s).length !== 1) return null;
  return setStepBypass(config, s, bypassed);
}
