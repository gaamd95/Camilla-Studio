// Camilla Studio - blocchi raggruppati della Pipeline (issue #4).
// Il raggruppamento è solo di Studio: nella config restano gli step Filter di sempre.
//
// Regola:
// - una "corsa" (run) è una sequenza di step Filter consecutivi con lo stesso insieme
//   esatto di canali e lo stesso stato di bypass; i pezzi di un'entità divisa dal bypass
//   di un filtro (issue #11) restano nella stessa corsa anche se il bypass cambia (issue #15);
// - dentro una corsa, i filtri consecutivi della stessa categoria formano un gruppo;
// - un filtro marcato "separato" dall'utente fa gruppo da solo.

import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../types/camilla.ts";
import { accumulateBiquadResponse, biquadCoefficients } from "../eq/biquad.ts";
import type { BiquadCoefficients, BiquadParameters } from "../eq/biquad.ts";
import { comboCoefficients } from "../eq/biquadcombo.ts";
import type { BiquadComboParameters } from "../eq/biquadcombo.ts";
import { linToDb, unityResponse } from "../eq/freq.ts";
import { insertIntoStep } from "./pieces.ts";
import { cutBetween, cutSet, isCutAt, readCuts, withCuts } from "./splits.ts";
import { channelKey, normalizeChannels } from "./steps.ts";

export type FilterCategory = "crossover" | "eq" | "dyn" | "fir" | "other";

const CROSSOVER_BIQUAD = new Set(["Highpass", "Lowpass", "HighpassFO", "LowpassFO"]);
const CROSSOVER_COMBO = new Set(["LinkwitzRileyHighpass", "LinkwitzRileyLowpass", "ButterworthHighpass", "ButterworthLowpass"]);

export function filterCategory(filter: Filter | undefined): FilterCategory {
  if (!filter) return "other";
  const sub = (filter.parameters as { type?: unknown } | null)?.type;
  switch (filter.type) {
    case "Biquad":
      return CROSSOVER_BIQUAD.has(String(sub)) ? "crossover" : "eq";
    case "BiquadCombo":
      return CROSSOVER_COMBO.has(String(sub)) ? "crossover" : "eq";
    case "Gain":
    case "Delay":
      return "dyn";
    case "Conv":
      return "fir";
    default:
      return "other";
  }
}

/**
 * Crossover (HP/LP) ed EQ stanno nello stesso blocco: si modificano nella stessa finestra
 * EQ e il passa-alto di solito apre la catena delle campane.
 */
export const groupKind = (category: FilterCategory): string => (category === "crossover" ? "eq" : category);

/** Categoria di un blocco che si allunga con un filtro di `next`: con almeno un EQ diventa EQ. */
export const mergeCategory = (current: FilterCategory, next: FilterCategory): FilterCategory => (current === "crossover" && next === "eq" ? "eq" : current);

/** Le categorie che si modificano nella finestra EQ. */
export const EQ_CATEGORIES: ReadonlySet<FilterCategory> = new Set(["eq", "crossover"]);

export interface GroupMember {
  /** Indice dello step nella pipeline. */
  step: number;
  /** Posizione del filtro in `names` dello step. */
  position: number;
  name: string;
}

export interface FilterGroup {
  /** Chiave stabile finché non cambia il primo filtro: categoria + primo nome + step. */
  key: string;
  category: FilterCategory;
  members: GroupMember[];
}

export interface FilterRun {
  /** Primo e ultimo step (compresi). */
  start: number;
  end: number;
  channels: number[] | null;
  /** Tutti gli step della corsa sono in bypass. */
  bypassed: boolean;
  /** Alcuni step sì e altri no: i pezzi di un'entità con dei filtri in bypass (issue #15). */
  mixed: boolean;
  groups: FilterGroup[];
}

export type PipelineUnit = { kind: "step"; index: number } | { kind: "run"; run: FilterRun };

export const unitStart = (u: PipelineUnit) => (u.kind === "step" ? u.index : u.run.start);
export const unitEnd = (u: PipelineUnit) => (u.kind === "step" ? u.index : u.run.end);

