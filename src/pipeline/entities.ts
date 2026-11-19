// Camilla Studio - entità della Pipeline (issue #8).
//
// Un'entità è uno step Filter di CamillaDSP, niente di più:
//   nome = `description`, collegamenti = `channels`, contenuto = `names`, acceso/spento = `bypassed`.
// Nulla si salva fuori dalla config. I sotto-gruppi dentro un'entità (Crossover + EQ, Ritardo e
// guadagno, ...) si calcolano ogni volta con la stessa regola dei blocchi raggruppati.

import type { CamillaConfig, FilterStep, PipelineStep } from "../types/camilla.ts";
import { channelKey, groupKind, groupMembers, groupPipeline } from "./groups.ts";
import type { FilterCategory, FilterGroup, GroupMember } from "./groups.ts";

const isFilterStep = (s: PipelineStep | undefined): s is FilterStep => s?.type === "Filter";

function filterStepAt(config: CamillaConfig, index: number): FilterStep | null {
  const step = config.pipeline?.[index];
  return isFilterStep(step) ? step : null;
}

// ---------------------------------------------------------------------------
// Nome
// ---------------------------------------------------------------------------

/** Nome dell'entità: la `description` dello step, senza spazi ai lati ("" se manca). */
export function stepName(step: PipelineStep | undefined): string {
  return typeof step?.description === "string" ? step.description.trim() : "";
}

/** Imposta il nome di uno step Filter; vuoto = nessun nome (`description: null`). */
export function setStepName(config: CamillaConfig, index: number, name: string): CamillaConfig {
  const step = filterStepAt(config, index);
  if (!step) return config;
  const next = name.trim() === "" ? null : name.trim();
  if ((step.description ?? null) === next) return config;
  return { ...config, pipeline: (config.pipeline ?? []).map((s, i) => (i === index ? { ...step, description: next } : s)) };
}

// ---------------------------------------------------------------------------
// Sotto-gruppi di un'entità
// ---------------------------------------------------------------------------

/** I filtri di uno step Filter divisi in sotto-gruppi per tipo, in ordine di catena. */
export function entityGroups(config: CamillaConfig, index: number, separated: ReadonlySet<string> = new Set()): FilterGroup[] {
  const step = filterStepAt(config, index);
  if (!step) return [];
  const members: GroupMember[] = step.names.map((name, position) => ({ step: index, position, name }));
  return groupMembers(config, members, separated);
}

/**
 * Categoria dell'entità per il colore: quella dei suoi sotto-gruppi se sono tutti dello stesso
 * tipo (Crossover ed EQ contano come uno), "mixed" se sono diversi, null se è vuota.
 */
export function entityCategory(config: CamillaConfig, index: number): FilterCategory | "mixed" | null {
  const groups = entityGroups(config, index);
  if (groups.length === 0) return null;
  const kinds = new Set(groups.map((g) => groupKind(g.category)));
  if (kinds.size > 1) return "mixed";
  return groups.some((g) => g.category === "eq") ? "eq" : groups[0].category;
}

// ---------------------------------------------------------------------------
// Unisci in un'entità
// ---------------------------------------------------------------------------

/**
 * Gli step da `start` a `end` (compresi) si possono unire se sono tutti Filter, consecutivi,
 * con gli stessi canali e lo stesso bypass: l'elaborazione resta identica.
 */
export function canMergeSteps(config: CamillaConfig, start: number, end: number): boolean {
  const pipeline = config.pipeline ?? [];
  if (start < 0 || end >= pipeline.length || end <= start) return false;
  const first = pipeline[start];
  if (!isFilterStep(first)) return false;
  const key = channelKey(first);
  const bypassed = first.bypassed === true;
  for (let i = start + 1; i <= end; i++) {
    const s = pipeline[i];
    if (!isFilterStep(s) || channelKey(s) !== key || (s.bypassed === true) !== bypassed) return false;
  }
  return true;
}

/**
 * Unisce gli step da `start` a `end` in uno solo: filtri in fila nello stesso ordine, canali e
 * bypass del primo, nome = il primo nome presente (o `name` se indicato). Config invariata se
 * gli step non si possono unire.
 */
export function mergeSteps(config: CamillaConfig, start: number, end: number, name?: string): CamillaConfig {
  if (!canMergeSteps(config, start, end)) return config;
  const pipeline = config.pipeline ?? [];
  const steps = pipeline.slice(start, end + 1) as FilterStep[];
  const first = steps[0];
  const given = name?.trim();
  const description = given ? given : (steps.map((s) => stepName(s)).find((n) => n !== "") ?? null);
  const merged: FilterStep = {
    ...first,
    channels: first.channels == null ? first.channels : [...new Set(first.channels)].sort((a, b) => a - b),
    names: steps.flatMap((s) => s.names),
    description,
  };
  return { ...config, pipeline: [...pipeline.slice(0, start), merged, ...pipeline.slice(end + 1)] };
}

/** Le corse di più step Filter che si possono unire (le stesse dei blocchi raggruppati). */
export function mergeableRuns(config: CamillaConfig): Array<{ start: number; end: number }> {
  return groupPipeline(config)
    .flatMap((u) => (u.kind === "run" && u.run.end > u.run.start ? [{ start: u.run.start, end: u.run.end }] : []));
}

/** Unisce tutte le corse unibili in una sola nuova config (un solo Annulla). */
export function mergeAllRuns(config: CamillaConfig): CamillaConfig {
  // dall'ultima alla prima: gli indici delle corse precedenti non cambiano
  return mergeableRuns(config)
    .reverse()
    .reduce((cfg, run) => mergeSteps(cfg, run.start, run.end), config);
}

// ---------------------------------------------------------------------------
// Elaborazione per canale (per verificare che le modifiche non cambino il suono)
// ---------------------------------------------------------------------------

/**
 * Per ogni canale, la sequenza degli step che lo toccano: filtri Filter (per nome) e, come
 * marcatori, mixer e processori, che cambiano canali o elaborano tutto insieme. Gli step in
 * bypass non contano. `channels` = numero di canali da considerare.
 */
export function processingPerChannel(config: CamillaConfig, channels: number): string[][] {
  const out: string[][] = Array.from({ length: channels }, () => []);
  for (const step of config.pipeline ?? []) {
    if (step.bypassed === true) continue;
    if (step.type === "Filter") {
      const targets = step.channels == null ? out.map((_, i) => i) : step.channels;
      for (const ch of new Set(targets)) if (ch >= 0 && ch < channels) out[ch].push(...step.names);
    } else {
      const marker = `[${step.type}:${step.name}]`;
      for (const list of out) list.push(marker);
    }
  }
  return out;
}
