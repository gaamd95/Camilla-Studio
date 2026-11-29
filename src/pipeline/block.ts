// Camilla Studio - un blocco EQ visto dalla finestra "EQ del blocco" (Pipeline e Canali, issue #16/#17).
//
// Il blocco è un elenco di nomi di filtri che stanno in step con certi insiemi di canali. Gli indici
// degli step cambiano mentre la finestra è aperta (il bypass di un filtro divide uno step), quindi i
// membri si ritrovano ogni volta dai nomi e dagli insiemi di canali, mai da indici ricordati.

import type { CamillaConfig, FilterStep } from "../types/camilla.ts";
import type { GroupMember } from "./groups.ts";
import { insertIntoStep } from "./pieces.ts";
import { cutSet, isCutAt } from "./splits.ts";
import { channelKey } from "./steps.ts";

/** Insiemi di canali (chiavi) degli step start..end che contengono i filtri del blocco. */
export function blockKeys(config: CamillaConfig, start: number, end: number, names: readonly string[]): string[] {
  const wanted = new Set(names);
  const keys = new Set<string>();
  (config.pipeline ?? []).forEach((s, i) => {
    if (i >= start && i <= end && s.type === "Filter" && s.names.some((n) => wanted.has(n))) keys.add(channelKey(s));
  });
  return [...keys];
}

/** Dove sono oggi i filtri del blocco, in ordine di pipeline: solo negli step con quegli insiemi di canali. */
export function blockMembers(config: CamillaConfig, keys: readonly string[], names: readonly string[]): GroupMember[] {
  const wanted = new Set(names);
  const scope = new Set(keys);
  const out: GroupMember[] = [];
  (config.pipeline ?? []).forEach((s, step) => {
    if (s.type !== "Filter" || !scope.has(channelKey(s))) return;
    s.names.forEach((name, position) => {
      if (wanted.has(name)) out.push({ step, position, name });
    });
  });
  return out;
}

/** Step in bypass per intero: in bypass e non pezzo di uno step diviso dal bypass di un filtro. */
function wholeOff(config: CamillaConfig, cuts: Set<string>, index: number): boolean {
  return config.pipeline?.[index]?.bypassed === true && !isCutAt(config, cuts, index - 1) && !isCutAt(config, cuts, index);
}

/**
 * Il filtro dopo cui va un filtro nuovo del blocco. Prima i membri acceso nello step preferito
 * (es. quello del solo canale della striscia), poi i membri accesi, poi l'ultimo membro: così un
 * filtro nuovo non finisce in uno step spento o condiviso se il blocco ha un posto migliore.
 */
export function blockAnchor(config: CamillaConfig, members: readonly GroupMember[], prefer: string | null): GroupMember | null {
  const cuts = cutSet(config);
  const on = members.filter((m) => !wholeOff(config, cuts, m.step));
  const preferred = prefer === null ? [] : on.filter((m) => channelKey(config.pipeline![m.step] as FilterStep) === prefer);
  const pick = preferred.length > 0 ? preferred : on.length > 0 ? on : members;
  return pick[pick.length - 1] ?? null;
}

/** Mette `name` nel blocco, subito dopo il filtro scelto da `blockAnchor`; null se il blocco è vuoto. */
export function insertIntoBlock(config: CamillaConfig, members: readonly GroupMember[], prefer: string | null, name: string): CamillaConfig | null {
  const anchor = blockAnchor(config, members, prefer);
  if (!anchor) return null;
  return insertIntoStep(config, anchor.step, name, anchor.position + 1);
}

/**
 * Toglie gli step Filter rimasti vuoti senza nome negli insiemi di canali del blocco (un'entità con
 * nome resta, anche vuota: l'ha creata l'utente).
 */
export function dropEmptySteps(config: CamillaConfig, keys: readonly string[]): CamillaConfig {
  const scope = new Set(keys);
  const pipeline = config.pipeline ?? [];
  const keep = pipeline.filter(
    (s) => !(s.type === "Filter" && s.names.length === 0 && scope.has(channelKey(s)) && (s.description ?? "").trim() === ""),
  );
  return keep.length === pipeline.length ? config : { ...config, pipeline: keep };
}
