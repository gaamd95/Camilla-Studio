// Camilla Studio - coppie stereo (issue #14): due canali qualsiasi, d'ingresso o d'uscita,
// collegati come su una console. Con la coppia collegata mute, guadagno della striscia e incroci
// del mixer valgono per tutti e due.
//
// CamillaDSP non ha un campo "stereo": le coppie stanno in una riga della `description` della
// config, così viaggiano con il file (backup, altri PC, Annulla):
//     studio-stereo: in 1+2; out 1+2, 5+9
// (canali contati da 1). Il resto della description è il testo dell'utente: le pagine mostrano e
// modificano solo quello (`descriptionText` / `withDescriptionText`).

import type { CamillaConfig } from "../types/camilla.ts";

export type Side = "capture" | "playback";
export type Pair = [number, number];
export interface StereoPairs {
  capture: Pair[];
  playback: Pair[];
}

const PREFIX = "studio-stereo:";
const isMarker = (line: string) => line.trim().toLowerCase().startsWith(PREFIX);

/** Coppie lette dalla description (vuote se non c'è la riga). */
export function parseStereo(description: string | null | undefined): StereoPairs {
  const out: StereoPairs = { capture: [], playback: [] };
  const line = (description ?? "").split(/\r?\n/).find(isMarker);
  if (!line) return out;
  for (const part of line.trim().slice(PREFIX.length).split(";")) {
    const m = /^\s*(in|out)\s+(.*)$/i.exec(part);
    if (!m) continue;
    const side: Side = m[1].toLowerCase() === "in" ? "capture" : "playback";
    for (const pair of m[2].split(",")) {
      const p = /^\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(pair);
      if (!p) continue;
      const a = Number(p[1]) - 1;
      const b = Number(p[2]) - 1;
      if (a >= 0 && b >= 0 && a !== b) out[side].push(a < b ? [a, b] : [b, a]);
    }
  }
  return out;
}

/** La riga del marcatore, o "" se non ci sono coppie. */
export function formatStereo(pairs: StereoPairs): string {
  const part = (label: string, list: Pair[]) =>
    list.length === 0 ? null : `${label} ${list.map(([a, b]) => `${a + 1}+${b + 1}`).join(", ")}`;
  const parts = [part("in", pairs.capture), part("out", pairs.playback)].filter(Boolean);
  return parts.length === 0 ? "" : `${PREFIX} ${parts.join("; ")}`;
}

/** Il testo della description scritto dall'utente, senza la riga delle coppie. */
export function descriptionText(description: string | null | undefined): string | null {
  if (description == null) return null;
  const text = description
    .split(/\r?\n/)
    .filter((l) => !isMarker(l))
    .join("\n")
    .trim();
  return text === "" ? null : text;
}

/** Description con il testo dell'utente `text` e la riga delle coppie già presente in `current`. */
export function withDescriptionText(current: string | null | undefined, text: string | null | undefined): string | null {
  return joinDescription(text, formatStereo(parseStereo(current)));
}

function joinDescription(text: string | null | undefined, marker: string): string | null {
  const body = (text ?? "").trim();
  const all = [body, marker].filter((s) => s !== "").join("\n");
  return all === "" ? null : all;
}

export function stereoPairs(config: CamillaConfig | null | undefined): StereoPairs {
  return parseStereo(config?.description);
}

/** La riga delle coppie della config ("" se nessuna): per capire se è cambiata. */
export function stereoMarker(config: CamillaConfig | null | undefined): string {
  return formatStereo(stereoPairs(config));
}

/** Il canale collegato in stereo a `ch`, o null. */
export function partnerOf(config: CamillaConfig | null | undefined, side: Side, ch: number): number | null {
  for (const [a, b] of stereoPairs(config)[side]) {
    if (a === ch) return b;
    if (b === ch) return a;
  }
  return null;
}

function withPairs(config: CamillaConfig, pairs: StereoPairs): CamillaConfig {
  return { ...config, description: joinDescription(descriptionText(config.description), formatStereo(pairs)) };
}

/** Collega `a` e `b` in stereo (ciascuno esce da una coppia precedente). */
export function linkStereo(config: CamillaConfig, side: Side, a: number, b: number): CamillaConfig {
  if (a === b) return config;
  const pairs = stereoPairs(config);
  const others = pairs[side].filter(([x, y]) => x !== a && y !== a && x !== b && y !== b);
  const pair: Pair = a < b ? [a, b] : [b, a];
  const list = [...others, pair].sort((p, q) => p[0] - q[0]);
  return withPairs(config, { ...pairs, [side]: list });
}

/** Scollega il canale `ch` dalla sua coppia. */
export function unlinkStereo(config: CamillaConfig, side: Side, ch: number): CamillaConfig {
  const pairs = stereoPairs(config);
  const list = pairs[side].filter(([x, y]) => x !== ch && y !== ch);
  if (list.length === pairs[side].length) return config;
  return withPairs(config, { ...pairs, [side]: list });
}
