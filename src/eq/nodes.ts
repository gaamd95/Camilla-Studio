// Camilla Studio - i filtri visti come nodi trascinabili sul grafico.
//
// Un nodo ha una frequenza (asse X), a volte un guadagno (asse Y) e a volte
// una "larghezza" regolabile con la rotella: Q, bandwidth, slope oppure
// l'ordine di un passa-alto/passa-basso BiquadCombo.

import type { Filter } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";

export type FilterParameters = Record<string, unknown> & { type: string };

export type WidthKind = "q" | "bandwidth" | "slope" | "order";

export interface EqNode {
  name: string;
  filterType: "Biquad" | "BiquadCombo";
  /** Sottotipo: Peaking, Lowshelf, ButterworthHighpass, ... */
  subtype: string;
  freq: number;
  /** null per i tipi senza guadagno (passa-alto, notch, ...). */
  gain: number | null;
  widthKind: WidthKind | null;
  width: number | null;
}

export const GAIN_LIMIT_DB = 24;
export const FREQ_MIN_HZ = 10;
export const Q_MIN = 0.1;
export const Q_MAX = 30;
export const BANDWIDTH_MIN = 0.05;
export const BANDWIDTH_MAX = 6;
export const SLOPE_MIN = 0.5;
export const SLOPE_MAX = 12;
export const ORDERS = [2, 4, 6, 8] as const;

