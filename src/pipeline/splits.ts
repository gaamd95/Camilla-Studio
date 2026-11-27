// Camilla Studio - step divisi dal bypass di un solo filtro (issue #11).
//
// CamillaDSP mette in bypass solo step interi: per spegnere un filtro in mezzo a uno step Studio
// lo divide in `[prima] [filtro] [dopo]`. Ogni taglio fatto così si ricorda in una riga della
// description della config:
//     studio-split: [["0,1","A","X"],["0,1","X","B"]]
// (canali dello step, ultimo filtro prima del taglio, primo filtro dopo). Solo i tagli ricordati
// si riuniscono e solo loro tengono insieme i pezzi di un'entità: due step dell'utente con gli
// stessi canali e lo stesso nome restano separati, come li aveva scritti.

import type { CamillaConfig, FilterStep, PipelineStep } from "../types/camilla.ts";
import { markerLine, withMarkerLine } from "../config/descriptionMarkers.ts";

const PREFIX = "studio-split:";

export type Cut = [channels: string, left: string, right: string];

const isFilter = (s: PipelineStep | undefined): s is FilterStep => s?.type === "Filter";
export const splitChannelKey = (s: FilterStep) =>
  s.channels == null ? "*" : [...new Set(s.channels)].sort((a, b) => a - b).join(",");
const title = (s: FilterStep) => (typeof s.description === "string" ? s.description.trim() : "");

/** I tagli ricordati nella config. */
export function readCuts(config: CamillaConfig): Cut[] {
  const line = markerLine(config.description, PREFIX);
  if (!line) return [];
  try {
    const list = JSON.parse(line.slice(PREFIX.length)) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (c): c is Cut => Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === "string"),
    );
  } catch {
    return [];
  }
}

const cutKey = (c: Cut) => JSON.stringify(c);

/** Il taglio tra due step vicini (stessi canali e stesso nome), o null se non possono esserlo. */
export function cutBetween(a: PipelineStep | undefined, b: PipelineStep | undefined): Cut | null {
  if (!isFilter(a) || !isFilter(b) || a.names.length === 0 || b.names.length === 0) return null;
  if (splitChannelKey(a) !== splitChannelKey(b) || title(a) !== title(b)) return null;
  return [splitChannelKey(a), a.names[a.names.length - 1], b.names[0]];
}

/** Insieme dei tagli, per controlli veloci. */
export function cutSet(config: CamillaConfig): Set<string> {
  return new Set(readCuts(config).map(cutKey));
}

/** Lo step `i` e il successivo sono pezzi dello stesso step diviso. */
export function isCutAt(config: CamillaConfig, cuts: Set<string>, i: number): boolean {
  const cut = cutBetween(config.pipeline?.[i], config.pipeline?.[i + 1]);
  return cut !== null && cuts.has(cutKey(cut));
}

/**
 * Scrive i tagli tenendo solo quelli che esistono ancora tra due step vicini della pipeline:
 * quelli rimasti dopo modifiche (step tolti, filtri rinominati) spariscono da soli.
 */
export function withCuts(config: CamillaConfig, cuts: readonly Cut[]): CamillaConfig {
  const wanted = new Set(cuts.map(cutKey));
  const pipeline = config.pipeline ?? [];
  const kept: Cut[] = [];
  for (let i = 0; i + 1 < pipeline.length; i++) {
    const cut = cutBetween(pipeline[i], pipeline[i + 1]);
    if (cut && wanted.has(cutKey(cut)) && !kept.some((k) => cutKey(k) === cutKey(cut))) kept.push(cut);
  }
  const line = kept.length === 0 ? "" : `${PREFIX} ${JSON.stringify(kept)}`;
  const description = withMarkerLine(config.description, PREFIX, line);
  if ((config.description ?? null) === description) return config;
  if (description === null && config.description === undefined) return config;
  return { ...config, description };
}

/** Riordina i tagli dopo una modifica alla pipeline: quelli non più validi spariscono. */
export function pruneCuts(config: CamillaConfig): CamillaConfig {
  return withCuts(config, readCuts(config));
}