/** Raggruppa i filtri di una sequenza di step (una corsa). */
export function groupMembers(config: CamillaConfig, members: GroupMember[], separated: ReadonlySet<string>): FilterGroup[] {
  const groups: FilterGroup[] = [];
  let current: FilterGroup | null = null;
  for (const m of members) {
    const category = filterCategory(config.filters?.[m.name]);
    const alone = separated.has(m.name);
    if (!current || alone || groupKind(current.category) !== groupKind(category) || separated.has(current.members[0].name)) {
      current = { key: `${groupKind(category)}:${m.name}@${m.step}`, category, members: [m] };
      groups.push(current);
    } else {
      current.members.push(m);
      current.category = mergeCategory(current.category, category);
    }
  }
  return groups;
}

/**
 * La pipeline vista a blocchi: gli step Mixer e Processor restano da soli,
 * gli step Filter si uniscono in corse con i loro gruppi.
 */
export function groupPipeline(config: CamillaConfig, separated: ReadonlySet<string> = new Set()): PipelineUnit[] {
  const pipeline = config.pipeline ?? [];
  const units: PipelineUnit[] = [];
  const cuts = cutSet(config);
  let i = 0;
  while (i < pipeline.length) {
    const step = pipeline[i];
    if (step.type !== "Filter") {
      units.push({ kind: "step", index: i });
      i++;
      continue;
    }
    const key = channelKey(step);
    let end = i;
    while (
      end + 1 < pipeline.length &&
      pipeline[end + 1].type === "Filter" &&
      channelKey(pipeline[end + 1] as FilterStep) === key &&
      ((pipeline[end + 1].bypassed === true) === (pipeline[end].bypassed === true) || isCutAt(config, cuts, end))
    ) {
      end++;
    }
    const off = pipeline.slice(i, end + 1).map((s) => s.bypassed === true);
    const members: GroupMember[] = [];
    for (let s = i; s <= end; s++) {
      (pipeline[s] as FilterStep).names.forEach((name, position) => members.push({ step: s, position, name }));
    }
    units.push({
      kind: "run",
      run: {
        start: i,
        end,
        channels: step.channels == null ? null : normalizeChannels(step.channels),
        bypassed: off.every(Boolean),
        mixed: off.some((o) => o !== off[0]),
        groups: groupMembers(config, members, separated),
      },
    });
    i = end + 1;
  }
  return units;
}

// ---------------------------------------------------------------------------
// Modifiche a una corsa (tutte in una sola nuova config: un solo Annulla)
// ---------------------------------------------------------------------------

function mapRange(config: CamillaConfig, start: number, end: number, change: (s: PipelineStep) => PipelineStep): CamillaConfig {
  return { ...config, pipeline: (config.pipeline ?? []).map((s, i) => (i >= start && i <= end ? change(s) : s)) };
}

/**
 * Stessi canali per tutti gli step della corsa (`null` = tutti); un insieme vuoto non è ammesso.
 * I pezzi di un'entità divisa (issue #15) dentro la corsa restano legati: i tagli si riscrivono.
 */
export function setRangeChannels(config: CamillaConfig, start: number, end: number, channels: readonly number[] | null): CamillaConfig {
  const next = channels === null ? null : normalizeChannels(channels);
  if (next !== null && next.length === 0) return config;
  const cuts = cutSet(config);
  const linked = Array.from({ length: Math.max(0, end - start) }, (_, k) => start + k).filter((i) => isCutAt(config, cuts, i));
  const changed = mapRange(config, start, end, (s) => (s.type === "Filter" ? { ...s, channels: next } : s));
  if (linked.length === 0) return changed;
  const kept = linked.flatMap((i) => {
    const cut = cutBetween(changed.pipeline?.[i], changed.pipeline?.[i + 1]);
    return cut ? [cut] : [];
  });
  return withCuts(changed, [...readCuts(config), ...kept]);
}

export function setRangeBypass(config: CamillaConfig, start: number, end: number, bypassed: boolean): CamillaConfig {
  return mapRange(config, start, end, (s) => ({ ...s, bypassed }));
}

