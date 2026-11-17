import { execFileSync } from "node:child_process";

/**
 * Volume di sistema su Linux tramite `pactl`, il client di PulseAudio. Funziona sia con
 * PulseAudio sia con PipeWire (pipewire-pulse), quindi sulle distribuzioni desktop moderne
 * e su Raspberry Pi OS recente. Serve pactl 14 o più recente (get-sink-volume / get-sink-mute).
 *
 * Qui solo funzioni pure e la verifica di disponibilità; il processo che legge e scrive
 * il volume è volumeReaderPulse.ts.
 */

/** Volume "normale" (100%) di PulseAudio, in unità grezze. */
export const PA_VOLUME_NORM = 65536;

/** Ambiente per pactl: messaggi non tradotti, altrimenti "Mute: no" diventa "Muto: no". */
export function pactlEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, LC_ALL: "C", LANG: "C" };
}

/** Comando pactl da usare: STUDIO_PACTL permette ai test di sostituirlo con un finto. */
export function pactlCommand(env: NodeJS.ProcessEnv = process.env): { file: string; prefix: string[] } {
  const custom = env.STUDIO_PACTL;
  if (!custom) return { file: "pactl", prefix: [] };
  // un finto scritto in JavaScript si avvia con lo stesso Node del server
  if (/\.(mjs|js|ts)$/.test(custom)) return { file: process.execPath, prefix: [custom] };
  return { file: custom, prefix: [] };
}

/**
 * Scalare 0…1 dall'uscita di `pactl get-sink-volume`. Con più canali vale il più alto,
 * come il volume complessivo di PulseAudio. Esempio di uscita:
 *   Volume: front-left: 42597 /  65% / -11.23 dB,   front-right: 42597 /  65% / -11.23 dB
 *           balance 0.00
 * Sopra il 100% (consentito da PulseAudio) si ferma a 1.
 */
export function parseSinkVolume(text: string): number | null {
  const values = [...text.matchAll(/:\s*(\d+)\s*\/\s*\d+%/g)].map((m) => Number(m[1]));
  if (values.length === 0) return null;
  const raw = Math.max(...values);
  if (!Number.isFinite(raw)) return null;
  return Math.min(1, Math.max(0, raw / PA_VOLUME_NORM));
}

/** true/false dall'uscita di `pactl get-sink-mute` ("Mute: yes" / "Mute: no"). */
export function parseSinkMute(text: string): boolean | null {
  const m = /Mute:\s*(yes|no)/i.exec(text);
  return m ? m[1].toLowerCase() === "yes" : null;
}

/**
 * Riga di `pactl subscribe` che può cambiare volume, mute o uscita predefinita:
 *   Event 'change' on sink #56        → volume o mute di un'uscita
 *   Event 'change' on server #-1      → uscita predefinita cambiata
 *   Event 'new' / 'remove' on sink    → uscita collegata o scollegata
 * Gli eventi su sink-input, source, client... non interessano.
 */
export function isVolumeEvent(line: string): boolean {
  return /^Event '(change|new|remove)' on (sink|server) #/.test(line.trim());
}

/** Argomento per `pactl set-sink-volume`: unità grezze, così non dipende dal formato dei decimali. */
export function rawVolumeArg(scalar: number): string {
  const clamped = Math.min(1, Math.max(0, scalar));
  return String(Math.round(clamped * PA_VOLUME_NORM));
}

/** pactl è installato e risponde? (controllo una volta sola, all'avvio del server) */
export function hasPactl(env: NodeJS.ProcessEnv = process.env): boolean {
  const { file, prefix } = pactlCommand(env);
  try {
    execFileSync(file, [...prefix, "--version"], { env: pactlEnv(env), stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}
