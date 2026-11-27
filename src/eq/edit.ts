// Camilla Studio - modifiche alla config fatte dall'EQ grafico.
// Funzioni pure: ricevono una config e ne restituiscono una nuova.

import { isParked, readMarker, unparkFilter } from "../filters/bypass.ts";
import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../types/camilla.ts";
import type { FilterParameters } from "./nodes.ts";
import { t } from "../i18n/index.ts";
import { cutBetween, cutSet, isCutAt, readCuts, withCuts } from "../pipeline/splits.ts";
import type { Cut } from "../pipeline/splits.ts";

/** Descrizione che contrassegna gli step Filter gestiti da Studio. */
export const STUDIO_STEP_DESCRIPTION = "Camilla Studio EQ";

const STUDIO_NAME = /^eq_(\d+(?:-\d+)*)_(\d+)$/;

export function cloneConfig(config: CamillaConfig): CamillaConfig {
  return structuredClone(config);
}

/** Insieme di canali normalizzato: senza doppioni, in ordine crescente. */
export function normalizeChannels(channels: readonly number[]): number[] {
  return [...new Set(channels)].sort((a, b) => a - b);
}

/** Nome di un filtro di Studio: `eq_<canali>_<n>`, con i canali (da 0) uniti da "-". */
export function studioFilterName(channels: readonly number[], index: number): string {
  return `eq_${normalizeChannels(channels).join("-")}_${index}`;
}

/** Canali e numero di un filtro di Studio, o null se il nome non è di Studio. */
export function parseStudioName(name: string): { channels: number[]; index: number } | null {
  const match = STUDIO_NAME.exec(name);
  if (!match) return null;
  return { channels: match[1].split("-").map(Number), index: Number(match[2]) };
}

const sameChannels = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function isStudioStep(step: PipelineStep, channels: readonly number[]): step is FilterStep {
  return (
    step.type === "Filter" &&
    step.description === STUDIO_STEP_DESCRIPTION &&
    Array.isArray(step.channels) &&
    sameChannels(normalizeChannels(step.channels), channels)
  );
}

/** Indice dello step di Studio per quell'insieme di canali, -1 se non c'è. */
export function studioStepIndex(config: CamillaConfig, channels: readonly number[]): number {
  const wanted = normalizeChannels(channels);
  return (config.pipeline ?? []).findIndex((step) => isStudioStep(step, wanted));
}

/** Primo nome libero `eq_<canali>_<n>`. */
export function nextStudioName(config: CamillaConfig, channels: readonly number[]): string {
  const filters = config.filters ?? {};
  for (let i = 1; ; i++) {
    const name = studioFilterName(channels, i);
    if (!(name in filters)) return name;
  }
}

/** Sostituisce i parametri di un filtro. */
export function setFilterParameters(
  config: CamillaConfig,
  name: string,
  parameters: FilterParameters,
): CamillaConfig {
  const filter = config.filters?.[name];
  if (!filter) return config;
  return {
    ...config,
    filters: { ...config.filters, [name]: { ...filter, parameters } as Filter },
  };
}

/** Sostituisce tipo e parametri di un filtro (Biquad ↔ BiquadCombo). */
export function setFilterKind(
  config: CamillaConfig,
  name: string,
  type: "Biquad" | "BiquadCombo",
  parameters: FilterParameters,
): CamillaConfig {
  const filter = config.filters?.[name];
  if (!filter) return config;
  return {
    ...config,
    filters: { ...config.filters, [name]: { ...filter, type, parameters } as Filter },
  };
}

/**
 * Aggiunge un nome in coda allo step di Studio per quei canali, creandolo se manca. Se lo step è
 * diviso dal bypass di un filtro (issue #11) il nome va nell'ultimo pezzo, e se quel pezzo è in
 * bypass in un pezzo nuovo, acceso, subito dopo: un filtro nuovo non nasce mai spento.
 */
export function withStudioAppended(config: CamillaConfig, channels: number[], name: string): CamillaConfig {
  const pipeline = [...(config.pipeline ?? [])];
  let index = studioStepIndex(config, channels);
  if (index < 0) {
    pipeline.push({
      type: "Filter",
      channels,
      names: [name],
      description: STUDIO_STEP_DESCRIPTION,
      bypassed: null,
    });
    return { ...config, pipeline };
  }
  const cuts = cutSet(config);
  while (isCutAt(config, cuts, index)) index++;
  const step = pipeline[index] as FilterStep;
  if (!step.bypassed) {
    pipeline[index] = { ...step, names: [...step.names, name] };
    return { ...config, pipeline };
  }
  const piece: FilterStep = { ...step, names: [name], bypassed: null };
  pipeline.splice(index + 1, 0, piece);
  const cut = cutBetween(step, piece);
  return withCuts({ ...config, pipeline }, [...readCuts(config), ...(cut ? [cut] : [])]);
}

