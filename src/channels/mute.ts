// Camilla Studio - mute di un'uscita, uguale in Canali, Mixer e Grafo (issue #12).
//
// Un'uscita può essere spenta in due punti in serie: la riga dell'ultimo mixer attivo
// (`mapping.mute`) e il Gain proprio del canale (`mute` del filtro). Ogni pagina mostra lo
// stesso stato: muta se lo è in uno qualunque dei due. Mutare scrive sul Gain del canale
// (creato se manca); riattivare toglie il mute da tutti e due.

import { addOwnGain, withGainParams } from "./edit.ts";
import { partnerOf } from "./stereo.ts";
import { computeChannelChain, outputChannelCount } from "../eq/chain.ts";
import type { ChainItem } from "../eq/chain.ts";
import { coversAllOutputs } from "../eq/plot.ts";
import { isDestMuted, isInputStep, mixerSteps, setMixerDestMute } from "../pipeline/edit.ts";
import type { CamillaConfig, GainParameters } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";

/** Item della catena di un'uscita che appartengono all'uscita: niente mixer, niente strisce d'ingresso. */
export function outputItems(config: CamillaConfig, items: readonly ChainItem[]): ChainItem[] {
  return items.filter((i) => i.kind !== "mixer" && !isInputStep(config.pipeline?.[i.stepIndex]));
}

/** Primo Gain usato solo da questa uscita, tra gli item della sua catena (null se non c'è). */
export function ownGainIn(config: CamillaConfig, items: readonly ChainItem[], channel: number, outputs: number): string | null {
  const own = outputItems(config, items).filter((i) => !coversAllOutputs(i.usedByOutputs, outputs));
  const gain = own.find((i) => i.kind === "gain" && !i.shared && i.usedByOutputs.length === 1 && i.usedByOutputs[0] === channel);
  return gain?.name ?? null;
}

/** Il Gain proprio dell'uscita `channel` (lo stesso che la pagina Canali mostra col fader). */
export function ownGainOf(config: CamillaConfig, channel: number): string | null {
  const chain = computeChannelChain(config, channel, []);
  return ownGainIn(config, chain.items, channel, outputChannelCount(config));
}

/** L'ultimo mixer attivo: le sue uscite sono le uscite del DSP. */
export function outputMixer(config: CamillaConfig): string | null {
  const names = mixerSteps(config);
  return names.length > 0 ? names[names.length - 1] : null;
}

export interface OutputMute {
  /** Riga dell'ultimo mixer attivo in mute. */
  mixer: boolean;
  /** Gain proprio del canale in mute. */
  strip: boolean;
  muted: boolean;
}

const gainMuted = (config: CamillaConfig, name: string | null) =>
  name !== null && config.filters?.[name]?.type === "Gain" && (config.filters[name].parameters as GainParameters).mute === true;

export function outputMute(config: CamillaConfig, channel: number): OutputMute {
  const mixName = outputMixer(config);
  const mixer = mixName ? config.mixers?.[mixName] : undefined;
  const mixerMuted = mixer !== undefined && channel < mixer.channels.out && isDestMuted(mixer, channel);
  const strip = gainMuted(config, ownGainOf(config, channel));
  return { mixer: mixerMuted, strip, muted: mixerMuted || strip };
}

/**
 * Muta: mette in mute il Gain del canale (lo crea a 0 dB se manca).
 * Riattiva: toglie il mute dal Gain e dalla riga dell'ultimo mixer. Una sola config, un solo Annulla.
 * Se l'uscita è in una coppia stereo (issue #14), vale anche per l'altra.
 */
export function setOutputMute(config: CamillaConfig, channel: number, mute: boolean): CamillaConfig {
  const next = setOneOutputMute(config, channel, mute);
  const partner = partnerOf(config, "playback", channel);
  return partner === null ? next : setOneOutputMute(next, partner, mute);
}

function setOneOutputMute(config: CamillaConfig, channel: number, mute: boolean): CamillaConfig {
  const state = outputMute(config, channel);
  if (state.muted === mute) return config;
  if (mute) {
    let next = config;
    let name = ownGainOf(next, channel);
    if (name === null) {
      const added = addOwnGain(next, channel);
      next = added.config;
      name = added.name;
    }
    return withGainParams(next, name, { mute: true });
  }
  let next = config;
  const name = ownGainOf(next, channel);
  if (state.strip && name !== null) next = withGainParams(next, name, { mute: false });
  const mixName = outputMixer(next);
  if (state.mixer && mixName) next = setMixerDestMute(next, mixName, channel, false);
  return next;
}

/** Il mixer `name` è quello d'uscita: il mute delle sue righe è il mute delle uscite. */
export function isOutputMixer(config: CamillaConfig, name: string): boolean {
  return outputMixer(config) === name;
}

/** Stato del mute di una riga di mixer: per il mixer d'uscita è il mute dell'uscita. */
export function rowMuted(config: CamillaConfig, mixerName: string, dest: number): boolean {
  if (isOutputMixer(config, mixerName)) return outputMute(config, dest).muted;
  const mixer = config.mixers?.[mixerName];
  return mixer !== undefined && isDestMuted(mixer, dest);
}

/** Stato del mute di tutte le righe del mixer `mixerName` (vedi `rowMuted`). */
export function rowMutes(config: CamillaConfig, mixerName: string): boolean[] {
  const out = config.mixers?.[mixerName]?.channels.out ?? 0;
  return Array.from({ length: out }, (_, d) => rowMuted(config, mixerName, d));
}

/** Mute di una riga di mixer: per il mixer d'uscita passa da `setOutputMute`. */
export function setRowMute(config: CamillaConfig, mixerName: string, dest: number, mute: boolean): CamillaConfig {
  if (isOutputMixer(config, mixerName)) return setOutputMute(config, dest, mute);
  return setMixerDestMute(config, mixerName, dest, mute);
}

/** Dove è muta l'uscita, per i tooltip. */
export function muteWhere(state: OutputMute): "mixer" | "strip" | "both" | null {
  if (state.mixer && state.strip) return "both";
  if (state.mixer) return "mixer";
  if (state.strip) return "strip";
  return null;
}

/** Tooltip del tasto M di un'uscita: dice se e dove è muta. */
export function muteTitle(state: OutputMute, name: string): string {
  switch (muteWhere(state)) {
    case "mixer":
      return t("{name}: muta nel mixer · clic per riattivare", { name });
    case "strip":
      return t("{name}: muta sul guadagno del canale · clic per riattivare", { name });
    case "both":
      return t("{name}: muta nel mixer e sul guadagno del canale · clic per riattivare", { name });
    default:
      return t("Silenzia l'uscita {name}", { name });
  }
}