const WITH_GAIN = new Set(["Peaking", "Lowshelf", "Highshelf", "LowshelfFO", "HighshelfFO"]);
const Q_OR_BANDWIDTH = new Set(["Peaking", "Notch", "Bandpass", "Allpass"]);
const Q_OR_SLOPE = new Set(["Lowshelf", "Highshelf"]);
const Q_ONLY = new Set(["Highpass", "Lowpass"]);
const FREQ_ONLY = new Set(["HighpassFO", "LowpassFO", "AllpassFO"]);
const COMBO_CROSSOVER = new Set([
  "ButterworthHighpass",
  "ButterworthLowpass",
  "LinkwitzRileyHighpass",
  "LinkwitzRileyLowpass",
]);

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Il nodo che rappresenta un filtro, o null se il filtro non è trascinabile. */
export function nodeFromFilter(name: string, filter: Filter | undefined): EqNode | null {
  if (!filter) return null;
  const p = filter.parameters as FilterParameters;
  if (!p || typeof p.type !== "string" || !isNumber(p.freq)) return null;
  if (filter.type === "BiquadCombo") {
    if (!COMBO_CROSSOVER.has(p.type) || !isNumber(p.order)) return null;
    return { name, filterType: "BiquadCombo", subtype: p.type, freq: p.freq, gain: null, widthKind: "order", width: p.order };
  }
  if (filter.type !== "Biquad") return null;
  const t = p.type;
  const known = WITH_GAIN.has(t) || Q_OR_BANDWIDTH.has(t) || Q_ONLY.has(t) || FREQ_ONLY.has(t);
  if (!known) return null;
  const gain = WITH_GAIN.has(t) ? (isNumber(p.gain) ? p.gain : 0) : null;
  let widthKind: WidthKind | null = null;
  // come in CamillaDSP: se ci sono sia q sia l'alternativa, vince q
  if (isNumber(p.q) && (Q_OR_BANDWIDTH.has(t) || Q_OR_SLOPE.has(t) || Q_ONLY.has(t))) widthKind = "q";
  else if (isNumber(p.bandwidth) && Q_OR_BANDWIDTH.has(t)) widthKind = "bandwidth";
  else if (isNumber(p.slope) && Q_OR_SLOPE.has(t)) widthKind = "slope";
  const width = widthKind ? (p[widthKind] as number) : null;
  return { name, filterType: "Biquad", subtype: t, freq: p.freq, gain, widthKind, width };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Arrotonda a `digits` cifre decimali senza lasciare code come 0.30000000000000004. */
export function roundTo(value: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
}

/** Frequenza massima impostabile: appena sotto Nyquist (CamillaDSP rifiuta freq ≥ fs/2). */
export function freqMax(samplerate: number): number {
  return Math.floor(samplerate / 2) - 1;
}

export function clampFreq(freq: number, samplerate: number): number {
  const f = clamp(freq, FREQ_MIN_HZ, freqMax(samplerate));
  // 0,1 Hz sotto i 100 Hz, 1 Hz sopra: abbastanza fine e numeri leggibili nello YAML
  return f < 100 ? roundTo(f, 1) : Math.round(f);
}

export function clampGain(gain: number, fine = false): number {
  return roundTo(clamp(gain, -GAIN_LIMIT_DB, GAIN_LIMIT_DB), fine ? 2 : 1);
}

export function clampWidth(kind: WidthKind, value: number): number {
  switch (kind) {
    case "q":
      return roundTo(clamp(value, Q_MIN, Q_MAX), 2);
    case "bandwidth":
      return roundTo(clamp(value, BANDWIDTH_MIN, BANDWIDTH_MAX), 2);
    case "slope":
      return roundTo(clamp(value, SLOPE_MIN, SLOPE_MAX), 1);
    case "order": {
      const even = Math.round(value / 2) * 2;
      return clamp(even, ORDERS[0], ORDERS[ORDERS.length - 1]);
    }
  }
}

/** Nuovi parametri con frequenza e (se il tipo lo prevede) guadagno cambiati. */
export function withFreqGain(
  parameters: FilterParameters,
  freq: number,
  gain: number | null,
  samplerate: number,
  fine = false,
): FilterParameters {
  const next: FilterParameters = { ...parameters, freq: clampFreq(freq, samplerate) };
  if (gain !== null && WITH_GAIN.has(parameters.type)) next.gain = clampGain(gain, fine);
  return next;
}

/** Nuovi parametri con la larghezza (q, bandwidth, slope, order) impostata a `value`. */
export function withWidth(parameters: FilterParameters, kind: WidthKind, value: number): FilterParameters {
  return { ...parameters, [kind]: clampWidth(kind, value) };
}

/**
 * Un passo di rotella (o di trascinamento con Alt) sulla larghezza del nodo.
 * `steps` > 0 stringe la campana / aumenta pendenza e ordine.
 */
export function adjustWidth(node: EqNode, parameters: FilterParameters, steps: number, fine = false): FilterParameters {
  if (!node.widthKind || node.width === null || steps === 0) return parameters;
  const kind = node.widthKind;
  switch (kind) {
    case "q":
      return withWidth(parameters, kind, node.width * Math.pow(fine ? 1.02 : 1.1, steps));
    case "bandwidth":
      // più stretto = meno ottave
      return withWidth(parameters, kind, node.width / Math.pow(fine ? 1.02 : 1.1, steps));
    case "slope":
      return withWidth(parameters, kind, node.width + steps * (fine ? 0.1 : 0.5));
    case "order":
      return withWidth(parameters, kind, node.width + Math.round(steps) * 2);
  }
}

// ---------------------------------------------------------------------------
// Tipi offerti dal menu del nodo
// ---------------------------------------------------------------------------

export interface NodeTypeChoice {
  id: string;
  label: string;
  filterType: "Biquad" | "BiquadCombo";
  subtype: string;
}

export const NODE_TYPES: readonly NodeTypeChoice[] = [
  { id: "Peaking", label: "Campana", filterType: "Biquad", subtype: "Peaking" },
  { id: "Lowshelf", label: "Shelf basso", filterType: "Biquad", subtype: "Lowshelf" },
  { id: "Highshelf", label: "Shelf alto", filterType: "Biquad", subtype: "Highshelf" },
  { id: "ButterworthHighpass", label: "Passa-alto Butterworth", filterType: "BiquadCombo", subtype: "ButterworthHighpass" },
  { id: "ButterworthLowpass", label: "Passa-basso Butterworth", filterType: "BiquadCombo", subtype: "ButterworthLowpass" },
  { id: "LinkwitzRileyHighpass", label: "Passa-alto Linkwitz-Riley", filterType: "BiquadCombo", subtype: "LinkwitzRileyHighpass" },
  { id: "LinkwitzRileyLowpass", label: "Passa-basso Linkwitz-Riley", filterType: "BiquadCombo", subtype: "LinkwitzRileyLowpass" },
  { id: "Notch", label: "Notch", filterType: "Biquad", subtype: "Notch" },
];

const SUBTYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(NODE_TYPES.map((t) => [t.subtype, t.label])),
  Highpass: "Passa-alto",
  Lowpass: "Passa-basso",
  Bandpass: "Passa-banda",
  Allpass: "Passa-tutto",
  LowshelfFO: "Shelf basso 1° ordine",
  HighshelfFO: "Shelf alto 1° ordine",
  HighpassFO: "Passa-alto 1° ordine",
  LowpassFO: "Passa-basso 1° ordine",
  AllpassFO: "Passa-tutto 1° ordine",
};

