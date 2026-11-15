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
