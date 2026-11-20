// Camilla Studio - bypass di un singolo filtro dentro uno step con più filtri (un'entità).
//
// CamillaDSP mette in bypass solo gli step interi. Per spegnere un solo filtro, Studio lo toglie
// dagli step che lo usano e scrive nella sua `description` un promemoria (dove stava: canali,
// nome dell'entità, filtri prima e dopo). Il filtro resta definito: per CamillaDSP e CamillaGUI è
// solo "non usato". Il promemoria sta nella config, quindi Annulla, salvataggio e altri PC lo
// conservano. Riattivando, il filtro torna al suo posto e la description originale torna com'era.

import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../types/camilla.ts";
import { filterOutputs } from "../eq/chain.ts";

export const BYPASS_PREFIX = "studio-bypass:";

interface Location {
  /** Canali dello step (null = tutti). */
  channels: number[] | null;
  /** Nome dell'entità (description dello step), se c'era. */
  entity: string | null;
  /** Filtro subito prima e subito dopo nello step (per tornare al posto giusto). */
  before: string | null;
  after: string | null;
  /** Posizione dello step nella pipeline, per ricrearlo se non c'è più. */
  step: number;
}

export interface BypassMarker {
  v: 1;
  locations: Location[];
  /** Uscite su cui agiva (per mostrarlo in bypass nella pagina EQ di quei canali). */
  outputs: number[];
  /** Description originale del filtro. */
  description: string | null;
  /** Il campo description c'era (anche null): per rimettere la config identica. */
  hadDescription?: boolean;
}

const isFilterStep = (s: PipelineStep | undefined): s is FilterStep => s?.type === "Filter";
const channelKey = (c: readonly number[] | null | undefined) => (c == null ? "*" : [...new Set(c)].sort((a, b) => a - b).join(","));
const stepTitle = (s: FilterStep) => (typeof s.description === "string" && s.description.trim() !== "" ? s.description.trim() : null);

/** Promemoria del bypass scritto nella description del filtro, o null. */
export function readMarker(filter: Filter | undefined): BypassMarker | null {
  const d = filter?.description;
  if (typeof d !== "string" || !d.startsWith(BYPASS_PREFIX)) return null;
  try {
    const m = JSON.parse(d.slice(BYPASS_PREFIX.length)) as BypassMarker;
    return m && m.v === 1 && Array.isArray(m.locations) ? m : null;
  } catch {
    return null;
  }
}

const usedIn = (config: CamillaConfig, name: string) =>
  (config.pipeline ?? []).flatMap((s, i) => (isFilterStep(s) && s.names.includes(name) ? [i] : []));

/** Filtro spento con il promemoria (e non usato da nessuno step). */
export function isParked(config: CamillaConfig, name: string): boolean {
  return readMarker(config.filters?.[name]) !== null && usedIn(config, name).length === 0;
}

/** Tutti i filtri spenti con il promemoria. */
export function parkedFilters(config: CamillaConfig): string[] {
  return Object.keys(config.filters ?? {}).filter((n) => isParked(config, n));
}

/**
 * Spegne il filtro: lo toglie da ogni step che lo usa e scrive il promemoria. Uno step che resta
 * vuoto sparisce (il promemoria lo ricrea). Null se il filtro non è usato o non esiste.
 */
