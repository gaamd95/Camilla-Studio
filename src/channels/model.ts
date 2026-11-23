// Camilla Studio - modello della vista "Canali": una strip per uscita più il Main.
// Funzione pura: riusa le catene di `computeChannelChain` / `computeViewChain`.

import { outputItems, ownGainIn } from "./mute.ts";
import { gainFactor } from "../eq/chain.ts";
import type { ChainItem, ChannelChain } from "../eq/chain.ts";
import { linToDb } from "../eq/freq.ts";
import { formatFreq, nodeFromFilter, subtypeLabel } from "../eq/nodes.ts";
import { MAIN_CHANNEL, coversAllOutputs } from "../eq/plot.ts";
import type { CamillaConfig, ConvParameters, DelayParameters, GainParameters } from "../types/camilla.ts";
import { dec, t } from "../i18n/index.ts";

export type BlockKind = "eq" | "fir" | "gain" | "delay" | "other";

export interface BlockModel {
  /** Id del primo item del blocco. */
  id: string;
  kind: BlockKind;
  label: string;
  /** Seconda riga (es. "3 filtri"). */
  detail: string | null;
  title: string;
  bypassed: boolean;
  /** Il blocco agisce anche su altre uscite (e non è del Main). */
  shared: boolean;
  sharedWith: number[];
  items: ChainItem[];
  /** Risposta del gruppo EQ in dB sulla griglia della catena (null se assente). */
  curveDb: number[] | null;
}

export interface StripModel {
  channel: number;
  isMain: boolean;
  title: string;
  /** Sorgente dal mixer, null per il Main. */
  source: string | null;
  blocks: BlockModel[];
  /** Nell'uscita: ci sono filtri del Main che agiscono anche qui. */
  hasMain: boolean;
  /** Primo Gain usato solo da questa uscita. */
  ownGain: string | null;
}

export interface StripLabels {
  capture: readonly string[];
  playback: readonly string[];
}

const MINUS = "−";

/** "+3 dB", "−25 dB", "0 dB". */
export function formatSignedDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  const abs = dec(Math.abs(rounded).toString());
  return `${rounded > 0 ? "+" : rounded < 0 ? MINUS : ""}${abs} dB`;
}

export function formatDelay(p: DelayParameters): string {
  const value = dec((Math.round(p.delay * 100) / 100).toString());
  const unit = { ms: "ms", us: "µs", mm: "mm", samples: t("campioni") }[p.unit ?? "ms"] ?? "ms";
  return `${value} ${unit}`;
}

/** Guadagno di un Gain in dB (anche se la scala è lineare). */
export function gainDb(p: { gain?: number | null; scale?: "dB" | "linear" | null }): number {
  const gain = p.gain ?? 0;
  if (p.scale === "linear") return gain === 0 ? -Infinity : linToDb(Math.abs(gain));
  return gain;
}

function gainLabel(p: GainParameters): string {
  if (p.mute) return t("muto");
  const db = gainDb(p);
  const text = Number.isFinite(db) ? formatSignedDb(db) : `${MINUS}∞ dB`;
  return p.inverted ? `Ø ${text}` : text;
}

/** Testo della sorgente per l'uscita `channel` (dal mixer che la produce). */
export function sourceText(
  config: CamillaConfig,
  chain: ChannelChain,
  channel: number,
  labels: StripLabels,
): string | null {
  const mixers = chain.items.filter((i) => i.kind === "mixer");
  const last = mixers[mixers.length - 1];
  const mixer = last ? config.mixers?.[last.name] : undefined;
  if (!mixer) return null;
  const entry = mixer.mapping.find((m) => m.dest === channel);
  if (!entry || entry.mute) return t("muto");
  const sources = entry.sources.filter((s) => !s.mute && gainFactor(s) !== 0);
  if (sources.length === 0) return t("muto");
  const firstMixer = mixers.length === 1;
  const name = (ch: number) => (firstMixer ? labels.capture[ch] : undefined) ?? `Ch ${ch + 1}`;
  const sorted = [...sources].sort((a, b) => a.channel - b.channel);
  const db = (s: (typeof sorted)[number]) => gainDb(s);
  const suffix = (s: (typeof sorted)[number]) =>
    `${s.inverted ? " Ø" : ""}${Math.abs(db(s)) > 0.04 ? ` ${formatSignedDb(db(s))}` : ""}`;
  const same = sorted.every((s) => suffix(s) === suffix(sorted[0]));
  if (same) return `${sorted.map((s) => name(s.channel)).join("+")}${suffix(sorted[0])}`;
  return sorted.map((s) => `${name(s.channel)}${suffix(s)}`).join(" + ");
}