/** Come `withStudioAppended`, solo la pipeline. */
export function appendToStudioStep(config: CamillaConfig, channels: number[], name: string): PipelineStep[] {
  return withStudioAppended(config, channels, name).pipeline ?? [];
}

/**
 * Aggiunge un nodo: il filtro `eq_<canali>_<n>` va nello step di Studio per
 * quell'insieme di canali, creato in coda alla pipeline se non esiste.
 */
export function addStudioNode(
  config: CamillaConfig,
  channels: readonly number[],
  parameters: FilterParameters,
  type: "Biquad" | "BiquadCombo" = "Biquad",
): { config: CamillaConfig; name: string } {
  const set = normalizeChannels(channels);
  if (set.length === 0) throw new Error(t("serve almeno un canale"));
  const name = nextStudioName(config, set);
  const filter = { type, description: null, parameters } as Filter;
  return {
    name,
    config: withStudioAppended({ ...config, filters: { ...(config.filters ?? {}), [name]: filter } }, set, name),
  };
}

/** Toglie un nome da tutti gli step; gli step di Studio rimasti vuoti spariscono. */
function withoutName(pipeline: readonly PipelineStep[], name: string): PipelineStep[] {
  const out: PipelineStep[] = [];
  for (const step of pipeline) {
    if (step.type !== "Filter" || !step.names.includes(name)) {
      out.push(step);
      continue;
    }
    const names = step.names.filter((n) => n !== name);
    if (names.length === 0 && step.description === STUDIO_STEP_DESCRIPTION) continue;
    out.push({ ...step, names });
  }
  return out;
}

/** Elimina un filtro: dalla pipeline e dall'elenco dei filtri. */
export function removeFilter(config: CamillaConfig, name: string): CamillaConfig {
  if (!config.filters || !(name in config.filters)) return config;
  const { [name]: _removed, ...filters } = config.filters;
  return { ...config, filters, pipeline: withoutName(config.pipeline ?? [], name) };
}

/** Step Filter che usano un filtro. */
export function stepsUsing(config: CamillaConfig, name: string): number[] {
  const out: number[] = [];
  (config.pipeline ?? []).forEach((step, i) => {
    if (step.type === "Filter" && step.names.includes(name)) out.push(i);
  });
  return out;
}

export type BypassState = "active" | "bypassed" | "unsupported";

/**
 * CamillaDSP mette in bypass gli step, non i singoli filtri. Un filtro è in bypass se ogni step
 * che lo usa è in bypass (vedi `setNodeBypass`). Restano riconosciuti i bypass delle versioni
 * precedenti: filtro di Studio tolto dal suo step, filtro "parcheggiato" con il promemoria.
 */
export function bypassState(config: CamillaConfig, name: string): BypassState {
  const pipeline = config.pipeline ?? [];
  const steps = stepsUsing(config, name);
  if (steps.length === 0) {
    if (parseStudioName(name) && config.filters?.[name]) return "bypassed";
    if (isParked(config, name)) return "bypassed";
    return "unsupported";
  }
  return steps.every((i) => pipeline[i].bypassed) ? "bypassed" : "active";
}

/** Valore di `bypassed` per due pezzi accesi riuniti: quello che avevano prima della divisione. */
function joinedOff(a: FilterStep["bypassed"], b: FilterStep["bypassed"]): FilterStep["bypassed"] | undefined {
  if (a === true || b === true) return true;
  if (a === false || b === false) return false;
  if (a === undefined || b === undefined) return undefined;
  return null;
}

/**
 * Bypass nativo di un solo filtro (issue #11): ogni step che lo usa con un bypass diverso si
 * divide in `[prima] [filtro] [dopo]`, stessi canali e stesso nome, e solo il pezzo del filtro
 * cambia bypass. Il filtro resta collegato al suo posto; lo spegne CamillaDSP. Ogni taglio si
 * ricorda nella config (pipeline/splits.ts) e poi i pezzi vicini con lo stesso bypass si
 * riuniscono, ma solo lungo un taglio ricordato: riattivando, lo step torna com'era; due step
 * scritti separati dall'utente restano separati.
 */