export function deleteRange(config: CamillaConfig, start: number, end: number): CamillaConfig {
  return { ...config, pipeline: (config.pipeline ?? []).filter((_, i) => i < start || i > end) };
}

/**
 * Sposta gli step start..end in modo che finiscano prima dello step che oggi è
 * in posizione `insertAt` (0…lunghezza, contata sulla pipeline attuale).
 * Restituisce la stessa config se `insertAt` cade dentro la corsa.
 */
export function moveRange(config: CamillaConfig, start: number, end: number, insertAt: number): CamillaConfig {
  const pipeline = config.pipeline ?? [];
  if (start < 0 || end >= pipeline.length || start > end) return config;
  if (insertAt >= start && insertAt <= end + 1) return config;
  if (insertAt < 0 || insertAt > pipeline.length) return config;
  const block = pipeline.slice(start, end + 1);
  const rest = [...pipeline.slice(0, start), ...pipeline.slice(end + 1)];
  const at = insertAt > end ? insertAt - block.length : insertAt;
  rest.splice(at, 0, ...block);
  return { ...config, pipeline: rest };
}

/**
 * Aggiunge al gruppo un filtro nuovo, subito dopo il suo ultimo filtro (stesso step).
 * Nome `<base>_<n>`: i nomi `eq_<canali>_<n>` restano riservati all'EQ di Studio.
 */
export function addFilterToGroup(
  config: CamillaConfig,
  group: FilterGroup,
  filter: Filter,
  base = "PEQ",
): { config: CamillaConfig; name: string } | null {
  const last = group.members[group.members.length - 1];
  const step = config.pipeline?.[last?.step ?? -1];
  if (!last || step?.type !== "Filter") return null;
  const taken = { ...config.filters, ...config.processors };
  let name = `${base}_1`;
  for (let n = 2; name in taken; n++) name = `${base}_${n}`;
  // in un pezzo in bypass di un'entità divisa il filtro nuovo va in un pezzo acceso (issue #15)
  const withFilter = { ...config, filters: { ...config.filters, [name]: filter } };
  return { name, config: insertIntoStep(withFilter, last.step, name, last.position + 1) };
}

// ---------------------------------------------------------------------------
// Anteprima di un gruppo
// ---------------------------------------------------------------------------

/** Sezioni biquad di un filtro EQ; null per gli altri tipi o parametri non validi. */
function sectionsOf(filter: Filter | undefined, samplerate: number): BiquadCoefficients[] | null {
  try {
    if (filter?.type === "Biquad") return [biquadCoefficients(samplerate, filter.parameters as unknown as BiquadParameters)];
    if (filter?.type === "BiquadCombo") return comboCoefficients(samplerate, filter.parameters as unknown as BiquadComboParameters);
  } catch {
    return null;
  }
  return null;
}

/** Modulo in dB della risposta combinata dei filtri EQ del gruppo; null se non ce ne sono. */
export function groupMagnitudeDb(config: CamillaConfig, names: readonly string[], freqs: ArrayLike<number>): Float64Array | null {
  const samplerate = config.devices.samplerate;
  const acc = unityResponse(freqs.length);
  let any = false;
  for (const name of names) {
    const sections = sectionsOf(config.filters?.[name], samplerate);
    if (!sections) continue;
    for (const c of sections) accumulateBiquadResponse(acc, c, freqs, samplerate);
    any = true;
  }
  if (!any) return null;
  const out = new Float64Array(freqs.length);
  for (let i = 0; i < out.length; i++) {
    const db = linToDb(Math.hypot(acc.re[i], acc.im[i]));
    out[i] = Number.isFinite(db) ? db : -120;
  }
  return out;
}

/** Frequenze di taglio dei crossover del gruppo, in ordine. */
export function crossoverFreqs(config: CamillaConfig, names: readonly string[]): number[] {
  const out: number[] = [];
  for (const name of names) {
    const f = config.filters?.[name];
    if (filterCategory(f) !== "crossover") continue;
    const freq = (f!.parameters as { freq?: unknown }).freq;
    if (typeof freq === "number") out.push(freq);
  }
  return out;
}
