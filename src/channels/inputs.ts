// Camilla Studio - striscia d'ingresso (issue #13): un Gain per canale di cattura, prima del mixer.
//
// Il Gain sta in uno step Filter di Studio all'inizio della pipeline (`description` =
// INPUT_STEP_DESCRIPTION, `channels: [ch]`), quindi agisce sull'ingresso prima di ogni somma
// del mixer. Mutarlo spegne l'ingresso ovunque arrivi, senza toccare i mute dei singoli
// incroci del mixer: riattivandolo il mixer è identico a prima.

import { mixerSteps } from "../pipeline/edit.ts";
import { partnerOf } from "./stereo.ts";
import type { CamillaConfig, FilterStep, GainParameters, PipelineStep } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";

/** Descrizione degli step d'ingresso creati da Studio. */
export const INPUT_STEP_DESCRIPTION = "Camilla Studio input";

const isFilterStep = (s: PipelineStep | undefined): s is FilterStep => s?.type === "Filter";

/** Step d'ingresso di Studio (per qualunque canale). */
export function isInputStep(step: PipelineStep | undefined): boolean {
  return isFilterStep(step) && step.description === INPUT_STEP_DESCRIPTION;
}

/** Numero di canali di cattura (ingressi del DSP). */
export function inputChannelCount(config: CamillaConfig): number {
  return config.devices.capture.channels;
}

/** Indice dello step d'ingresso del canale, -1 se non c'è. Vale solo se sta prima del primo mixer attivo. */
function inputStepIndex(config: CamillaConfig, channel: number): number {
  const pipeline = config.pipeline ?? [];
  const firstMixer = mixerSteps(config)[0];
  const limit = firstMixer === undefined ? pipeline.length : pipeline.findIndex((s) => s.type === "Mixer" && s.name === firstMixer && !s.bypassed);
  for (let i = 0; i < limit; i++) {
    const s = pipeline[i];
    if (isInputStep(s) && (s as FilterStep).channels?.length === 1 && (s as FilterStep).channels![0] === channel) return i;
  }
  return -1;
}

/** Il Gain d'ingresso del canale, o null. */
export function inputGainOf(config: CamillaConfig, channel: number): string | null {
  const i = inputStepIndex(config, channel);
  if (i < 0) return null;
  const step = config.pipeline![i] as FilterStep;
  return step.names.find((n) => config.filters?.[n]?.type === "Gain") ?? null;
}

/** Parametri del Gain d'ingresso, o null. */
export function inputGainParams(config: CamillaConfig, channel: number): GainParameters | null {
  const name = inputGainOf(config, channel);
  return name ? (config.filters![name].parameters as GainParameters) : null;
}

/** L'ingresso è muto (sul suo Gain d'ingresso). */
export function inputMuted(config: CamillaConfig, channel: number): boolean {
  return inputGainParams(config, channel)?.mute === true;
}

/** Primo nome libero `in_gain_<canale>` (canale a partire da 1). */
export function inputGainName(config: CamillaConfig, channel: number): string {
  const filters = config.filters ?? {};
  const base = `in_gain_${channel + 1}`;
  if (!(base in filters)) return base;
  for (let i = 2; ; i++) if (!(`${base}_${i}` in filters)) return `${base}_${i}`;
}

/**
 * Aggiunge il Gain d'ingresso (0 dB) del canale. Lo step d'ingresso va in testa alla pipeline,
 * dopo gli altri step d'ingresso, in ordine di canale. Config invariata se c'è già.
 */
export function addInputGain(config: CamillaConfig, channel: number): { config: CamillaConfig; name: string } {
  const existing = inputGainOf(config, channel);
  if (existing) return { config, name: existing };
  const name = inputGainName(config, channel);
  const filters = {
    ...(config.filters ?? {}),
    [name]: { type: "Gain" as const, description: null, parameters: { gain: 0, inverted: false, mute: false, scale: "dB" as const } },
  };
  const pipeline = [...(config.pipeline ?? [])];
  const at = inputStepIndex(config, channel);
  if (at >= 0) {
    const step = pipeline[at] as FilterStep;
    pipeline[at] = { ...step, names: [...step.names, name] };
  } else {
    // dopo gli step d'ingresso dei canali precedenti, prima di tutto il resto
    let pos = 0;
    while (pos < pipeline.length && isInputStep(pipeline[pos]) && ((pipeline[pos] as FilterStep).channels?.[0] ?? 0) < channel) pos++;
    const step: FilterStep = { type: "Filter", channels: [channel], names: [name], description: INPUT_STEP_DESCRIPTION, bypassed: null };
    pipeline.splice(pos, 0, step);
  }
  return { config: { ...config, filters, pipeline }, name };
}

/**
 * Muta o riattiva l'ingresso; mutando crea il Gain d'ingresso se manca. Una sola config, un solo
 * Annulla. Se l'ingresso è in una coppia stereo (issue #14), vale anche per l'altro.
 */
export function setInputMute(config: CamillaConfig, channel: number, mute: boolean): CamillaConfig {
  const next = setOneInputMute(config, channel, mute);
  const partner = partnerOf(config, "capture", channel);
  return partner === null ? next : setOneInputMute(next, partner, mute);
}

function setOneInputMute(config: CamillaConfig, channel: number, mute: boolean): CamillaConfig {
  if (inputMuted(config, channel) === mute) return config;
  let next = config;
  let name = inputGainOf(next, channel);
  if (name === null) {
    if (!mute) return config;
    const added = addInputGain(next, channel);
    next = added.config;
    name = added.name;
  }
  const filter = next.filters![name];
  const parameters = { ...(filter.parameters as GainParameters), mute };
  return { ...next, filters: { ...next.filters, [name]: { ...filter, parameters } as typeof filter } };
}

/** Tooltip del tasto M di un ingresso. */
export function inputMuteTitle(muted: boolean, name: string): string {
  return muted ? t("{name}: ingresso muto · clic per riattivare", { name }) : t("Silenzia l'ingresso {name}", { name });
}
