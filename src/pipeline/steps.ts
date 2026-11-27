// Camilla Studio - piccoli aiuti sugli step della pipeline, usati ovunque.
// Nessuna dipendenza oltre ai tipi: si importa da qualunque modulo senza cicli.

import type { CamillaConfig, FilterStep, PipelineStep } from "../types/camilla.ts";

export const isFilterStep = (s: PipelineStep | undefined): s is FilterStep => s?.type === "Filter";

/** Lo step Filter all'indice `index`, o null. */
export function filterStepAt(config: CamillaConfig, index: number): FilterStep | null {
  const step = config.pipeline?.[index];
  return isFilterStep(step) ? step : null;
}

/** Indici degli step Filter che usano il filtro `name`. */
export function stepsUsing(config: CamillaConfig, name: string): number[] {
  return (config.pipeline ?? []).flatMap((s, i) => (isFilterStep(s) && s.names.includes(name) ? [i] : []));
}

/** Insieme di canali normalizzato: senza doppioni, in ordine crescente. */
export function normalizeChannels(channels: readonly number[]): number[] {
  return [...new Set(channels)].sort((a, b) => a - b);
}

/** Chiave dei canali di uno step ("*" = tutti): uguale se elaborano gli stessi canali. */
export function channelKey(step: { channels?: readonly number[] | null }): string {
  return step.channels == null ? "*" : normalizeChannels(step.channels).join(",");
}

/** Nome dell'entità: la `description` dello step, senza spazi ai lati ("" se manca). */
export function stepName(step: PipelineStep | undefined): string {
  return typeof step?.description === "string" ? step.description.trim() : "";
}
