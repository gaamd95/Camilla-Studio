// Camilla Studio - import dei filtri EQ generati da REW (issue #16).
//
// Due formati:
// - lo YAML di CamillaDSP che REW salva ("filters:" + uno step Filter con `channel: n`);
// - il testo "filter settings" di REW (`Filter 1: ON PK Fc 100 Hz Gain -3.0 dB Q 2.00`).
// Funzioni pure: leggono il testo e preparano i filtri; `importEq` li mette nella config.

import { parse } from "yaml";
import type { CamillaConfig, Filter, FilterStep } from "../types/camilla.ts";
import { deleteFilterEverywhere } from "../pipeline/edit.ts";
import { filterState } from "../filters/usage.ts";
import { insertIntoStep, removeFromStep } from "../pipeline/pieces.ts";
import { cutSet, isCutAt } from "../pipeline/splits.ts";
import { blockMembers, dropEmptySteps, insertIntoBlock } from "../pipeline/block.ts";
import { channelKey, normalizeChannels, stepName } from "../pipeline/steps.ts";
import { setNodeBypass } from "./edit.ts";

export interface ImportedFilter {
  /** Nome nel file (o "Filter n" per il testo). */
  source: string;
  type: "Biquad" | "BiquadCombo";
  parameters: Record<string, unknown>;
  /** Spento in REW. */
  off: boolean;
}

export interface RewImport {
  format: "yaml" | "text";
  filters: ImportedFilter[];
  /** Canali (da 0) dello step del file, se c'è. */
  channels: number[] | null;
  /** Preamplificazione di REW in dB, se c'è. */
  preampDb: number | null;
  /** Righe o filtri non importabili: si mostrano, non si perdono in silenzio. */
  skipped: string[];
}

