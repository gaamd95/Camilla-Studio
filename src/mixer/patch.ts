import { findSource, isDestMuted, mixerMuteState, sourceDb } from "../pipeline/edit.ts";
import type { Mixer } from "../types/camilla.ts";

/** Estremi della scala visiva dei punti (dB). */
export const PATCH_MIN_DB = -60;
export const PATCH_MAX_DB = 12;

export interface PatchCell {
  dest: number;
  channel: number;
  connected: boolean;
  /** Guadagno in dB (-Infinity se nullo); 0 se non collegato. */
  db: number;
  inverted: boolean;
  /** Mute della sorgente. */
  mute: boolean;
  /** Mute dell'uscita (della voce di `mapping` che contiene la sorgente). */
  rowMute: boolean;
  /** L'incrocio non suona: mute della sorgente o dell'uscita. */
  muted: boolean;
}

/** Modello righe (uscite) x colonne (ingressi) del mixer. */
export function patchCells(mixer: Mixer): PatchCell[][] {
  return Array.from({ length: mixer.channels.out }, (_, dest) => {
    return Array.from({ length: mixer.channels.in }, (_, channel) => {
      const source = findSource(mixer, dest, channel);
      const mute = mixerMuteState(mixer, dest, channel);
      return {
        dest,
        channel,
        connected: source !== undefined,
        db: source ? sourceDb(source) : 0,
        inverted: source?.inverted === true,
        mute: mute.source,
        rowMute: mute.dest,
        muted: mute.muted,
      };
    });
  });
}

/** Uscite del mixer mute a livello di destinazione (stesso criterio in Matrice e Pipeline). */
export function mutedOutputs(mixer: Mixer): boolean[] {
  return Array.from({ length: mixer.channels.out }, (_, dest) => isDestMuted(mixer, dest));
}

/** Da dB a 0..1 sulla scala -60..+12 (anche per -Infinity). */
export function gainFraction(db: number): number {
  if (!Number.isFinite(db)) return db > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, (db - PATCH_MIN_DB) / (PATCH_MAX_DB - PATCH_MIN_DB)));
}

/** Pieno al livello 0 dB (1), sotto scende fino a un minimo ancora visibile. */
export function gainBrightness(db: number): number {
  const f = gainFraction(db);
  const unity = gainFraction(0);
  return f >= unity ? 1 : 0.3 + 0.7 * (f / unity);
}

/** Testo del guadagno: "0", "-3", "-3.5", "+2", "-inf". */
export function formatGain(db: number): string {
  if (!Number.isFinite(db)) return db > 0 ? "+∞" : "−∞";
  const r = Math.round(db * 10) / 10;
  if (r === 0) return "0";
  const s = Number.isInteger(r) ? String(r) : r.toFixed(1);
  return r > 0 ? `+${s}` : s.replace("-", "−");
}