export function subtypeLabel(subtype: string): string {
  return t(SUBTYPE_LABELS[subtype] ?? subtype);
}

export const DEFAULT_Q = 1.41;
export const DEFAULT_CROSSOVER_Q = 0.71;
export const DEFAULT_SLOPE = 6;

/** Parametri di un nodo Peaking nuovo. */
export function newPeaking(freq: number, gain: number, samplerate: number): FilterParameters {
  return { type: "Peaking", freq: clampFreq(freq, samplerate), gain: clampGain(gain), q: DEFAULT_Q };
}

/**
 * Converte un nodo in un altro tipo conservando quello che ha senso
 * (frequenza, guadagno, Q o pendenza se il nuovo tipo li usa).
 */
export function convertNode(
  node: EqNode,
  choice: NodeTypeChoice,
): { type: "Biquad" | "BiquadCombo"; parameters: FilterParameters } {
  const freq = node.freq;
  const gain = node.gain ?? 0;
  if (choice.filterType === "BiquadCombo") {
    const order = node.widthKind === "order" && node.width !== null ? node.width : 2;
    return { type: "BiquadCombo", parameters: { type: choice.subtype, freq, order } };
  }
  const q = node.widthKind === "q" && node.width !== null ? node.width : null;
  switch (choice.subtype) {
    case "Peaking":
      return { type: "Biquad", parameters: { type: "Peaking", freq, gain, q: q ?? DEFAULT_Q } };
    case "Lowshelf":
    case "Highshelf": {
      const slope = node.widthKind === "slope" && node.width !== null ? node.width : DEFAULT_SLOPE;
      return { type: "Biquad", parameters: { type: choice.subtype, freq, gain, slope } };
    }
    default:
      return { type: "Biquad", parameters: { type: choice.subtype, freq, q: q ?? DEFAULT_Q } };
  }
}

/** Descrizione breve della larghezza, per il pannello e il fumetto del nodo. */
export function widthLabel(kind: WidthKind | null): string {
  switch (kind) {
    case "q":
      return "Q";
    case "bandwidth":
      return t("Banda (ott.)");
    case "slope":
      return t("Pendenza (dB/ott.)");
    case "order":
      return t("Ordine");
    default:
      return "";
  }
}

export function formatFreq(freq: number): string {
  if (freq >= 10000) return `${roundTo(freq / 1000, 1)} kHz`;
  if (freq >= 1000) return `${roundTo(freq / 1000, 2)} kHz`;
  return `${roundTo(freq, freq < 100 ? 1 : 0)} Hz`;
}

export function formatWidth(node: EqNode): string {
  if (!node.widthKind || node.width === null) return "";
  switch (node.widthKind) {
    case "q":
      return `Q ${node.width}`;
    case "bandwidth":
      return `${node.width} ${t("ott.")}`;
    case "slope":
      return `${node.width} dB/${t("ott.")}`;
    case "order":
      return `${node.width * 6} dB/${t("ott.")}`;
  }
}
