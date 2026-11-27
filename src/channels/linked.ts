// Camilla Studio - azioni sulle coppie stereo (issue #14).
//
// - Collegare: il canale da cui parti "vince": il suo guadagno di striscia e il suo mute passano
//   all'altro. Scollegare lascia i due canali come sono.
// - Mute: già collegato in setOutputMute / setInputMute.
// - Fader della striscia: `partnerGainOf` dà il Gain dell'altro canale, da muovere insieme.
// - Mixer: modificare un incrocio modifica anche quello "specchio" della coppia
//   (L→Out1 con L→Out2 se le uscite 1+2 sono collegate; L→Out1 con R→Out2 se lo sono anche
//   gli ingressi L+R). Gli ingressi contano nel primo mixer attivo, le uscite nell'ultimo.

import { addOwnGain, withGainParams } from "./edit.ts";
import { addInputGain, inputGainOf, setInputMute, inputMuted } from "./inputs.ts";
import { isOutputMixer, outputMute, ownGainOf, setOutputMute } from "./mute.ts";
import { linkStereo, partnerOf } from "./stereo.ts";
import type { Side } from "./stereo.ts";
import {
  findSource,
  mixerSteps,
  setMixerSourceGain,
  sourceDb,
  setMixerSourceInverted,
  setMixerSourceMute,
  toggleMixerSource,
} from "../pipeline/edit.ts";
import type { CamillaConfig, GainParameters } from "../types/camilla.ts";

/** Il Gain di striscia del canale (Gain proprio per le uscite, Gain d'ingresso per gli ingressi). */
export function stripGainOf(config: CamillaConfig, side: Side, ch: number): string | null {
  return side === "playback" ? ownGainOf(config, ch) : inputGainOf(config, ch);
}

/** Il Gain di striscia del canale collegato in stereo a `ch`, o null. */
export function partnerGainOf(config: CamillaConfig, side: Side, ch: number): string | null {
  const partner = partnerOf(config, side, ch);
  return partner === null ? null : stripGainOf(config, side, partner);
}

function ensureStripGain(config: CamillaConfig, side: Side, ch: number): { config: CamillaConfig; name: string } {
  const name = stripGainOf(config, side, ch);
  if (name) return { config, name };
  return side === "playback" ? addOwnGain(config, ch) : addInputGain(config, ch);
}

const muted = (config: CamillaConfig, side: Side, ch: number) =>
  side === "playback" ? outputMute(config, ch).muted : inputMuted(config, ch);

/** Collega `from` e `to` in stereo: `to` prende guadagno, polarità e mute di `from`. */
export function linkChannels(config: CamillaConfig, side: Side, from: number, to: number): CamillaConfig {
  if (from === to) return config;
  const wasMuted = muted(config, side, from);
  // tutti e due con il loro Gain di striscia: il fader della coppia c'è sempre
  const source = ensureStripGain(linkStereo(config, side, from, to), side, from);
  const { gain, scale, inverted } = source.config.filters![source.name].parameters as GainParameters;
  const target = ensureStripGain(source.config, side, to);
  const next = withGainParams(target.config, target.name, { gain, scale, inverted });
  // il mute segue `from` su tutti e due (setOutputMute/setInputMute agiscono sulla coppia)
  return side === "playback" ? setOutputMute(next, from, wasMuted) : setInputMute(next, from, wasMuted);
}

// ---------------------------------------------------------------------------
// Mixer
// ---------------------------------------------------------------------------

/** L'incrocio specchio di (dest, channel) nella coppia stereo, o null. */
export function mirrorCell(config: CamillaConfig, mixerName: string, dest: number, channel: number): { dest: number; channel: number } | null {
  const mixer = config.mixers?.[mixerName];
  if (!mixer) return null;
  const outP = isOutputMixer(config, mixerName) ? partnerOf(config, "playback", dest) : null;
  const inP = mixerSteps(config)[0] === mixerName ? partnerOf(config, "capture", channel) : null;
  const d = outP ?? dest;
  const c = inP ?? channel;
  if (d === dest && c === channel) return null;
  if (d >= mixer.channels.out || c >= mixer.channels.in) return null;
  return { dest: d, channel: c };
}

type CellEdit = (config: CamillaConfig, mixer: string, dest: number, channel: number) => CamillaConfig;

/** Applica la modifica all'incrocio e al suo specchio, se lo specchio è collegato. */
function linkedCell(edit: CellEdit): CellEdit {
  return (config, mixer, dest, channel) => {
    const next = edit(config, mixer, dest, channel);
    const m = mirrorCell(config, mixer, dest, channel);
    if (!m || !findSource(next.mixers![mixer], m.dest, m.channel)) return next;
    return edit(next, mixer, m.dest, m.channel);
  };
}

/**
 * Guadagno di un incrocio della coppia: lo specchio si sposta della stessa quantità, come le
 * mandate di due canali collegati su una console. La differenza tra i due resta (per esempio un
 * crossfeed R→Front L a −20 dB sotto L→Front L).
 */
export function setMixerSourceGainLinked(config: CamillaConfig, mixer: string, dest: number, channel: number, db: number): CamillaConfig {
  const def = config.mixers?.[mixer];
  const before = def ? findSource(def, dest, channel) : undefined;
  const next = setMixerSourceGain(config, mixer, dest, channel, db);
  const m = mirrorCell(config, mixer, dest, channel);
  const mirror = m && def ? findSource(def, m.dest, m.channel) : undefined;
  if (!m || !before || !mirror) return next;
  const from = sourceDb(before);
  const to = sourceDb(findSource(next.mixers![mixer], dest, channel)!);
  const mirrorDb = sourceDb(mirror);
  // da o verso un guadagno lineare nullo (−∞ dB) non c'è una differenza da conservare
  const target = Number.isFinite(from) && Number.isFinite(mirrorDb) ? mirrorDb + (to - from) : to;
  return setMixerSourceGain(next, mixer, m.dest, m.channel, target);
}

export const setMixerSourceMuteLinked = (config: CamillaConfig, mixer: string, dest: number, channel: number, mute: boolean) =>
  linkedCell((c, m, d, ch) => setMixerSourceMute(c, m, d, ch, mute))(config, mixer, dest, channel);

export const setMixerSourceInvertedLinked = (config: CamillaConfig, mixer: string, dest: number, channel: number, inverted: boolean) =>
  linkedCell((c, m, d, ch) => setMixerSourceInverted(c, m, d, ch, inverted))(config, mixer, dest, channel);

/** Collega o scollega l'incrocio; lo specchio segue solo se era nello stesso stato. */
export function toggleMixerSourceLinked(config: CamillaConfig, mixer: string, dest: number, channel: number): CamillaConfig {
  const def = config.mixers?.[mixer];
  if (!def) return config;
  const wasOn = findSource(def, dest, channel) !== undefined;
  let next = toggleMixerSource(config, mixer, dest, channel);
  const m = mirrorCell(config, mixer, dest, channel);
  if (m && (findSource(def, m.dest, m.channel) !== undefined) === wasOn) next = toggleMixerSource(next, mixer, m.dest, m.channel);
  return next;
}
