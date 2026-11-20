// Camilla Studio - geometria del grafico EQ (assi, tacche) e nodi da disegnare.

import type { CamillaConfig } from "../types/camilla.ts";
import { computeChannelChain, filterOutputs, outputChannelCount } from "./chain.ts";
import type { ChainOptions, ChannelChain } from "./chain.ts";
import { bypassState, parkedChannels, parkedStudioFilters, parseStudioName } from "./edit.ts";
import type { BypassState } from "./edit.ts";
import { nodeFromFilter } from "./nodes.ts";
import type { EqNode } from "./nodes.ts";

export const PLOT_F_MIN = 10;
/** Oltre i 40 kHz non c'è nulla di utile da vedere, anche a 192 kHz. */
export const PLOT_F_MAX = 40000;
export const PLOT_POINTS = 600;

/** Estremo destro dell'asse: Nyquist, ma al massimo 40 kHz. */
export function displayFMax(samplerate: number): number {
  return Math.max(PLOT_F_MIN * 2, Math.min(samplerate / 2, PLOT_F_MAX));
}

export interface PlotScale {
  left: number;
  top: number;
  width: number;
  height: number;
  fMin: number;
  fMax: number;
  dbMin: number;
  dbMax: number;
}

export function xOfFreq(s: PlotScale, f: number): number {
  return s.left + (Math.log(f / s.fMin) / Math.log(s.fMax / s.fMin)) * s.width;
}

export function freqOfX(s: PlotScale, x: number): number {
  return s.fMin * Math.pow(s.fMax / s.fMin, (x - s.left) / s.width);
}

export function yOfDb(s: PlotScale, db: number): number {
  return s.top + ((s.dbMax - db) / (s.dbMax - s.dbMin)) * s.height;
}

export function dbOfY(s: PlotScale, y: number): number {
  return s.dbMax - ((y - s.top) / s.height) * (s.dbMax - s.dbMin);
}

/** Posizione verticale di una fase in gradi (-180 in basso, +180 in alto). */
export function yOfPhase(s: PlotScale, deg: number): number {
  return s.top + ((180 - deg) / 360) * s.height;
}

export interface FreqTick {
  f: number;
  /** Decade (10, 100, 1k, 10k): linea più marcata. */
  major: boolean;
  label: string | null;
}

const LABELLED = new Set([1, 2, 5]);

export function freqTickLabel(f: number): string {
  return f >= 1000 ? `${f / 1000}k` : String(f);
}

/** Tacche 1-2-…-9 per ogni decade; etichetta su 1, 2 e 5. */
export function freqTicks(fMin: number, fMax: number): FreqTick[] {
  const ticks: FreqTick[] = [];
  for (let decade = Math.pow(10, Math.floor(Math.log10(fMin))); decade <= fMax; decade *= 10) {
    for (let m = 1; m <= 9; m++) {
      const f = Math.round(decade * m * 1000) / 1000;
      if (f < fMin || f > fMax) continue;
      ticks.push({ f, major: m === 1, label: LABELLED.has(m) ? freqTickLabel(f) : null });
    }
  }
  return ticks;
}

/** Tacche dell'asse dei dB: passo scelto per averne al massimo una dozzina. */
export function dbTicks(dbMin: number, dbMax: number): number[] {
  const span = dbMax - dbMin;
  const step = span <= 24 ? 3 : span <= 48 ? 6 : span <= 72 ? 10 : 20;
  const ticks: number[] = [];
  for (let db = Math.ceil(dbMin / step) * step; db <= dbMax + 1e-9; db += step) ticks.push(db);
  return ticks;
}

export interface DbRange {
  id: string;
  label: string;
  min: number;
  max: number;
}

export const DB_RANGES: readonly DbRange[] = [
  { id: "15", label: "±15 dB", min: -15, max: 15 },
  { id: "30", label: "±30 dB", min: -30, max: 30 },
  { id: "60", label: "−60 … +30 dB", min: -60, max: 30 },
];

// ---------------------------------------------------------------------------
// Nodi
// ---------------------------------------------------------------------------

/** L'arancio dell'accento resta alla curva "totale con i FIR": i nodi usano altri colori. */
export const NODE_COLORS = [
  "#4cc9f0",
  "#a3e635",
  "#b388ff",
  "#ff6b9d",
  "#2bd67b",
  "#ffd166",
  "#64dfdf",
  "#ff8a5b",
] as const;

export function nodeColor(index: number): string {
  return NODE_COLORS[index % NODE_COLORS.length];
}

export interface NodeView {
  node: EqNode;
  /** Posizione nell'elenco: decide numero e colore. */
  index: number;
  color: string;
  /** Fuori dal totale (step in bypass, o filtro di Studio parcheggiato). */
  bypassed: boolean;
  bypass: BypassState;
  /** Agisce anche su altri canali o in altri punti della pipeline. */
  shared: boolean;
  usedByOutputs: number[];
  /** Creato da Studio (nome `eq_<canali>_<n>`). */
  studio: boolean;
  /** Id dell'elemento della catena, null per i filtri parcheggiati. */
  itemId: string | null;
  /**
   * Filtro del Main (agisce su tutte le uscite): nelle viste Out si disegna attenuato,
   * ma resta modificabile (la modifica vale per tutte le uscite, come dal Main).
   */
  locked: boolean;
}