function eqSingleLabel(item: ChainItem): string {
  const node = nodeFromFilter(item.name, item.filter);
  if (!node) return "EQ";
  const gain = node.gain !== null ? ` ${formatSignedDb(node.gain)}` : "";
  return `${subtypeLabel(node.subtype)} ${formatFreq(node.freq)}${gain}`;
}

function curveOf(items: ChainItem[]): number[] | null {
  const n = items.find((i) => i.response)?.response?.re.length ?? 0;
  if (n === 0) return null;
  const out = new Array<number>(n).fill(0);
  for (const item of items) {
    const r = item.response;
    if (item.bypassed || !r) continue;
    for (let i = 0; i < n; i++) out[i] += linToDb(Math.hypot(r.re[i], r.im[i]));
  }
  return out;
}

function makeBlock(items: ChainItem[], isMain: boolean): BlockModel {
  const first = items[0];
  const common = {
    id: first.id,
    bypassed: items.every((i) => i.bypassed),
    shared: false,
    sharedWith: [] as number[],
    items,
    curveDb: null as number[] | null,
  };
  const f = first.filter;
  switch (first.kind) {
    case "eq": {
      const n = items.length;
      const single = isMain && n === 1;
      return {
        ...common,
        kind: "eq",
        label: single ? eqSingleLabel(first) : "EQ",
        detail: single ? null : `${n} ${n === 1 ? t("filtro") : t("filtri")}`,
        title: items.map((i) => i.name).join(", "),
        curveDb: curveOf(items),
      };
    }
    case "fir":
      return {
        ...common,
        kind: "fir",
        label: "FIR",
        detail: null,
        title: (f?.parameters as ConvParameters | undefined)?.filename ?? first.name,
      };
    case "gain":
      return { ...common, kind: "gain", label: gainLabel(f?.parameters as GainParameters), detail: null, title: first.name };
    case "delay":
      return { ...common, kind: "delay", label: formatDelay(f?.parameters as DelayParameters), detail: null, title: first.name };
    default:
      return { ...common, kind: "other", label: first.name, detail: f?.type ?? null, title: first.name };
  }
}

/** Raggruppa gli item (EQ consecutivi in un solo blocco) e marca i condivisi. */
function buildBlocks(items: ChainItem[], channel: number, isMain: boolean): BlockModel[] {
  const groups: ChainItem[][] = [];
  for (const item of items) {
    const prev = groups[groups.length - 1];
    if (item.kind === "eq" && prev && prev[0].kind === "eq") prev.push(item);
    else groups.push([item]);
  }
  return groups.map((group) => {
    const block = makeBlock(group, isMain);
    if (isMain) return block;
    const others = new Set<number>();
    for (const item of group) for (const o of item.usedByOutputs) if (o !== channel) others.add(o);
    const sharedWith = [...others].sort((a, b) => a - b);
    return { ...block, shared: sharedWith.length > 0, sharedWith };
  });
}

/**
 * Strip del Main e delle uscite. `main` è `computeViewChain(MAIN_CHANNEL)`,
 * `chains[i]` è la catena dell'uscita i.
 */
export function buildStrips(
  config: CamillaConfig,
  main: ChannelChain,
  chains: readonly ChannelChain[],
  labels: StripLabels,
): StripModel[] {
  const outputs = chains.length;
  // le strisce d'ingresso hanno la loro fila: non compaiono nel Main né nelle uscite
  const mainItems = outputItems(config, main.items);
  const strips: StripModel[] = [
    {
      channel: MAIN_CHANNEL,
      isMain: true,
      title: "MAIN",
      source: null,
      blocks: buildBlocks(mainItems, MAIN_CHANNEL, true),
      hasMain: false,
      ownGain: null,
    },
  ];
  chains.forEach((chain, channel) => {
    const own = outputItems(config, chain.items).filter((i) => !coversAllOutputs(i.usedByOutputs, outputs));
    const ownGain = ownGainIn(config, chain.items, channel, outputs);
    strips.push({
      channel,
      isMain: false,
      title: labels.playback[channel] ?? `Out ${channel + 1}`,
      source: sourceText(config, chain, channel, labels),
      blocks: buildBlocks(own, channel, false),
      hasMain: mainItems.length > 0,
      ownGain,
    });
  });
  return strips;
}
