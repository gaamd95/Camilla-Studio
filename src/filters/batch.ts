// Camilla Studio - azioni su più filtri insieme (pagina Filtri, issue #8; prima #3).
//
// Funzioni pure: ognuna restituisce una sola nuova config (un solo Annulla) e lascia
// invariata quella di partenza. L'ordine dei filtri è sempre quello della selezione.

import type { CamillaConfig, Filter, PipelineStep } from "../types/camilla.ts";
import { channelCounts, stepChannels } from "../eq/chain.ts";
import { STUDIO_STEP_DESCRIPTION } from "../eq/edit.ts";
import { addFilterStep, addFilterToStep, deleteFilterEverywhere, duplicateFilter, uniqueName } from "../pipeline/edit.ts";
import { setStepName } from "../pipeline/entities.ts";
import { normalizeChannels } from "../pipeline/steps.ts";
import type { PaletteEntry } from "./catalog.ts";

const known = (config: CamillaConfig, names: readonly string[]) => names.filter((n) => config.filters?.[n]);
const taken = (config: CamillaConfig) => ({ ...config.filters, ...config.processors });

// ---------------------------------------------------------------------------
// Nuovo filtro, entità, aggiunta
// ---------------------------------------------------------------------------

/** Nuovo filtro dal catalogo della palette (solo voci di tipo filtro), con un nome libero. */
export function createFilter(config: CamillaConfig, entry: PaletteEntry, name?: string): { config: CamillaConfig; name: string } | null {
  if (entry.create.target !== "filter") return null;
  const wanted = name?.trim();
  const finalName = wanted && !(wanted in taken(config)) ? wanted : uniqueName(taken(config), wanted || entry.baseName);
  const filter = { type: entry.create.type, description: null, parameters: structuredClone(entry.create.parameters) } as unknown as Filter;
  return { name: finalName, config: { ...config, filters: { ...config.filters, [finalName]: filter } } };
}

/**
 * Nuova entità (step Filter) con i filtri indicati, sui canali indicati (`null` = tutti),
 * alla posizione `at` della pipeline (in coda se manca). Config invariata se non ci sono
 * filtri validi o i canali sono un insieme vuoto.
 */
export function createEntity(
  config: CamillaConfig,
  names: readonly string[],
  channels: readonly number[] | null,
  name: string,
  at?: number,
): CamillaConfig {
  const valid = known(config, names);
  if (valid.length === 0 || (channels !== null && channels.length === 0)) return config;
  const index = at ?? (config.pipeline ?? []).length;
  const added = addFilterStep(config, channels, valid, index);
  return setStepName(added, index, name);
}

/** Aggiunge i filtri in coda a un'entità; quelli che contiene già vengono saltati. */
export function addFiltersToEntity(config: CamillaConfig, index: number, names: readonly string[]): CamillaConfig {
  return known(config, names).reduce((cfg, n) => addFilterToStep(cfg, index, n), config);
}

// ---------------------------------------------------------------------------
// Duplica, elimina
// ---------------------------------------------------------------------------

/** Copie indipendenti (`<nome>_copia`), non messe in nessuna entità. */
export function duplicateFilters(config: CamillaConfig, names: readonly string[]): { config: CamillaConfig; names: string[] } {
  const out: string[] = [];
  let cfg = config;
  for (const n of known(config, names)) {
    const dup = duplicateFilter(cfg, n);
    if (!dup) continue;
    cfg = dup.config;
    out.push(dup.name);
  }
  return { config: cfg, names: out };
}

/** Elimina i filtri dalle definizioni e da ogni entità (le entità rimaste vuote spariscono). */
export function deleteFilters(config: CamillaConfig, names: readonly string[]): CamillaConfig {
  return known(config, names).reduce(deleteFilterEverywhere, config);
}

// ---------------------------------------------------------------------------
// Scollega da un solo canale
// ---------------------------------------------------------------------------

/**
 * Toglie il filtro da un'uscita sola, lasciandolo sulle altre. Riguarda gli step Filter dopo
 * l'ultimo mixer (lì i canali sono le uscite). Uno step su più canali applica tutti i suoi filtri
 * a tutti i canali, quindi si divide: i filtri prima (tutti i canali), il filtro (solo gli altri
 * canali), i filtri dopo (tutti i canali); l'ordine di ogni canale non cambia, tranne il filtro
 * tolto. Null se il filtro non agisce su quell'uscita in nessuno step di questo tipo.
 */
