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

export function findSource(mixer: Mixer, dest: number, channel: number): MixerSource | undefined {
  return mixer.mapping.find((m) => m.dest === dest)?.sources.find((s) => s.channel === channel);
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
  return editMapping(config, mixerName, dest, (mapping) => {
    if (mapping.sources.some((s) => s.channel === channel)) {
      return { ...mapping, sources: mapping.sources.filter((s) => s.channel !== channel) };
    }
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
  if (!mixer || !findSource(mixer, dest, channel)) return config;
  return editMapping(config, mixerName, dest, (mapping) => ({
    ...mapping,
    sources: mapping.sources.map((s) => (s.channel === channel ? change(s) : s)),
  }));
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
  return editMapping(config, mixerName, dest, (mapping) => ({ ...mapping, mute }));
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

function withPipeline(config: CamillaConfig, pipeline: PipelineStep[]): CamillaConfig {
  return { ...config, pipeline };
}

function filterStepAt(config: CamillaConfig, index: number): FilterStep | null {
  const step = config.pipeline?.[index];
  return step?.type === "Filter" ? step : null;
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
  const next = channels === null ? null : [...new Set(channels)].sort((a, b) => a - b);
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
  const set = channels === null ? null : [...new Set(channels)].sort((a, b) => a - b);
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
