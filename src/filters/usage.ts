// Camilla Studio - inventario dei filtri: dove è usato ogni filtro definito.
// Funzioni pure, condivise dal pannello Filtri della Pipeline (lista e grafo).

import type { CamillaConfig, FilterStep } from "../types/camilla.ts";
import { filterOutputs } from "../eq/chain.ts";
import { parseStudioName } from "../eq/edit.ts";
import { stepsUsing } from "../pipeline/steps.ts";
import { isParked } from "./bypass.ts";
import { addFilterToStep, deleteFilterEverywhere, removeFilterFromStep } from "../pipeline/edit.ts";

/**
 * - `used`: almeno uno step Filter lo nomina;
 * - `parked`: filtro in bypass (definito ma tolto dal suo step apposta: di Studio o con promemoria);
 * - `unused`: definito ma non nominato da nessuno step.
 */
export type FilterState = "used" | "parked" | "unused";

export interface FilterEntry {
  name: string;
  type: string;
  /** Indici degli step Filter che lo nominano. */
  steps: number[];
  /** Uscite attraversate (vuoto se non è nella pipeline o se lo step non arriva a un'uscita). */
  outputs: number[];
  state: FilterState;
}

export function filterState(config: CamillaConfig, name: string): FilterState {
  if (stepsUsing(config, name).length > 0) return "used";
  return parseStudioName(name) || isParked(config, name) ? "parked" : "unused";
}

/** Tutti i filtri definiti, in ordine alfabetico. */
export function filterInventory(config: CamillaConfig): FilterEntry[] {
  return Object.entries(config.filters ?? {})
    .map(([name, filter]) => {
      const steps = stepsUsing(config, name);
      return {
        name,
        type: filter.type,
        steps,
        outputs: steps.length > 0 ? filterOutputs(config, name) : [],
        state: filterState(config, name),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Nomi dei filtri non usati (i filtri di Studio in bypass non contano). */
export function unusedFilters(config: CamillaConfig): string[] {
  return filterInventory(config)
    .filter((f) => f.state === "unused")
    .map((f) => f.name);
}

/** Elimina dalla config tutti i filtri non usati; i filtri di Studio in bypass restano. */
export function deleteUnusedFilters(config: CamillaConfig): CamillaConfig {
  return unusedFilters(config).reduce(deleteFilterEverywhere, config);
}

/** Step Filter in cui si può aggiungere il filtro (quelli che non lo contengono già). */
export function stepsAccepting(config: CamillaConfig, name: string): number[] {
  const out: number[] = [];
  (config.pipeline ?? []).forEach((step, i) => {
    if (step.type === "Filter" && !step.names.includes(name)) out.push(i);
  });
  return out;
}

/**
 * Sposta un filtro dallo step `from` in coda allo step `to` (o alla posizione `at`),
 * in una sola modifica. Lo step di partenza resta anche se si svuota.
 * Restituisce la stessa config se lo spostamento non è possibile.
 */
export function moveFilterBetweenSteps(
  config: CamillaConfig,
  from: number,
  to: number,
  name: string,
  at?: number,
): CamillaConfig {
  const pipeline = config.pipeline ?? [];
  const src = pipeline[from];
  const dst = pipeline[to];
  if (from === to || src?.type !== "Filter" || dst?.type !== "Filter") return config;
  if (!(src as FilterStep).names.includes(name) || (dst as FilterStep).names.includes(name)) return config;
  return addFilterToStep(removeFilterFromStep(config, from, name), to, name, at);
}
