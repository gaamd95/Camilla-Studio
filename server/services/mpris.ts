import { execFileSync } from "node:child_process";

/**
 * Brano in riproduzione su Linux tramite MPRIS (lo standard D-Bus dei lettori: Spotify, Firefox,
 * Chromium, VLC, Rhythmbox, mpv con plugin…), letto con `playerctl`.
 *
 * Qui solo funzioni pure e la verifica di disponibilità; il processo che legge e comanda è
 * nowPlayingReaderMpris.ts.
 */

/** Separatore dei campi nel formato di playerctl: un carattere che non compare nei titoli. */
export const SEP = "\u001f";

/** Campi richiesti a `playerctl metadata --format`, nell'ordine di parsePlayerctl. */
export const PLAYERCTL_FORMAT = [
  "{{status}}",
  "{{playerName}}",
  "{{xesam:title}}",
  "{{artist}}",
  "{{xesam:album}}",
  "{{position}}",
  "{{mpris:length}}",
  "{{mpris:artUrl}}",
].join(SEP);

/** Comando playerctl da usare: STUDIO_PLAYERCTL permette ai test di sostituirlo con un finto. */
export function playerctlCommand(env: NodeJS.ProcessEnv = process.env): { file: string; prefix: string[] } {
  const custom = env.STUDIO_PLAYERCTL;
  if (!custom) return { file: "playerctl", prefix: [] };
  if (/\.(mjs|js|ts)$/.test(custom)) return { file: process.execPath, prefix: [custom] };
  return { file: custom, prefix: [] };
}

/** true se playerctl è installato (non serve che ci sia un lettore attivo). */
export function hasPlayerctl(): boolean {
  const { file, prefix } = playerctlCommand();
  try {
    execFileSync(file, [...prefix, "--version"], { stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export interface MprisTrack {
  state: "playing" | "paused" | "stopped";
  player: string;
  title: string;
  artist: string;
  album: string;
  /** Secondi; null se il lettore non li fornisce. */
  position: number | null;
  duration: number | null;
  artUrl: string | null;
}

/** Microsecondi (stringa di playerctl) -> secondi con due decimali; null se mancano. */
function micros(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  return Math.round(Number(text) / 10_000) / 100;
}

/** Interpreta una riga prodotta con PLAYERCTL_FORMAT; null se non è valida. */
export function parsePlayerctl(line: string): MprisTrack | null {
  const parts = line.replace(/\r?\n$/, "").split(SEP);
  if (parts.length < 8) return null;
  const [status, player, title, artist, album, position, length, artUrl] = parts;
  const state = status === "Playing" ? "playing" : status === "Paused" ? "paused" : status === "Stopped" ? "stopped" : null;
  if (!state) return null;
  const duration = micros(length);
  return {
    state,
    player,
    title,
    artist,
    album,
    position: duration === null ? null : micros(position),
    duration: duration && duration > 0 ? duration : null,
    artUrl: artUrl.trim() || null,
  };
}

/** Tipo MIME di una copertina dal nome del file. */
export function imageType(file: string): string {
  const ext = file.toLowerCase().split(".").pop() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "image/jpeg";
}