export function parkFilter(config: CamillaConfig, name: string): CamillaConfig | null {
  const filter = config.filters?.[name];
  const steps = usedIn(config, name);
  if (!filter || steps.length === 0) return null;
  const pipeline = config.pipeline ?? [];
  const locations: Location[] = steps.map((i) => {
    const s = pipeline[i] as FilterStep;
    const pos = s.names.indexOf(name);
    return {
      channels: s.channels == null ? null : [...new Set(s.channels)].sort((a, b) => a - b),
      entity: stepTitle(s),
      before: pos > 0 ? s.names[pos - 1] : null,
      after: pos < s.names.length - 1 ? s.names[pos + 1] : null,
      step: i,
    };
  });
  const marker: BypassMarker = {
    v: 1,
    locations,
    outputs: filterOutputs(config, name),
    description: filter.description ?? null,
    hadDescription: "description" in filter,
  };
  const nextPipeline = pipeline.flatMap((s): PipelineStep[] => {
    if (!isFilterStep(s) || !s.names.includes(name)) return [s];
    const names = s.names.filter((n) => n !== name);
    return names.length > 0 ? [{ ...s, names }] : [];
  });
  return {
    ...config,
    filters: { ...config.filters, [name]: { ...filter, description: BYPASS_PREFIX + JSON.stringify(marker) } },
    pipeline: nextPipeline,
  };
}

/** Lo step in cui il filtro tornerebbe per una posizione del promemoria (-1 = va ricreato). */
export function targetStep(config: CamillaConfig, loc: Location): number {
  const pipeline = config.pipeline ?? [];
  const key = channelKey(loc.channels);
  const candidates = pipeline.flatMap((s, i) => (isFilterStep(s) && channelKey(s.channels) === key ? [i] : []));
  const score = (i: number) => {
    const s = pipeline[i] as FilterStep;
    let p = 0;
    if (loc.entity !== null && stepTitle(s) === loc.entity) p += 4;
    if (loc.before !== null && s.names.includes(loc.before)) p += 2;
    if (loc.after !== null && s.names.includes(loc.after)) p += 2;
    return p;
  };
  let best = -1;
  let bestScore = 0;
  for (const i of candidates) {
    const sc = score(i);
    if (sc > bestScore) {
      best = i;
      bestScore = sc;
    }
  }
  return best;
}

/** Riaccende il filtro: torna al suo posto in ogni step del promemoria. Null se non è spento così. */
export function unparkFilter(config: CamillaConfig, name: string): CamillaConfig | null {
  const filter = config.filters?.[name];
  const marker = readMarker(filter);
  if (!filter || !marker) return null;
  let pipeline = [...(config.pipeline ?? [])];
  // dall'ultima posizione alla prima: gli step ricreati non spostano quelli ancora da trattare
  for (const loc of [...marker.locations].sort((a, b) => b.step - a.step)) {
    const cfg = { ...config, pipeline };
    const target = targetStep(cfg, loc);
    if (target >= 0) {
      const s = pipeline[target] as FilterStep;
      if (s.names.includes(name)) continue;
      const names = [...s.names];
      const afterBefore = loc.before !== null ? names.indexOf(loc.before) : -1;
      const beforeAfter = loc.after !== null ? names.indexOf(loc.after) : -1;
      const at = afterBefore >= 0 ? afterBefore + 1 : beforeAfter >= 0 ? beforeAfter : names.length;
      names.splice(at, 0, name);
      pipeline[target] = { ...s, names };
    } else {
      const step: FilterStep = { type: "Filter", channels: loc.channels, names: [name], description: loc.entity, bypassed: false };
      pipeline = [...pipeline.slice(0, Math.min(loc.step, pipeline.length)), step, ...pipeline.slice(Math.min(loc.step, pipeline.length))];
    }
  }
  // description originale: se il campo non c'era, sparisce di nuovo (config identica a prima)
  const { description: _marker, ...rest } = filter;
  const keep = marker.hadDescription ?? marker.description !== null;
  const restored = (keep ? { ...rest, description: marker.description } : rest) as Filter;
  return { ...config, filters: { ...config.filters, [name]: restored }, pipeline };
}

/** Filtri spenti che tornerebbero nello step `index` (per mostrarli nella sua scheda). */
export function parkedInStep(config: CamillaConfig, index: number): string[] {
  return parkedFilters(config).filter((n) => readMarker(config.filters?.[n])!.locations.some((loc) => targetStep(config, loc) === index));
}