export function unlinkFromOutput(config: CamillaConfig, name: string, output: number): CamillaConfig | null {
  const pipeline = config.pipeline ?? [];
  const lastMixer = pipeline.map((s) => s.type).lastIndexOf("Mixer");
  const counts = channelCounts(config);
  let changed = false;
  const next: PipelineStep[] = [];
  pipeline.forEach((s, i) => {
    if (s.type !== "Filter" || i < lastMixer || !s.names.includes(name)) {
      next.push(s);
      return;
    }
    const chans = [...new Set(stepChannels(s, counts[i]))].sort((a, b) => a - b);
    if (!chans.includes(output)) {
      next.push(s);
      return;
    }
    changed = true;
    const rest = chans.filter((c) => c !== output);
    if (rest.length === 0) {
      const names = s.names.filter((n) => n !== name);
      if (names.length > 0) next.push({ ...s, names });
      return;
    }
    const pos = s.names.indexOf(name);
    const before = s.names.slice(0, pos);
    const after = s.names.slice(pos + 1).filter((n) => n !== name);
    if (before.length > 0) next.push({ ...s, names: before });
    const piece: PipelineStep = { ...s, channels: rest, names: [name] };
    // non è lo step dell'EQ per questi canali: senza la sua descrizione Studio non ci aggiunge nodi
    if (piece.type === "Filter" && piece.description === STUDIO_STEP_DESCRIPTION) delete piece.description;
    next.push(piece);
    if (after.length > 0) next.push({ ...s, names: after });
  });
  return changed ? { ...config, pipeline: next } : null;
}

/** Per la conferma: dove è usato ciascun filtro (indici degli step Filter). */
export function usageOf(config: CamillaConfig, names: readonly string[]): Array<{ name: string; steps: number[] }> {
  return names.map((name) => ({
    name,
    steps: (config.pipeline ?? []).flatMap((s, i) => (s.type === "Filter" && s.names.includes(name) ? [i] : [])),
  }));
}

// ---------------------------------------------------------------------------
// Copia su altri canali
// ---------------------------------------------------------------------------

/**
 * Sigla di un canale per i nomi delle copie: "Front R" -> "FR", "Sub" -> "Sub", "Out 3" -> "O3",
 * senza spazi né caratteri strani. Se l'etichetta non dà niente: "Ch<n>".
 */
export function channelTag(label: string, index: number): string {
  const words = label
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== "");
  if (words.length === 0) return `Ch${index + 1}`;
  if (words.length === 1) return words[0];
  return words.map((w) => (/^\d+$/.test(w) ? w : w[0].toUpperCase())).join("");
}

/**
 * Nome della copia per un canale: si sostituisce il primo pezzo prima di "_" con la sigla
 * del canale (`L_63` -> `FR_63`), altrimenti si mette la sigla davanti (`bass` -> `Sub_bass`).
 */
export function copyName(source: string, tag: string): string {
  const cut = source.indexOf("_");
  return cut > 0 ? `${tag}${source.slice(cut)}` : `${tag}_${source}`;
}

export type CopyMode = "independent" | "linked";

/** Dove vanno le copie: una nuova entità per canale, o in coda a un'entità esistente. */
export type CopyTarget = { kind: "new"; name?: (channelLabel: string) => string } | { kind: "entity"; index: number };

export interface CopyResult {
  config: CamillaConfig;
  /** Nomi creati (solo copie indipendenti), per canale. */
  created: Record<number, string[]>;
  /** Filtri FIR copiati che usano ancora lo stesso file dei coefficienti dell'originale. */
  sharedFir: string[];
}

/**
 * Copia i filtri `names` sui canali `channels`.
 * - `independent`: per ogni canale una copia di ogni filtro con nome nuovo (sigla del canale);
 *   con `kind: "new"` nasce un'entità per canale con le sue copie.
 * - `linked`: stessi filtri (stesse definizioni: cambiarne uno cambia tutti); con `kind: "new"`
 *   nasce una sola entità su tutti quei canali.
 * Con `kind: "entity"` tutto finisce in coda all'entità indicata.
 */
export function copyToChannels(
  config: CamillaConfig,
  names: readonly string[],
  channels: readonly number[],
  labels: (i: number) => string,
  mode: CopyMode,
  target: CopyTarget,
): CopyResult {
  const valid = known(config, names);
  const chans = normalizeChannels(channels);
  const empty: CopyResult = { config, created: {}, sharedFir: [] };
  if (valid.length === 0 || chans.length === 0) return empty;
  const entityName = (ch: number) => (target.kind === "new" && target.name ? target.name(labels(ch)) : labels(ch));

  if (mode === "linked") {
    if (target.kind === "entity") return { ...empty, config: addFiltersToEntity(config, target.index, valid) };
    const name = chans.length === 1 ? entityName(chans[0]) : chans.map(labels).join(" + ");
    return { ...empty, config: createEntity(config, valid, chans, name) };
  }

  let cfg = config;
  const created: Record<number, string[]> = {};
  const sharedFir = new Set<string>();
  for (const ch of chans) {
    const tag = channelTag(labels(ch), ch);
    const copies: string[] = [];
    for (const src of valid) {
      const filter = cfg.filters![src];
      const copy = uniqueName(taken(cfg), copyName(src, tag));
      cfg = { ...cfg, filters: { ...cfg.filters, [copy]: structuredClone(filter) } };
      copies.push(copy);
      if (filter.type === "Conv" && (filter.parameters as { type?: string }).type !== "Values") sharedFir.add(copy);
    }
    created[ch] = copies;
    cfg = target.kind === "entity" ? addFiltersToEntity(cfg, target.index, copies) : createEntity(cfg, copies, [ch], entityName(ch));
  }
  return { config: cfg, created, sharedFir: [...sharedFir] };
}
