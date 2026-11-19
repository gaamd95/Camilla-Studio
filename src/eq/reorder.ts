// Camilla Studio - ordine dei filtri dalla tabella dell'EQ (trascinando le righe).
//
// Un filtro si sposta solo tra step che agiscono sugli stessi canali (e con lo
// stesso bypass): così cambia l'ordine ma non quali uscite elabora. Se lo step
// di partenza resta vuoto, sparisce. Tutto in una nuova config: un solo Annulla.

import { addFilterToStep, moveFilterInStep, removeFilterFromStep } from "../pipeline/edit.ts";
import type { CamillaConfig, FilterStep } from "../types/camilla.ts";

export interface FilterSlot {
  step: number;
  name: string;
}

/** Dall'id di un elemento della catena (`<step>:<nome>`) allo step e al nome. */
export function slotFromItemId(id: string | null): FilterSlot | null {
  if (!id) return null;
  const at = id.indexOf(":");
  const step = Number(id.slice(0, at));
  if (at < 1 || !Number.isInteger(step)) return null;
  return { step, name: id.slice(at + 1) };
}

function filterStep(config: CamillaConfig, index: number): FilterStep | null {
  const step = config.pipeline?.[index];
  return step?.type === "Filter" ? (step as FilterStep) : null;
}

const channelKey = (step: FilterStep): string =>
  step.channels == null ? "*" : [...new Set(step.channels)].sort((a, b) => a - b).join(",");

/** Si può mettere il filtro `from` accanto a `to` senza cambiare i canali che elabora? */
export function canReorder(config: CamillaConfig, from: FilterSlot, to: FilterSlot): boolean {
  const a = filterStep(config, from.step);
  const b = filterStep(config, to.step);
  if (!a || !b || !a.names.includes(from.name) || !b.names.includes(to.name)) return false;
  if (from.step === to.step) return from.name !== to.name;
  return channelKey(a) === channelKey(b) && (a.bypassed === true) === (b.bypassed === true) && !b.names.includes(from.name);
}

/** Sposta `from` subito prima (o dopo, con `after`) di `to`. Se non si può, la config resta quella. */
export function reorderFilter(config: CamillaConfig, from: FilterSlot, to: FilterSlot, after: boolean): CamillaConfig {
  if (!canReorder(config, from, to)) return config;
  if (from.step === to.step) {
    const names = filterStep(config, from.step)!.names;
    const fi = names.indexOf(from.name);
    let dest = names.indexOf(to.name) + (after ? 1 : 0);
    if (fi < dest) dest -= 1;
    return fi === dest ? config : moveFilterInStep(config, from.step, fi, dest);
  }
  const at = filterStep(config, to.step)!.names.indexOf(to.name) + (after ? 1 : 0);
  let next = removeFilterFromStep(addFilterToStep(config, to.step, from.name, at), from.step, from.name);
  const left = filterStep(next, from.step);
  if (left && left.names.length === 0) next = { ...next, pipeline: (next.pipeline ?? []).filter((_, i) => i !== from.step) };
  return next;
}