const BIQUAD = new Set(["Peaking", "Highshelf", "Lowshelf", "HighshelfFO", "LowshelfFO", "Highpass", "Lowpass", "HighpassFO", "LowpassFO", "Allpass", "AllpassFO", "Bandpass", "Notch", "GeneralNotch", "LinkwitzTransform", "Free"]);
const COMBO = new Set(["LinkwitzRileyHighpass", "LinkwitzRileyLowpass", "ButterworthHighpass", "ButterworthLowpass", "Tilt", "FivePointPeq", "GraphicEqualizer"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Legge un file di REW (YAML di CamillaDSP o testo "filter settings"). */
export function parseRewEq(text: string): RewImport {
  const trimmed = text.replace(/^﻿/, "").trim();
  if (/^filters\s*:/m.test(trimmed)) return parseYaml(trimmed);
  return parseText(trimmed);
}

function parseYaml(text: string): RewImport {
  const out: RewImport = { format: "yaml", filters: [], channels: null, preampDb: null, skipped: [] };
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    out.skipped.push(`YAML: ${(e as Error).message.split("\n")[0]}`);
    return out;
  }
  if (!isRecord(doc) || !isRecord(doc.filters)) return out;
  const defs = doc.filters;
  // ordine della catena: quello dello step del file, poi i filtri non usati
  const order: string[] = [];
  const pipeline = Array.isArray(doc.pipeline) ? doc.pipeline : [];
  for (const step of pipeline) {
    if (!isRecord(step) || step.type !== "Filter") continue;
    if (out.channels === null) {
      if (Array.isArray(step.channels)) out.channels = normalizeChannels(step.channels.filter((c): c is number => typeof c === "number"));
      else if (typeof step.channel === "number") out.channels = [step.channel];
    }
    if (Array.isArray(step.names)) for (const n of step.names) if (typeof n === "string" && !order.includes(n)) order.push(n);
  }
  for (const n of Object.keys(defs)) if (!order.includes(n)) order.push(n);
  for (const name of order) {
    const f = defs[name];
    if (!isRecord(f)) {
      if (!(name in defs)) out.skipped.push(`${name}: ?`);
      continue;
    }
    const params = isRecord(f.parameters) ? f.parameters : {};
    const sub = String(params.type ?? "");
    if ((f.type === "Biquad" && BIQUAD.has(sub)) || (f.type === "BiquadCombo" && COMBO.has(sub))) {
      out.filters.push({ source: name, type: f.type, parameters: { ...params }, off: false });
    } else if (f.type === "Gain" && typeof params.gain === "number" && out.preampDb === null) {
      out.preampDb = params.scale === "linear" ? (params.gain > 0 ? Math.round(2000 * Math.log10(params.gain)) / 100 : null) : params.gain;
    } else {
      out.skipped.push(`${name}: ${String(f.type ?? "?")}${sub ? ` ${sub}` : ""}`);
    }
  }
  return out;
}

const NUM = "([+-]?\\d*[.,]?\\d+)";
const num = (s: string | undefined) => (s === undefined ? undefined : Number(s.replace(",", ".")));

function field(line: string, key: string, unit = ""): number | undefined {
  const m = new RegExp(`\\b${key}\\s*${NUM}\\s*${unit}`, "i").exec(line);
  return num(m?.[1]);
}

/** Un filtro di REW in parametri CamillaDSP; null se il tipo non si traduce o i valori non vanno. */
function fromRew(kind: string, line: string): Pick<ImportedFilter, "type" | "parameters"> | null {
  const freq = field(line, "Fc", "Hz");
  const gain = field(line, "Gain", "dB");
  const q = field(line, "Q");
  // larghezza in ottave ("BW Oct 0.5"): CamillaDSP la accetta come `bandwidth` solo per le campane
  const bw = field(line, "BW\\s*Oct");
  if (freq === undefined || !(freq > 0)) return null;
  if ((q !== undefined && !(q > 0)) || (bw !== undefined && !(bw > 0))) return null;
  const k = kind.toUpperCase();
  const biquad = (parameters: Record<string, unknown>) => ({ type: "Biquad" as const, parameters });
  if (bw !== undefined && !["PK", "PEQ", "MODAL"].includes(k)) return null;
  switch (k) {
    case "PK":
    case "PEQ":
    case "MODAL":
      if (gain === undefined) return null;
      return biquad(bw !== undefined ? { type: "Peaking", freq, gain, bandwidth: bw } : { type: "Peaking", freq, gain, q: q ?? 1 });
    case "LS":
    case "HS":
    case "LSC":
    case "HSC":
    case "LSQ":
    case "HSQ": {
      if (gain === undefined) return null;
      const type = k.startsWith("L") ? "Lowshelf" : "Highshelf";
      // "LS 6dB" / "HS 12dB": pendenza in dB/ottava; senza Q né pendenza REW usa 12 dB/ott.
      const slope = /\b(?:LS|HS)C?\s+(\d+(?:[.,]\d+)?)\s*dB\b/i.exec(line);
      if (q !== undefined) return biquad({ type, freq, gain, q });
      return biquad({ type, freq, gain, slope: slope ? num(slope[1]) : 12 });
    }
    case "LP":
    case "HP":
    case "LPQ":
    case "HPQ":
      return biquad({ type: k.startsWith("L") ? "Lowpass" : "Highpass", freq, q: q ?? Math.SQRT1_2 });
    case "LP1":
    case "HP1":
      return biquad({ type: k.startsWith("L") ? "LowpassFO" : "HighpassFO", freq });
    case "NO":
      return biquad({ type: "Notch", freq, q: q ?? 10 });
    case "AP":
      return biquad({ type: "Allpass", freq, q: q ?? Math.SQRT1_2 });
    case "BP":
      return biquad({ type: "Bandpass", freq, q: q ?? 1 });
    default:
      return null;
  }
}

function parseText(text: string): RewImport {
  const out: RewImport = { format: "text", filters: [], channels: null, preampDb: null, skipped: [] };
  let count = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^Preamp\b/i.test(line)) {
      const pre = new RegExp(`^Preamp\\s*:\\s*${NUM}\\s*dB`, "i").exec(line);
      if (pre) out.preampDb = num(pre[1]) ?? null;
      else out.skipped.push(line);
      continue;
    }
    if (!/^Filter\b/i.test(line)) continue;
    // "Filter 1: ON PK ..." (REW) e "Filter: ON PK ..." (Equalizer APO)
    const m = /^Filter\s*(\d*)\s*:\s*(ON|OFF)\s+(\S+)/i.exec(line);
    if (!m) {
      if (!/^Filter\s+Settings\b/i.test(line)) out.skipped.push(line);
      continue;
    }
    count++;
    const [, n, state, kind] = m;
    if (kind.toLowerCase() === "none") continue;
    const parsed = fromRew(kind, line);
    if (!parsed) {
      out.skipped.push(line);
      continue;
    }
    out.filters.push({ source: `Filter ${n || count}`, ...parsed, off: state.toUpperCase() === "OFF" });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Inserimento nella config
// ---------------------------------------------------------------------------

export type ImportTarget =
  /** Uno step (entità) con quel nome e quei canali: si crea in coda se manca. */
  | { kind: "entity"; channels: number[]; name: string }
  /** Un blocco esistente (finestra "EQ del blocco"): i suoi filtri sono `names`. */
  | {
      kind: "block";
      /** Insiemi di canali degli step del blocco (vedi pipeline/block.ts). */
      keys: string[];
      names: string[];
      /** Insieme di canali preferito per i filtri nuovi (es. il solo canale della striscia). */
      prefer: string | null;
    };

export interface ImportOptions {
  /** true = i filtri EQ già presenti nel blocco o nell'entità escono. */
  replace: boolean;
  /** Filtri OFF in REW: importati in bypass (true) o lasciati fuori. */
  keepOff: boolean;
  /** Importa la preamplificazione come filtro Gain. */
  preamp: boolean;
  /** Base dei nomi dei filtri nuovi (`<base>_<n>`). */
  base: string;
}

const EQ_TYPES = new Set(["Biquad", "BiquadCombo"]);
/** Descrizione del Gain creato dal preamp di REW: "sostituisci" lo toglie insieme agli EQ. */
export const PREAMP_DESCRIPTION = "REW preamp";

/** Base dei nomi: lettere, numeri e "_" (es. "REW L" → "rew_l"). */
export function nameBase(text: string): string {
  const base = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base === "" ? "rew" : base.startsWith("rew") ? base : `rew_${base}`;
}

/** Indice dell'entità con quel nome e quei canali, -1 se non c'è. */
export function findEntity(config: CamillaConfig, channels: readonly number[], name: string): number {
  const key = normalizeChannels(channels).join(",");
  return (config.pipeline ?? []).findIndex((s) => s.type === "Filter" && channelKey(s) === key && stepName(s) === name.trim());
}

/** Ultimo step dei pezzi legati che cominciano in `index` (issue #11/#15). */
function lastPiece(config: CamillaConfig, index: number): number {
  const cuts = cutSet(config);
  let end = index;
  while (isCutAt(config, cuts, end)) end++;
  return end;
}

/** La definizione sparisce se nessuno step la usa più. */
const dropIfUnused = (config: CamillaConfig, name: string): CamillaConfig =>
  filterState(config, name) === "unused" ? deleteFilterEverywhere(config, name) : config;

/** Filtri che "sostituisci" toglie: gli EQ (Biquad, BiquadCombo) e il preamp di un import precedente. */
function replaceable(config: CamillaConfig, name: string): boolean {
  const f = config.filters?.[name];
  if (!f) return false;
  return EQ_TYPES.has(f.type) || (f.type === "Gain" && f.description === PREAMP_DESCRIPTION);
}

export interface ImportResult {
  config: CamillaConfig;
  /** Nomi dei filtri creati, in ordine. */
  names: string[];
  /** Nomi tolti (con `replace`). */
  removed: string[];
}

/**
 * Mette i filtri importati nella config, in una sola modifica (un solo Annulla). I filtri nuovi
 * vanno in coda all'entità, o nel blocco dopo il suo ultimo filtro acceso (vedi `blockAnchor`);
 * con `replace` i filtri EQ che c'erano escono, solo dagli step del blocco o dell'entità.
 */
export function importEq(config: CamillaConfig, data: RewImport, target: ImportTarget, options: ImportOptions): ImportResult | null {
  const list = data.filters.filter((f) => options.keepOff || !f.off);
  const preamp = options.preamp && data.preampDb !== null && data.preampDb !== 0;
  if (list.length === 0 && !preamp) return null;

  // definizioni con nomi liberi
  const taken = new Set([...Object.keys(config.filters ?? {}), ...Object.keys(config.processors ?? {})]);
  let counter = 1;
  const fresh = () => {
    while (taken.has(`${options.base}_${counter}`)) counter++;
    const name = `${options.base}_${counter}`;
    taken.add(name);
    return name;
  };
  const filters: Record<string, Filter> = { ...(config.filters ?? {}) };
  const added: Array<{ name: string; off: boolean }> = [];
  if (preamp) {
    const name = fresh();
    filters[name] = { type: "Gain", description: PREAMP_DESCRIPTION, parameters: { gain: data.preampDb, scale: "dB", inverted: false, mute: false } } as unknown as Filter;
    added.push({ name, off: false });
  }
  for (const f of list) {
    const name = fresh();
    filters[name] = { type: f.type, description: null, parameters: f.parameters } as unknown as Filter;
    added.push({ name, off: f.off });
  }
  let next: CamillaConfig = { ...config, filters };
  const removed: string[] = [];

  // il primo filtro va in coda all'entità o dopo il punto scelto del blocco; gli altri dietro di lui
  const place = (first: (cfg: CamillaConfig, name: string) => CamillaConfig | null): boolean => {
    let previous: string | null = null;
    for (const { name } of added) {
      let out: CamillaConfig | null;
      if (previous === null) out = first(next, name);
      else {
        // un pezzo in bypass si divide: il filtro precedente sta in un pezzo acceso, si continua da lì
        const step = (next.pipeline ?? []).findIndex((s) => s.type === "Filter" && s.names.includes(previous!));
        out = insertIntoStep(next, step, name, (next.pipeline![step] as FilterStep).names.indexOf(previous) + 1);
      }
      if (!out) return false;
      next = out;
      previous = name;
    }
    return true;
  };

  if (target.kind === "entity") {
    const channels = normalizeChannels(target.channels);
    if (channels.length === 0) return null;
    let start = findEntity(next, channels, target.name);
    if (start < 0) {
      const step: FilterStep = { type: "Filter", channels, names: [], description: target.name.trim() || null, bypassed: null };
      next = { ...next, pipeline: [...(next.pipeline ?? []), step] };
      start = (next.pipeline?.length ?? 1) - 1;
    }
    const end0 = lastPiece(next, start);
    const old: string[] = [];
    for (let s = start; s <= end0; s++) old.push(...(next.pipeline![s] as FilterStep).names);
    if (!place((cfg, name) => insertIntoStep(cfg, end0, name))) return null;
    if (options.replace) {
      // gli inserimenti stanno dentro l'entità: il suo primo step resta lo stesso
      for (const name of old.filter((n) => replaceable(config, n))) {
        for (let s = lastPiece(next, start); s >= start; s--) {
          if ((next.pipeline![s] as FilterStep).names.includes(name)) next = removeFromStep(next, s, name);
        }
        next = dropIfUnused(next, name);
        removed.push(name);
      }
    }
  } else {
    const members = blockMembers(next, target.keys, target.names);
    if (!place((cfg, name) => insertIntoBlock(cfg, members, target.prefer, name))) return null;
    if (options.replace) {
      for (const name of [...new Set(target.names)].filter((n) => replaceable(config, n))) {
        const where = blockMembers(next, target.keys, [name]);
        if (where.length === 0) continue;
        for (const m of where.reverse()) next = removeFromStep(next, m.step, name);
        next = dropIfUnused(next, name);
        removed.push(name);
      }
      next = dropEmptySteps(next, target.keys);
    }
  }

  // i filtri OFF in REW nascono in bypass
  for (const { name, off } of added) {
    if (!off) continue;
    next = setNodeBypass(next, name, true) ?? next;
  }
  return { config: next, names: added.map((a) => a.name), removed };
}