/** Valore di `channel` per la vista Main dell'EQ. */
export const MAIN_CHANNEL = -1;

/** Un filtro "del Main": tocca tutte le uscite (con almeno 2 uscite). */
export function coversAllOutputs(usedByOutputs: readonly number[], outputs: number): boolean {
  return outputs > 1 && new Set(usedByOutputs).size >= outputs;
}

/**
 * Catena da disegnare per una vista: un'uscita, oppure il Main
 * (solo i contributi che agiscono su tutte le uscite, senza mixer).
 */
export function computeViewChain(
  config: CamillaConfig,
  channel: number,
  freqs: ArrayLike<number>,
  options: ChainOptions = {},
): ChannelChain {
  if (channel !== MAIN_CHANNEL) return computeChannelChain(config, channel, freqs, options);
  const outputs = outputChannelCount(config);
  const base = computeChannelChain(config, 0, freqs, options);
  return {
    ...base,
    channel: MAIN_CHANNEL,
    sourceChannel: null,
    items: base.items.filter((item) => item.kind !== "mixer" && coversAllOutputs(item.usedByOutputs, outputs)),
  };
}

/** I filtri trascinabili del canale: quelli nella catena più quelli di Studio in bypass. */
export function buildNodeViews(config: CamillaConfig, chain: ChannelChain): NodeView[] {
  const outputs = outputChannelCount(config);
  const main = chain.channel === MAIN_CHANNEL;
  const views: NodeView[] = [];
  const seen = new Set<string>();
  const add = (
    name: string,
    bypassed: boolean,
    shared: boolean,
    usedByOutputs: number[],
    itemId: string | null,
  ) => {
    if (seen.has(name)) return;
    const node = nodeFromFilter(name, config.filters?.[name]);
    if (!node) return;
    seen.add(name);
    const index = views.length;
    views.push({
      node,
      index,
      color: nodeColor(index),
      bypassed,
      bypass: bypassState(config, name),
      shared,
      usedByOutputs,
      studio: parseStudioName(name) !== null,
      itemId,
      locked: !main && coversAllOutputs(usedByOutputs, outputs),
    });
  };
  for (const item of chain.items) {
    if (item.kind === "eq") add(item.name, item.bypassed, item.shared, item.usedByOutputs, item.id);
  }
  for (const name of parkedStudioFilters(config, main ? 0 : chain.channel)) {
    const parked = parkedChannels(config, name);
    const channels = parked.length > 0 ? parked : [chain.channel];
    if (main && !coversAllOutputs(channels, outputs)) continue;
    add(name, true, channels.length > 1, channels, null);
  }
  return views;
}

/** Solo i nodi di un blocco (Pipeline), numerati e colorati da 1 dentro il blocco. */
export function focusViews(views: readonly NodeView[], only: ReadonlySet<string>): NodeView[] {
  return views
    .filter((v) => only.has(v.node.name))
    .map((v, index) => ({ ...v, index, color: nodeColor(index) }));
}

/** Il nodo più vicino a un punto, entro `radius` pixel. */
export function nodeAt(
  views: readonly NodeView[],
  scale: PlotScale,
  x: number,
  y: number,
  radius: number,
): NodeView | null {
  // i filtri del Main (attenuati) si prendono solo se non c'è un nodo proprio del canale lì vicino
  const nearest = (locked: boolean): NodeView | null => {
    let best: NodeView | null = null;
    let bestDistance = radius;
    for (const view of views) {
      if (view.locked !== locked) continue;
      const d = Math.hypot(xOfFreq(scale, view.node.freq) - x, yOfDb(scale, nodeDb(view.node, scale)) - y);
      if (d <= bestDistance) {
        best = view;
        bestDistance = d;
      }
    }
    return best;
  };
  return nearest(false) ?? nearest(true);
}

/**
 * Vista dell'EQ in cui un filtro compare (e quindi si modifica): `preferred` se lo
 * contiene, altrimenti il Main (se agisce su tutte le uscite) o la prima uscita che lo usa.
 */
export function eqChannelFor(config: CamillaConfig, filterName: string, preferred: number): number {
  const outputs = filterOutputs(config, filterName);
  if (outputs.length === 0) return preferred;
  const all = coversAllOutputs(outputs, outputChannelCount(config));
  if (preferred !== MAIN_CHANNEL && outputs.includes(preferred)) return preferred;
  if (all) return MAIN_CHANNEL;
  return outputs[0];
}

/** Altezza a cui si disegna un nodo: il suo guadagno (0 dB se non ne ha), dentro il grafico. */
export function nodeDb(node: EqNode, scale: PlotScale): number {
  return Math.min(scale.dbMax, Math.max(scale.dbMin, node.gain ?? 0));
}
