import type { NowPlayingTrack } from "../api/nowPlaying.ts";

/** 83 -> "1:23", 3725 -> "1:02:05". */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * Posizione del brano (secondi) all'istante `nowPerf` (performance.now() del client).
 * In riproduzione si aggiunge il tempo passato da `updated` alla risposta (orologio del server)
 * e quello dalla ricezione a ora (orologio del client): i due orologi non vanno mai confrontati.
 */
export function positionAt(track: NowPlayingTrack, serverNow: number, receivedAt: number, nowPerf: number): number | null {
  if (track.position === null || track.duration === null) return null;
  let pos = track.position;
  if (track.state === "playing") {
    if (track.updated !== null) pos += Math.max(0, serverNow - track.updated) / 1000;
    pos += Math.max(0, nowPerf - receivedAt) / 1000;
  }
  return Math.min(track.duration, Math.max(0, pos));
}
