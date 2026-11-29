// Camilla Studio - entità della Pipeline (issue #8).
//
// Un'entità è uno step Filter di CamillaDSP, niente di più:
//   nome = `description`, collegamenti = `channels`, contenuto = `names`, acceso/spento = `bypassed`.
// Nulla si salva fuori dalla config. I sotto-gruppi dentro un'entità (Crossover + EQ, Ritardo e
// guadagno, ...) si calcolano ogni volta con la stessa regola dei blocchi raggruppati.

import type { CamillaConfig, FilterStep } from "../types/camilla.ts";
import { deleteStep, setStepBypass, setStepChannels } from "./edit.ts";
import { cutBetween, cutSet, isCutAt, pruneCuts, readCuts, withCuts } from "./splits.ts";
import { groupKind, groupMembers, groupPipeline } from "./groups.ts";
import type { FilterCategory, FilterGroup, GroupMember } from "./groups.ts";
import { channelKey, filterStepAt, isFilterStep, normalizeChannels, stepName } from "./steps.ts";

// ---------------------------------------------------------------------------
// Nome
// ---------------------------------------------------------------------------

export { stepName };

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
    channels: first.channels == null ? first.channels : normalizeChannels(first.channels),
    names: steps.flatMap((s) => s.names),
    description,
  };
  return { ...config, pipeline: [...pipeline.slice(0, start), merged, ...pipeline.slice(end + 1)] };
}

/**
 * Le corse di più step Filter che si possono unire (le stesse dei blocchi raggruppati). Una corsa
 * con dei pezzi in bypass (issue #15) no: unirla cambierebbe il suono.
 */
export function mergeableRuns(config: CamillaConfig): Array<{ start: number; end: number }> {
  return groupPipeline(config).flatMap((u) =>
    u.kind === "run" && u.run.end > u.run.start && canMergeSteps(config, u.run.start, u.run.end) ? [{ start: u.run.start, end: u.run.end }] : [],
  );
}

/** La corsa da `start` a `end` è un'entità sola, divisa in pezzi dal bypass di qualche filtro. */
export function isSplitEntity(config: CamillaConfig, start: number, end: number): boolean {
  const span = entitySpan(config, start);
  return end > start && span.length === end - start + 1 && span[0] === start;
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

// ---------------------------------------------------------------------------
// Entità divisa dal bypass di un solo filtro (issue #11)
// ---------------------------------------------------------------------------

/**
 * Gli step che formano la stessa entità di `index`: i pezzi di uno step diviso dal bypass di un
 * filtro in mezzo (`[prima] [filtro, in bypass] [dopo]`), uniti dai tagli ricordati nella config
 * (pipeline/splits.ts). Gli step scritti separati restano entità distinte. Vuoto se `index` non è
 * uno step Filter.
 */
export function entitySpan(config: CamillaConfig, index: number): number[] {
  const pipeline = config.pipeline ?? [];
  if (!isFilterStep(pipeline[index])) return [];
  const cuts = cutSet(config);
  let start = index;
  while (start > 0 && isCutAt(config, cuts, start - 1)) start--;
  let end = index;
  while (end < pipeline.length - 1 && isCutAt(config, cuts, end)) end++;
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

/** Gli step dell'entità: più di uno se un filtro in mezzo è in bypass (issue #11). */
export function entityStepsOf(config: CamillaConfig, step: number): number[] {
  const span = entitySpan(config, step);
  return span.length > 0 ? span : [step];
}

/** L'entità è in bypass: tutti i suoi pezzi lo sono. */
export function entityBypassed(config: CamillaConfig, step: number): boolean {
  return entityStepsOf(config, step).every((i) => config.pipeline?.[i]?.bypassed === true);
}

/**
 * Applica nome, canali e bypass in una sola modifica (un solo Annulla), a tutti i pezzi
 * dell'entità. Il bypass si tocca solo se cambia: allora i pezzi tornano un solo step.
 */
export function applyEntityEdits(
  config: CamillaConfig,
  step: number,
  edits: { name: string; channels: number[] | null; bypassed: boolean },
): CamillaConfig {
  const steps = entityStepsOf(config, step);
  const wasBypassed = entityBypassed(config, step);
  let next = config;
  for (const i of steps) {
    next = setStepName(next, i, edits.name);
    next = setStepChannels(next, i, edits.channels);
  }
  // nome e canali nuovi: i tagli tra i pezzi si riscrivono, così l'entità resta una
  const renamed = next;
  const cuts = steps.slice(0, -1).flatMap((i) => {
    const cut = cutBetween(renamed.pipeline?.[i], renamed.pipeline?.[i + 1]);
    return cut ? [cut] : [];
  });
  next = withCuts(next, [...readCuts(next), ...cuts]);
  if (edits.bypassed === wasBypassed) return next;
  if (steps.length === 1) return setStepBypass(next, steps[0], edits.bypassed);
  const pipeline = [...(next.pipeline ?? [])];
  const pieces = steps.map((i) => pipeline[i] as FilterStep);
  const whole: FilterStep = { ...pieces[0], names: pieces.flatMap((p) => p.names), bypassed: edits.bypassed };
  pipeline.splice(steps[0], steps.length, whole);
  return pruneCuts({ ...next, pipeline });
}

/** Toglie dalla pipeline tutti i pezzi dell'entità. */
export function deleteEntity(config: CamillaConfig, step: number): CamillaConfig {
  return pruneCuts([...entityStepsOf(config, step)].reverse().reduce((c, i) => deleteStep(c, i), config));
}