function splitBypass(config: CamillaConfig, name: string, bypassed: boolean): CamillaConfig {
  const cuts: Cut[] = readCuts(config);
  const pipeline: PipelineStep[] = [];
  for (const step of config.pipeline ?? []) {
    if (step.type !== "Filter" || !step.names.includes(name) || Boolean(step.bypassed) === bypassed) {
      pipeline.push(step);
      continue;
    }
    // pezzi consecutivi: il filtro (anche se compare più volte) e gli altri
    const runs: string[][] = [];
    for (const n of step.names) {
      const last = runs[runs.length - 1];
      if (last && (last[0] === name) === (n === name)) last.push(n);
      else runs.push([n]);
    }
    const pieces: FilterStep[] = runs.map((names) =>
      names[0] === name ? { ...step, names, bypassed: bypassed ? true : null } : { ...step, names },
    );
    for (let i = 0; i + 1 < pieces.length; i++) {
      const cut = cutBetween(pieces[i], pieces[i + 1]);
      if (cut) cuts.push(cut);
    }
    pipeline.push(...pieces);
  }
  const known = new Set(cuts.map((c) => JSON.stringify(c)));
  const merged: PipelineStep[] = [];
  for (const step of pipeline) {
    const prev = merged[merged.length - 1];
    const cut = cutBetween(prev, step);
    if (
      cut &&
      known.has(JSON.stringify(cut)) &&
      prev?.type === "Filter" &&
      step.type === "Filter" &&
      Boolean(prev.bypassed) === Boolean(step.bypassed)
    ) {
      const off = joinedOff(prev.bypassed, step.bypassed);
      const joined: FilterStep = { ...prev, names: [...prev.names, ...step.names], bypassed: off ?? null };
      if (off === undefined) delete joined.bypassed;
      merged[merged.length - 1] = joined;
    } else {
      merged.push(step);
    }
  }
  return withCuts({ ...config, pipeline: merged }, cuts);
}

/** Mette o toglie il bypass a un nodo; null se per quel filtro non è possibile. */
export function setNodeBypass(config: CamillaConfig, name: string, bypassed: boolean): CamillaConfig | null {
  const state = bypassState(config, name);
  if (state === "unsupported") return null;
  if ((state === "bypassed") === bypassed) return config;
  const studio = parseStudioName(name);
  const steps = stepsUsing(config, name);
  // bypass delle versioni precedenti: si riattiva come allora
  if (steps.length === 0) {
    if (studio) return withStudioAppended(config, normalizeChannels(studio.channels), name);
    return unparkFilter(config, name);
  }
  return splitBypass(config, name, bypassed);
}

/**
 * Filtri in bypass (definiti ma fuori dalla pipeline) che riguardano un canale: quelli di Studio
 * (il nome dice i canali) e quelli spenti con il promemoria (che ricorda le uscite).
 */
export function parkedStudioFilters(config: CamillaConfig, channel: number): string[] {
  const out: string[] = [];
  for (const name of Object.keys(config.filters ?? {})) {
    const studio = parseStudioName(name);
    if (studio) {
      if (studio.channels.includes(channel) && stepsUsing(config, name).length === 0) out.push(name);
    } else if (isParked(config, name) && (readMarker(config.filters?.[name])?.outputs ?? []).includes(channel)) {
      out.push(name);
    }
  }
  return out;
}

/** Canali di un filtro in bypass (dal nome per quelli di Studio, dal promemoria per gli altri). */
export function parkedChannels(config: CamillaConfig, name: string): number[] {
  return parseStudioName(name)?.channels ?? readMarker(config.filters?.[name])?.outputs ?? [];
}

// ---------------------------------------------------------------------------
// Confronto tra config
// ---------------------------------------------------------------------------

/**
 * Forma canonica per i confronti: chiavi ordinate, `null`/`undefined` omessi
 * (CamillaDSP restituisce `null` per ogni campo opzionale lasciato vuoto).
 */
export function canonical(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => normalize(v) ?? null);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as object).sort()) {
      const v = normalize((value as Record<string, unknown>)[key]);
      if (v !== null && v !== undefined) out[key] = v;
    }
    return out;
  }
  return value;
}

export function sameConfig(a: CamillaConfig | null, b: CamillaConfig | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return canonical(a) === canonical(b);
}

export type UpdatePlan =
  | { kind: "none" }
  /** Sono cambiati solo i parametri di questi filtri: aggiornamento leggero, un filtro alla volta. */
  | { kind: "params"; filters: string[] }
  /** Cambio strutturale: va inviata la config intera. */
  | { kind: "full" };

/** Filtri i cui parametri si possono cambiare al volo senza ricostruire la pipeline. */
const LIVE_PARAMETER_TYPES = new Set(["Biquad", "BiquadCombo", "Gain", "Delay"]);

/** Come portare CamillaDSP da `prev` a `next` con il minor disturbo possibile. */
export function planUpdate(prev: CamillaConfig, next: CamillaConfig): UpdatePlan {
  if (prev === next) return { kind: "none" };
  const skeleton = (config: CamillaConfig) => {
    const filters: Record<string, unknown> = {};
    for (const [name, filter] of Object.entries(config.filters ?? {})) {
      filters[name] = { ...filter, parameters: null };
    }
    return canonical({ ...config, filters });
  };
  if (skeleton(prev) !== skeleton(next)) return { kind: "full" };
  const changed: string[] = [];
  for (const [name, filter] of Object.entries(next.filters ?? {})) {
    const before = prev.filters?.[name];
    if (!before || canonical(before.parameters) === canonical(filter.parameters)) continue;
    if (!LIVE_PARAMETER_TYPES.has(filter.type)) return { kind: "full" };
    changed.push(name);
  }
  return changed.length === 0 ? { kind: "none" } : { kind: "params", filters: changed };
}
