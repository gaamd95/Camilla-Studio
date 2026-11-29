// Camilla Studio - aggiungere e togliere filtri nei pezzi di uno step diviso (issue #11, #15).
//
// Il bypass di un solo filtro divide lo step in pezzi legati da tagli ricordati (splits.ts).
// Qui le regole per non rompere quei pezzi quando si aggiunge o si toglie un filtro:
// - un filtro nuovo non nasce mai spento: se va in un pezzo in bypass, va in un pezzo acceso suo;
// - un pezzo che resta vuoto sparisce e i suoi vicini restano legati;
// - i pezzi vicini con lo stesso bypass, lungo un taglio ricordato, tornano uno step solo.

import type { CamillaConfig, FilterStep, PipelineStep } from "../types/camilla.ts";
import { cutBetween, cutKey, isCutAt, readCuts, withCuts } from "./splits.ts";
import type { Cut } from "./splits.ts";
import { isFilterStep } from "./steps.ts";

/** Valore di `bypassed` per due pezzi accesi riuniti: quello che avevano prima della divisione. */
function joinedOff(a: FilterStep["bypassed"], b: FilterStep["bypassed"]): FilterStep["bypassed"] | undefined {
  if (a === true || b === true) return true;
  if (a === false || b === false) return false;
  if (a === undefined || b === undefined) return undefined;
  return null;
}

/** Riunisce i pezzi vicini con lo stesso bypass lungo un taglio di `cuts`; poi scrive i tagli rimasti. */
export function rejoinPieces(config: CamillaConfig, cuts: readonly Cut[]): CamillaConfig {
  const known = new Set(cuts.map(cutKey));
  const merged: PipelineStep[] = [];
  for (const step of config.pipeline ?? []) {
    const prev = merged[merged.length - 1];
    const cut = cutBetween(prev, step);
    if (
      cut &&
      known.has(cutKey(cut)) &&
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

/** Tagli nuovi tra gli step `from`..`to` (compresi) della pipeline. */
function cutsIn(pipeline: readonly PipelineStep[], from: number, to: number): Cut[] {
  const out: Cut[] = [];
  for (let i = Math.max(0, from); i < to; i++) {
    const cut = cutBetween(pipeline[i], pipeline[i + 1]);
    if (cut) out.push(cut);
  }
  return out;
}

/**
 * Mette `name` nello step `index` alla posizione `at` (in coda se manca). Se lo step è un pezzo in
 * bypass di uno step diviso, il filtro va in un pezzo acceso al suo posto: un filtro nuovo non
 * nasce mai spento dentro un'entità. Niente doppioni nello stesso step.
 */
export function insertIntoStep(config: CamillaConfig, index: number, name: string, at?: number): CamillaConfig {
  const pipeline = config.pipeline ?? [];
  const step = pipeline[index];
  if (!isFilterStep(step) || step.names.includes(name)) return config;
  const pos = Math.max(0, Math.min(at ?? step.names.length, step.names.length));
  const cuts = readCuts(config);
  const set = new Set(cuts.map(cutKey));
  const prevCut = isCutAt(config, set, index - 1);
  const nextCut = isCutAt(config, set, index);
  if (!step.bypassed || (!prevCut && !nextCut)) {
    const names = [...step.names];
    names.splice(pos, 0, name);
    // il primo o l'ultimo nome cambia: i tagli con i pezzi vicini vanno riscritti
    const next = [...pipeline];
    next[index] = { ...step, names };
    return withCuts({ ...config, pipeline: next }, [...cuts, ...cutsIn(next, prevCut ? index - 1 : index, nextCut ? index + 1 : index)]);
  }
  const left = step.names.slice(0, pos);
  const right = step.names.slice(pos);
  const pieces: FilterStep[] = [
    ...(left.length > 0 ? [{ ...step, names: left }] : []),
    { ...step, names: [name], bypassed: null },
    ...(right.length > 0 ? [{ ...step, names: right }] : []),
  ];
  const next = [...pipeline.slice(0, index), ...pieces, ...pipeline.slice(index + 1)];
  const last = index + pieces.length - 1;
  const added = cutsIn(next, prevCut ? index - 1 : index, nextCut ? last + 1 : last);
  return rejoinPieces({ ...config, pipeline: next }, [...cuts, ...added]);
}

/**
 * Toglie `name` dallo step `index`. Se era l'unico filtro di un pezzo di uno step diviso, il pezzo
 * sparisce e i vicini restano legati (e si riuniscono se hanno lo stesso bypass).
 */
export function removeFromStep(config: CamillaConfig, index: number, name: string): CamillaConfig {
  const pipeline = config.pipeline ?? [];
  const step = pipeline[index];
  if (!isFilterStep(step) || !step.names.includes(name)) return config;
  const cuts = readCuts(config);
  const set = new Set(cuts.map(cutKey));
  const prevCut = isCutAt(config, set, index - 1);
  const nextCut = isCutAt(config, set, index);
  const names = step.names.filter((n) => n !== name);
  if (names.length === 0 && (prevCut || nextCut)) {
    const next = [...pipeline.slice(0, index), ...pipeline.slice(index + 1)];
    const added = prevCut && nextCut ? cutsIn(next, index - 1, index) : [];
    return rejoinPieces({ ...config, pipeline: next }, [...cuts, ...added]);
  }
  const next = [...pipeline];
  next[index] = { ...step, names };
  return withCuts({ ...config, pipeline: next }, [...cuts, ...cutsIn(next, prevCut ? index - 1 : index, nextCut ? index + 1 : index)]);
}
