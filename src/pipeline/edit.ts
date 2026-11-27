// Camilla Studio - modifiche a mixer e pipeline.
// Funzioni pure: ricevono una config e ne restituiscono una nuova (la stessa
// istanza se non c'è nulla da cambiare).

import type {
  CamillaConfig,
  FilterStep,
  GainScale,
  Mixer,
  MixerMapping,
  MixerSource,
  PipelineStep,
} from "../types/camilla.ts";
import { filterStepAt, isFilterStep, normalizeChannels } from "./steps.ts";

export const MIXER_GAIN_MIN_DB = -60;
export const MIXER_GAIN_MAX_DB = 20;

export const clampMixerDb = (db: number): number =>
  Math.min(MIXER_GAIN_MAX_DB, Math.max(MIXER_GAIN_MIN_DB, Math.round(db * 10) / 10));

/** Guadagno della sorgente in dB, qualunque sia la scala; -Infinity per un guadagno lineare nullo. */
export function sourceDb(source: MixerSource): number {
  const gain = source.gain ?? 0;
  if ((source.scale ?? "dB") === "dB") return gain;
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}

/** Valore da scrivere in `gain` per ottenere `db` nella scala data. */
export function gainFromDb(db: number, scale: GainScale | null | undefined): number {
  if ((scale ?? "dB") === "dB") return db;
  return Math.round(10 ** (db / 20) * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------
// Mixer
// ---------------------------------------------------------------------------

/**
 * Tutte le voci di `mapping` per l'uscita `dest`. CamillaDSP accetta la stessa
 * uscita in più voci e somma le loro sorgenti: ogni voce ha il suo `mute`.
 */
export function mappingsFor(mixer: Mixer, dest: number): MixerMapping[] {
  return mixer.mapping.filter((m) => m.dest === dest);
}

/** La voce di `mapping` (per `dest`) che contiene l'ingresso `channel`, con la sorgente. */
export function findSourceEntry(
  mixer: Mixer,
  dest: number,
  channel: number,
): { mapping: MixerMapping; source: MixerSource } | undefined {
  for (const mapping of mappingsFor(mixer, dest)) {
    const source = mapping.sources.find((s) => s.channel === channel);
    if (source) return { mapping, source };
  }
  return undefined;
}

export function findSource(mixer: Mixer, dest: number, channel: number): MixerSource | undefined {
  return findSourceEntry(mixer, dest, channel)?.source;
}

/**
 * Uscita muta a livello di destinazione: tutte le sue voci di `mapping` hanno
 * `mute: true` (almeno una). Con una voce sola è semplicemente il suo `mute`.
 */
export function isDestMuted(mixer: Mixer, dest: number): boolean {
  const entries = mappingsFor(mixer, dest);
  return entries.length > 0 && entries.every((m) => m.mute === true);
}

/**
 * Stato di mute di un incrocio ingresso → uscita, uguale per Matrice e Pipeline:
 * `source` = mute della sorgente, `dest` = mute della voce di `mapping` che la contiene
 * (o dell'uscita, se l'ingresso non è collegato), `muted` = l'incrocio non suona.
 */
export interface MixerMuteState {
  source: boolean;
  dest: boolean;
  muted: boolean;
}

export function mixerMuteState(mixer: Mixer, dest: number, channel: number): MixerMuteState {
  const entry = findSourceEntry(mixer, dest, channel);
  const source = entry?.source.mute === true;
  const destMute = entry ? entry.mapping.mute === true : isDestMuted(mixer, dest);
  return { source, dest: destMute, muted: source || destMute };
}

function withMixer(config: CamillaConfig, name: string, mixer: Mixer): CamillaConfig {
  return { ...config, mixers: { ...config.mixers, [name]: mixer } };
}

/** Applica `change` al mapping di `dest` (creandolo se manca); un mapping vuoto e non muto sparisce. */
function editMapping(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  change: (mapping: MixerMapping) => MixerMapping,
): CamillaConfig {
  const mixer = config.mixers?.[mixerName];
  if (!mixer || dest < 0 || dest >= mixer.channels.out) return config;
  const existing = mixer.mapping.find((m) => m.dest === dest);
  const updated = change(existing ?? { dest, sources: [], mute: false });
  const keep = updated.sources.length > 0 || updated.mute === true;
  let mapping: MixerMapping[];
  if (existing) {
    mapping = mixer.mapping.flatMap((m) => (m !== existing ? [m] : keep ? [updated] : []));
  } else {
    mapping = keep ? [...mixer.mapping, updated].sort((a, b) => a.dest - b.dest) : mixer.mapping;
  }
  return withMixer(config, mixerName, { ...mixer, mapping });
}

/** Collega o scollega l'ingresso `channel` all'uscita `dest` (una sola volta per uscita, regola v4). */
export function toggleMixerSource(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  channel: number,
): CamillaConfig {
  const mixer = config.mixers?.[mixerName];
  if (!mixer || channel < 0 || channel >= mixer.channels.in) return config;
  const entry = findSourceEntry(mixer, dest, channel);
  if (entry) {
    // scollega dalla voce che contiene davvero la sorgente; una voce vuota e non muta sparisce
    const updated = { ...entry.mapping, sources: entry.mapping.sources.filter((s) => s !== entry.source) };
    const keep = updated.sources.length > 0 || updated.mute === true;
    const mapping = mixer.mapping.flatMap((m) => (m !== entry.mapping ? [m] : keep ? [updated] : []));
    return withMixer(config, mixerName, { ...mixer, mapping });
  }
  return editMapping(config, mixerName, dest, (mapping) => {
    const source: MixerSource = { channel, gain: 0, inverted: false, mute: false, scale: "dB" };
    return { ...mapping, sources: [...mapping.sources, source].sort((a, b) => a.channel - b.channel) };
  });
}

function editSource(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  channel: number,
  change: (source: MixerSource) => MixerSource,
): CamillaConfig {
  const mixer = config.mixers?.[mixerName];
  const entry = mixer ? findSourceEntry(mixer, dest, channel) : undefined;
  if (!mixer || !entry) return config;
  // la voce giusta anche quando l'uscita compare in più voci di `mapping`
  const mapping = mixer.mapping.map((m) =>
    m === entry.mapping ? { ...m, sources: m.sources.map((s) => (s === entry.source ? change(s) : s)) } : m,
  );
  return withMixer(config, mixerName, { ...mixer, mapping });
}

/** Imposta il guadagno in dB (limitato a -60…+20, passo 0,1), rispettando la scala della sorgente. */
export function setMixerSourceGain(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  channel: number,
  db: number,
): CamillaConfig {
  const value = clampMixerDb(db);
  return editSource(config, mixerName, dest, channel, (s) => ({ ...s, gain: gainFromDb(value, s.scale) }));
}

export function setMixerSourceInverted(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  channel: number,
  inverted: boolean,
): CamillaConfig {
  return editSource(config, mixerName, dest, channel, (s) => ({ ...s, inverted }));
}

export function setMixerSourceMute(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  channel: number,
  mute: boolean,
): CamillaConfig {
  return editSource(config, mixerName, dest, channel, (s) => ({ ...s, mute }));
}

export function setMixerDestMute(
  config: CamillaConfig,
  mixerName: string,
  dest: number,
  mute: boolean,
): CamillaConfig {
  const mixer = config.mixers?.[mixerName];
  if (!mixer) return config;
  const entries = mappingsFor(mixer, dest);
  if (entries.length <= 1) return editMapping(config, mixerName, dest, (mapping) => ({ ...mapping, mute }));
  // uscita in più voci: il mute dell'uscita vale per tutte
  const mapping = mixer.mapping.map((m) => (m.dest === dest ? { ...m, mute } : m));
  return withMixer(config, mixerName, { ...mixer, mapping });
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

function withPipeline(config: CamillaConfig, pipeline: PipelineStep[]): CamillaConfig {
  return { ...config, pipeline };
}

function replaceStep(config: CamillaConfig, index: number, step: PipelineStep): CamillaConfig {
  return withPipeline(
    config,
    (config.pipeline ?? []).map((s, i) => (i === index ? step : s)),
  );
}

/** Sposta lo step `from` in modo che finisca alla posizione `to`. */
export function moveStep(config: CamillaConfig, from: number, to: number): CamillaConfig {
  const pipeline = [...(config.pipeline ?? [])];
  if (from === to || from < 0 || from >= pipeline.length || to < 0 || to >= pipeline.length) return config;
  const [step] = pipeline.splice(from, 1);
  pipeline.splice(to, 0, step);
  return withPipeline(config, pipeline);
}

export function setStepBypass(config: CamillaConfig, index: number, bypassed: boolean): CamillaConfig {
  const step = config.pipeline?.[index];
  if (!step || (step.bypassed ?? false) === bypassed) return config;
  return replaceStep(config, index, { ...step, bypassed });
}

/** Canali di uno step Filter: `null` = tutti. Un insieme vuoto non è ammesso. */
export function setStepChannels(
  config: CamillaConfig,
  index: number,
  channels: readonly number[] | null,
): CamillaConfig {
  const step = filterStepAt(config, index);
  if (!step) return config;
  const next = channels === null ? null : normalizeChannels(channels);
  if (next !== null && next.length === 0) return config;
  return replaceStep(config, index, { ...step, channels: next });
}

export function moveFilterInStep(config: CamillaConfig, index: number, from: number, to: number): CamillaConfig {
  const step = filterStepAt(config, index);
  if (!step || from === to || from < 0 || to < 0 || from >= step.names.length || to >= step.names.length) {
    return config;
  }
  const names = [...step.names];
  const [name] = names.splice(from, 1);
  names.splice(to, 0, name);
  return replaceStep(config, index, { ...step, names });
}

/** Aggiunge un filtro esistente in coda (o alla posizione `at`) di uno step; niente doppioni nello stesso step. */
export function addFilterToStep(config: CamillaConfig, index: number, name: string, at?: number): CamillaConfig {
  const step = filterStepAt(config, index);
  if (!step || !config.filters?.[name] || step.names.includes(name)) return config;
  const names = [...step.names];
  names.splice(at ?? names.length, 0, name);
  return replaceStep(config, index, { ...step, names });
}

/** Toglie un filtro da uno step; la sua definizione resta nella config. */
export function removeFilterFromStep(config: CamillaConfig, index: number, name: string): CamillaConfig {
  const step = filterStepAt(config, index);
  if (!step || !step.names.includes(name)) return config;
  return replaceStep(config, index, { ...step, names: step.names.filter((n) => n !== name) });
}

/** Nuovo step Filter (in coda se `at` manca). */
export function addFilterStep(
  config: CamillaConfig,
  channels: readonly number[] | null,
  names: readonly string[],
  at?: number,
): CamillaConfig {
  const set = channels === null ? null : normalizeChannels(channels);
  if (set !== null && set.length === 0) return config;
  const known = names.filter((n) => config.filters?.[n]);
  const step: FilterStep = { type: "Filter", channels: set, names: known, description: null, bypassed: false };
  const pipeline = [...(config.pipeline ?? [])];
  pipeline.splice(at ?? pipeline.length, 0, step);
  return withPipeline(config, pipeline);
}

export function deleteStep(config: CamillaConfig, index: number): CamillaConfig {
  const pipeline = config.pipeline ?? [];
  if (index < 0 || index >= pipeline.length) return config;
  return withPipeline(
    config,
    pipeline.filter((_, i) => i !== index),
  );
}

/** Filtri definiti che lo step non usa ancora. */
export function availableFilters(config: CamillaConfig, index: number): string[] {
  const step = filterStepAt(config, index);
  return Object.keys(config.filters ?? {})
    .filter((n) => !step?.names.includes(n))
    .sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------------------
// Definizioni (filtri, processor, mixer) e riferimenti
// ---------------------------------------------------------------------------

/** Nome libero a partire da `base` (aggiunge _2, _3, ... se serve). */
export function uniqueName(taken: Record<string, unknown> | null | undefined, base: string): string {
  const names = taken ?? {};
  if (!(base in names)) return base;
  for (let i = 2; ; i++) if (!(`${base}_${i}` in names)) return `${base}_${i}`;
}

function renameKey<T>(record: Record<string, T> | null | undefined, from: string, to: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record ?? {}).map(([k, v]) => [k === from ? to : k, v]));
}

export function isValidName(name: string): boolean {
  return name.trim() !== "" && name === name.trim();
}

/** Rinomina un filtro e aggiorna i riferimenti negli step; null se il nome è già usato o non valido. */
export function renameFilter(config: CamillaConfig, from: string, to: string): CamillaConfig | null {
  if (from === to) return config;
  if (!config.filters?.[from] || !isValidName(to) || config.filters[to] || config.processors?.[to]) return null;
  return {
    ...config,
    filters: renameKey(config.filters, from, to),
    pipeline: (config.pipeline ?? []).map((s) =>
      s.type === "Filter" ? { ...s, names: s.names.map((n) => (n === from ? to : n)) } : s,
    ),
  };
}

export function renameProcessor(config: CamillaConfig, from: string, to: string): CamillaConfig | null {
  if (from === to) return config;
  if (!config.processors?.[from] || !isValidName(to) || config.processors[to] || config.filters?.[to]) return null;
  return {
    ...config,
    processors: renameKey(config.processors, from, to),
    pipeline: (config.pipeline ?? []).map((s) => (s.type === "Processor" && s.name === from ? { ...s, name: to } : s)),
  };
}

/** Elimina il filtro dalle definizioni e da ogni step (gli step rimasti vuoti spariscono). */
export function deleteFilterEverywhere(config: CamillaConfig, name: string): CamillaConfig {
  if (!config.filters?.[name]) return config;
  const { [name]: _removed, ...filters } = config.filters;
  const pipeline = (config.pipeline ?? []).flatMap((s): PipelineStep[] => {
    if (s.type !== "Filter" || !s.names.includes(name)) return [s];
    const names = s.names.filter((n) => n !== name);
    return names.length > 0 ? [{ ...s, names }] : [];
  });
  return { ...config, filters, pipeline };
}

export function deleteProcessorEverywhere(config: CamillaConfig, name: string): CamillaConfig {
  if (!config.processors?.[name]) return config;
  const { [name]: _removed, ...processors } = config.processors;
  return {
    ...config,
    processors,
    pipeline: (config.pipeline ?? []).filter((s) => !(s.type === "Processor" && s.name === name)),
  };
}

export function deleteMixerEverywhere(config: CamillaConfig, name: string): CamillaConfig {
  if (!config.mixers?.[name]) return config;
  const { [name]: _removed, ...mixers } = config.mixers;
  return {
    ...config,
    mixers,
    pipeline: (config.pipeline ?? []).filter((s) => !(s.type === "Mixer" && s.name === name)),
  };
}

/** Copia di un filtro con un nome nuovo (`<nome>_copia`); la definizione non è condivisa con l'originale. */
export function duplicateFilter(config: CamillaConfig, name: string): { config: CamillaConfig; name: string } | null {
  const filter = config.filters?.[name];
  if (!filter) return null;
  const copy = uniqueName({ ...config.filters, ...config.processors }, `${name}_copia`);
  return {
    name: copy,
    config: { ...config, filters: { ...config.filters, [copy]: structuredClone(filter) } },
  };
}

export function duplicateProcessor(config: CamillaConfig, name: string): { config: CamillaConfig; name: string } | null {
  const processor = config.processors?.[name];
  if (!processor) return null;
  const copy = uniqueName({ ...config.filters, ...config.processors }, `${name}_copia`);
  return {
    name: copy,
    config: { ...config, processors: { ...config.processors, [copy]: structuredClone(processor) } },
  };
}

/** Cambia il numero di ingressi/uscite di un mixer; le mappature fuori range vengono tolte. */
export function setMixerChannelCounts(
  config: CamillaConfig,
  mixerName: string,
  inputs: number,
  outputs: number,
): CamillaConfig {
  const mixer = config.mixers?.[mixerName];
  const nin = Math.max(1, Math.round(inputs));
  const nout = Math.max(1, Math.round(outputs));
  if (!mixer || (mixer.channels.in === nin && mixer.channels.out === nout)) return config;
  const mapping = mixer.mapping
    .filter((m) => m.dest < nout)
    .map((m) => ({ ...m, sources: m.sources.filter((s) => s.channel < nin) }));
  return withMixer(config, mixerName, { ...mixer, channels: { in: nin, out: nout }, mapping });
}

/** Mixer nuovo con le prime min(in, out) uscite collegate agli ingressi omonimi. */
export function addMixer(
  config: CamillaConfig,
  inputs: number,
  outputs: number,
): { config: CamillaConfig; name: string } {
  const name = uniqueName(config.mixers, "Mixer");
  const base: CamillaConfig = withMixer(config, name, {
    description: null,
    labels: null,
    channels: { in: Math.max(1, inputs), out: Math.max(1, outputs) },
    mapping: [],
  });
  let next = base;
  for (let c = 0; c < Math.min(inputs, outputs); c++) next = toggleMixerSource(next, name, c, c);
  return { config: next, name };
}

/** Sostituisce i parametri di un processor. */
export function setProcessorParameters(
  config: CamillaConfig,
  name: string,
  parameters: Record<string, unknown>,
): CamillaConfig {
  const processor = config.processors?.[name];
  if (!processor) return config;
  return { ...config, processors: { ...config.processors, [name]: { ...processor, parameters } } };
}

// ---------------------------------------------------------------------------
// Pipeline e dispositivi
// ---------------------------------------------------------------------------

/** Confronto tra i canali dei dispositivi e quelli gestiti dai mixer della pipeline. */
export interface DeviceFit {
  capture: number;
  playback: number;
  /** Primo mixer della pipeline e suoi ingressi (null se non c'è un mixer). */
  first: { name: string; inputs: number } | null;
  /** Ultimo mixer della pipeline e sue uscite. */
  last: { name: string; outputs: number } | null;
  /** True se la pipeline va adattata ai dispositivi. */
  mismatch: boolean;
}

/** Mixer attivi della pipeline, in ordine. I bypassati non contano: CamillaDSP li salta. */
export function mixerSteps(config: CamillaConfig): string[] {
  return (config.pipeline ?? []).flatMap((s) => (s.type === "Mixer" && !s.bypassed && config.mixers?.[s.name] ? [s.name] : []));
}

/** Descrizione degli step d'ingresso creati da Studio (channels/inputs.ts, issue #13). */
export const INPUT_STEP_DESCRIPTION = "Camilla Studio input";

/** Step d'ingresso di Studio (per qualunque canale). */
export function isInputStep(step: PipelineStep | undefined): step is FilterStep {
  return isFilterStep(step) && step.description === INPUT_STEP_DESCRIPTION;
}

/**
 * Mixer nuovo inserito nella pipeline: in fondo se cambia il numero di canali (i passi esistenti
 * restano com'erano), altrimenti all'inizio, dopo gli step d'ingresso di Studio (che devono
 * restare prima del primo mixer).
 */
function withNewMixer(config: CamillaConfig): CamillaConfig {
  const capture = config.devices.capture.channels;
  const playback = config.devices.playback.channels;
  const created = addMixer(config, capture, playback);
  const step: PipelineStep = { type: "Mixer", name: created.name, description: null, bypassed: null };
  const pipeline = created.config.pipeline ?? [];
  if (capture !== playback) return { ...created.config, pipeline: [...pipeline, step] };
  let at = 0;
  while (at < pipeline.length && isInputStep(pipeline[at])) at++;
  return { ...created.config, pipeline: [...pipeline.slice(0, at), step, ...pipeline.slice(at)] };
}

export function deviceFit(config: CamillaConfig): DeviceFit {
  const capture = config.devices.capture.channels;
  const playback = config.devices.playback.channels;
  const names = mixerSteps(config);
  if (names.length === 0) return { capture, playback, first: null, last: null, mismatch: capture !== playback };
  const first = config.mixers![names[0]];
  const last = config.mixers![names[names.length - 1]];
  return {
    capture,
    playback,
    first: { name: names[0], inputs: first.channels.in },
    last: { name: names[names.length - 1], outputs: last.channels.out },
    mismatch: first.channels.in !== capture || last.channels.out !== playback,
  };
}

/**
 * Ridimensiona un mixer e collega direttamente i canali nuovi: ogni ingresso nuovo va
 * all'uscita con lo stesso numero se è libera, altrimenti alla prima uscita libera.
 * Così nessun ingresso aggiunto resta senza destinazione.
 */
function resizeMixer(config: CamillaConfig, name: string, inputs: number, outputs: number): CamillaConfig {
  const before = config.mixers?.[name];
  if (!before) return config;
  let next = setMixerChannelCounts(config, name, inputs, outputs);
  const free = (k: number) => !next.mixers![name].mapping.some((m) => m.dest === k && m.sources.length > 0);
  const mixer = next.mixers![name];
  for (let k = before.channels.in; k < mixer.channels.in; k++) {
    const hasDest = mixer.mapping.some((m) => m.sources.some((src) => src.channel === k));
    if (hasDest) continue;
    let dest = k < mixer.channels.out && free(k) ? k : -1;
    for (let d = 0; dest < 0 && d < mixer.channels.out; d++) if (free(d)) dest = d;
    if (dest >= 0) next = toggleMixerSource(next, name, dest, k);
  }
  return next;
}

/**
 * Adatta la pipeline ai canali dei dispositivi:
 * - il primo mixer prende tanti ingressi quanti la cattura, l'ultimo tante uscite quanti la riproduzione;
 * - senza mixer, se cattura e riproduzione hanno canali diversi ne crea uno in fondo alla pipeline;
 * - i canali nuovi sono collegati direttamente; i filtri su canali che non esistono più vengono ristretti.
 */
export function fitPipelineToDevices(config: CamillaConfig): CamillaConfig {
  const fit = deviceFit(config);
  if (!fit.mismatch) return config;
  let next = config;
  if (!fit.first || !fit.last) {
    next = withNewMixer(next);
  } else if (fit.first.name === fit.last.name) {
    next = resizeMixer(next, fit.first.name, fit.capture, fit.playback);
  } else {
    const first = next.mixers![fit.first.name];
    next = resizeMixer(next, fit.first.name, fit.capture, first.channels.out);
    const last = next.mixers![fit.last.name];
    next = resizeMixer(next, fit.last.name, last.channels.in, fit.playback);
  }
  // i passi Filter non possono puntare a canali che a quel punto non esistono
  let count = fit.capture;
  const pipeline: PipelineStep[] = [];
  for (const step of next.pipeline ?? []) {
    if (step.type === "Mixer") {
      if (!step.bypassed) count = next.mixers?.[step.name]?.channels.out ?? count;
      pipeline.push(step);
    } else if (step.type === "Filter" && Array.isArray(step.channels) && step.channels.length > 0) {
      const channels = step.channels.filter((c) => c < count);
      if (channels.length > 0) pipeline.push(channels.length === step.channels.length ? step : ({ ...step, channels } as FilterStep));
    } else {
      pipeline.push(step);
    }
  }
  return { ...next, pipeline };
}

/** Crea un mixer con ingressi e uscite dei dispositivi collegati uno a uno (vedi withNewMixer per la posizione). */
export function createFirstMixer(config: CamillaConfig): CamillaConfig {
  return withNewMixer(config);
}

/** Cosa cambia adattando la pipeline ai dispositivi: righe da mostrare nella conferma. */
export interface FitSummary {
  mixers: Array<{ name: string; from: { in: number; out: number } | null; to: { in: number; out: number } }>;
  /** Passi Filter tolti o ristretti perché puntavano a canali che non esistono più. */
  stepsChanged: number;
  /** Collegamenti del mixer tolti perché fuori dai nuovi canali. */
  linksRemoved: number;
}

export function summarizeFit(before: CamillaConfig, after: CamillaConfig): FitSummary {
  const mixers: FitSummary["mixers"] = [];
  for (const [name, m] of Object.entries(after.mixers ?? {})) {
    const old = before.mixers?.[name];
    if (!old || old.channels.in !== m.channels.in || old.channels.out !== m.channels.out) {
      mixers.push({ name, from: old ? { ...old.channels } : null, to: { ...m.channels } });
    }
  }
  const sig = (c: CamillaConfig) => (c.pipeline ?? []).filter((s) => s.type === "Filter").map((s) => JSON.stringify(s));
  const afterSteps = new Set(sig(after));
  const stepsChanged = sig(before).filter((x) => !afterSteps.has(x)).length;
  const removed = Object.entries(before.mixers ?? {}).reduce((n, [name, m]) => {
    const now = after.mixers?.[name];
    if (!now) return n;
    return n + m.mapping.reduce((k, x) => k + x.sources.filter((src) => !now.mapping.some((y) => y.dest === x.dest && y.sources.some((z) => z.channel === src.channel))).length, 0);
  }, 0);
  return { mixers, stepsChanged, linksRemoved: removed };
}
