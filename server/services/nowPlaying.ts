import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasPlayerctl } from "./mpris.ts";

/**
 * Brano in riproduzione sul PC di Studio, con i comandi play/pausa, avanti, indietro e posizione.
 * Un processo separato per sistema operativo legge i dati e scrive righe JSON (stesso protocollo
 * per tutti):
 *   - Windows: nowPlayingReader.ps1 (System Media Transport Controls)
 *   - Linux:   nowPlayingReaderMpris.ts (MPRIS tramite playerctl)
 *   - macOS:   non ancora (dalla 15.4 MediaRemote non è più accessibile alle app di terze parti)
 * Il lettore resta acceso solo mentre qualcuno guarda la vista Ascolto (watch()).
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WINDOWS_READER = path.join(HERE, "nowPlayingReader.ps1");
const MPRIS_READER = path.join(HERE, "nowPlayingReaderMpris.ts");

export type NowPlayingBackend = "windows" | "mpris";
export type NowPlayingAction = "play_pause" | "next" | "previous" | "seek";
export const NOW_PLAYING_ACTIONS: readonly NowPlayingAction[] = ["play_pause", "next", "previous", "seek"];

export interface NowPlayingTrack {
  state: "playing" | "paused" | "stopped";
  /** Identificativo dell'app sul sistema (es. "Spotify.exe", "spotify"). */
  app: string;
  /** Nome leggibile dell'app (es. "Spotify"). */
  app_name: string;
  title: string;
  artist: string;
  album: string;
  /** Secondi dall'inizio del brano al momento `updated`; null se l'app non lo dice. */
  position: number | null;
  duration: number | null;
  /** Istante (ms epoch, orologio del server) a cui si riferisce `position`. */
  updated: number | null;
  /** Versione della copertina corrente (vedi art()); null senza copertina. */
  art_id: number | null;
  can: { play_pause: boolean; next: boolean; previous: boolean; seek: boolean };
}

export type NowPlayingLine =
  | { kind: "art"; id: number; type: string; data: Buffer }
  | { kind: "state"; track: NowPlayingTrack | null; error?: string };

export interface NowPlayingStatus {
  /** false se il sistema non ha un modo di leggere il brano: la funzione non esiste. */
  available: boolean;
  backend: NowPlayingBackend | null;
  reader: "stopped" | "running" | "restarting";
  track: NowPlayingTrack | null;
  /** Orologio del server, per calcolare la posizione corrente lato client. */
  now: number;
  error: string | null;
}

export class NowPlayingError extends Error {}

const KNOWN_APPS: Array<[RegExp, string]> = [
  [/applemusic|apple\s*music/i, "Apple Music"],
  [/spotify/i, "Spotify"],
  [/tidal/i, "TIDAL"],
  [/qobuz/i, "Qobuz"],
  [/deezer/i, "Deezer"],
  [/amazon.*music/i, "Amazon Music"],
  [/youtube\s*music/i, "YouTube Music"],
  [/foobar/i, "foobar2000"],
  [/musicbee/i, "MusicBee"],
  [/roon/i, "Roon"],
  [/plexamp/i, "Plexamp"],
  [/vlc/i, "VLC"],
  [/^chrom(e|ium)/i, "Chrome"],
  [/msedge/i, "Edge"],
  [/firefox|^308046B0AF4A39CB$/i, "Firefox"],
  [/zunemusic|groove|media\s*player/i, "Media Player"],
  [/rhythmbox/i, "Rhythmbox"],
  [/mpv/i, "mpv"],
];

/** Nome leggibile dall'identificativo dell'app (AUMID su Windows, nome MPRIS su Linux). */
export function appName(id: string): string {
  for (const [pattern, name] of KNOWN_APPS) if (pattern.test(id)) return name;
  // "Editore.App_hash!App" -> "App"; "programma.exe" -> "programma"
  const base = id.split("!").pop()?.replace(/\.exe$/i, "").split(".").pop() ?? id;
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "";
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const seconds = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Interpreta una riga del lettore; null se non è valida. */
export function parseNowPlayingLine(line: string): NowPlayingLine | null {
  const raw = line.trim();
  if (!raw.startsWith("{")) return null;
  let input: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    input = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (input.art && typeof input.art === "object") {
    const art = input.art as Record<string, unknown>;
    if (typeof art.id !== "number" || typeof art.data !== "string") return null;
    const type = typeof art.type === "string" && /^image\/[\w.+-]+$/.test(art.type) ? art.type : "image/jpeg";
    return { kind: "art", id: art.id, type, data: Buffer.from(art.data, "base64") };
  }

  const error = typeof input.error === "string" ? input.error : undefined;
  const state = input.state;
  if (state !== "playing" && state !== "paused" && state !== "stopped") {
    return state === "none" ? { kind: "state", track: null, ...(error ? { error } : {}) } : null;
  }

  let artist = text(input.artist);
  let album = text(input.album);
  // Apple Music su Windows mette "Artista — Album" nel campo artista e lascia vuoto l'album
  const dash = artist.lastIndexOf(" — ");
  if (!album && dash > 0) {
    album = artist.slice(dash + 3).trim();
    artist = artist.slice(0, dash).trim();
  }

  const duration = seconds(input.duration);
  const position = duration === null ? null : seconds(input.position);
  const can = (input.can && typeof input.can === "object" ? input.can : {}) as Record<string, unknown>;
  const app = text(input.app);
  return {
    kind: "state",
    track: {
      state,
      app,
      app_name: appName(app),
      title: text(input.title),
      artist,
      album,
      position: position === null ? null : Math.min(position, duration ?? position),
      duration: duration && duration > 0 ? duration : null,
      updated: position !== null && typeof input.updated === "number" ? input.updated : null,
      art_id: typeof input.art_id === "number" ? input.art_id : null,
      can: {
        play_pause: can.play_pause === true,
        next: can.next === true,
        previous: can.previous === true,
        seek: can.seek === true && duration !== null && duration > 0,
      },
    },
  };
}

export interface NowPlayingTimings {
  /** Per quanto il lettore resta acceso dopo l'ultima richiesta. */
  watchMs: number;
  restartMinMs: number;
  restartMaxMs: number;
  /** Senza righe per questo tempo il lettore è considerato bloccato e viene riavviato. */
  silenceMs: number;
}

const DEFAULT_TIMINGS: NowPlayingTimings = {
  watchMs: 15_000,
  restartMinMs: 1000,
  restartMaxMs: 30_000,
  silenceMs: 20_000,
};

export interface NowPlayingOptions {
  platform?: NodeJS.Platform;
  /** Sostituibile nei test: deve restituire un processo che scrive righe JSON su stdout. */
  spawnReader?: () => ChildProcess;
  /** Linux: playerctl è presente? (sostituibile nei test) */
  hasMpris?: () => boolean;
  log?: { info: (m: string) => void; warn: (m: string) => void };
  timings?: Partial<NowPlayingTimings>;
}

function spawnWindowsReader(): ChildProcess {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const exe = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return spawn(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", WINDOWS_READER], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function spawnMprisReader(): ChildProcess {
  return spawn(process.execPath, [MPRIS_READER], { stdio: ["pipe", "pipe", "pipe"] });
}

export class NowPlaying {
  readonly available: boolean;
  readonly backend: NowPlayingBackend | null;
  private readonly spawnReader: () => ChildProcess;
  private readonly log: NonNullable<NowPlayingOptions["log"]>;
  private readonly timings: NowPlayingTimings;

  private started = false;
  private watchUntil = 0;
  private watchTimer: NodeJS.Timeout | null = null;
  private reader: ChildProcess | null = null;
  private readerStartedAt = 0;
  private restartDelay: number;
  private restartTimer: NodeJS.Timeout | null = null;
  private silenceTimer: NodeJS.Timeout | null = null;
  private track: NowPlayingTrack | null = null;
  /** Copertina corrente: `readerId` è il numero dato dal lettore, `id` quello pubblico. */
  private artwork: { readerId: number; id: number; type: string; data: Buffer } | null = null;
  /**
   * Numeri pubblici delle copertine: partono dall'orologio, così non si ripetono dopo un riavvio
   * del lettore o del server (il browser tiene in cache l'URL con la versione).
   */
  private artSeq = Date.now();
  private error: string | null = null;

  constructor(options: NowPlayingOptions = {}) {
    const platform = options.platform ?? process.platform;
    this.backend =
      platform === "win32" ? "windows" : platform === "linux" && (options.hasMpris ?? hasPlayerctl)() ? "mpris" : null;
    this.available = this.backend !== null;
    this.spawnReader = options.spawnReader ?? (this.backend === "mpris" ? spawnMprisReader : spawnWindowsReader);
    this.log = options.log ?? { info: () => {}, warn: () => {} };
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.restartDelay = this.timings.restartMinMs;
  }

  /** Da chiamare una volta, a server avviato: da qui watch() può accendere il lettore. */
  start(): void {
    this.started = true;
  }

  /** Ferma il lettore e non lo riaccende più (chiusura del server). */
  stop(): void {
    this.started = false;
    this.watchUntil = 0;
    this.clearTimer("watchTimer");
    this.stopReader();
  }

  /** Tiene acceso il lettore per un po': lo chiama ogni lettura dello stato dalla vista Ascolto. */
  watch(): void {
    if (!this.available || !this.started) return;
    this.watchUntil = Date.now() + this.timings.watchMs;
    this.clearTimer("watchTimer");
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      if (Date.now() >= this.watchUntil) this.stopReader();
    }, this.timings.watchMs + 50);
    this.watchTimer.unref?.();
    if (!this.reader && !this.restartTimer) this.startReader();
  }

  status(): NowPlayingStatus {
    return {
      available: this.available,
      backend: this.backend,
      reader: this.reader ? "running" : this.restartTimer ? "restarting" : "stopped",
      track: this.track,
      now: Date.now(),
      error: this.error,
    };
  }

  /** Copertina del brano corrente, se `id` è quella attuale. */
  art(id?: number): { type: string; data: Buffer } | null {
    if (!this.artwork || !this.track || this.track.art_id !== this.artwork.id) return null;
    if (id !== undefined && id !== this.artwork.id) return null;
    return { type: this.artwork.type, data: this.artwork.data };
  }

  /** Inoltra un comando al lettore. Lancia NowPlayingError se non c'è nulla da comandare. */
  command(action: NowPlayingAction, position?: number): void {
    if (!NOW_PLAYING_ACTIONS.includes(action)) throw new NowPlayingError("Comando non valido");
    const track = this.track;
    if (!this.reader?.stdin || !track) throw new NowPlayingError("Nessun brano in riproduzione");
    if (!track.can[action]) throw new NowPlayingError("Comando non disponibile per questo lettore");
    const message: Record<string, unknown> = { cmd: action };
    if (action === "seek") {
      if (typeof position !== "number" || !Number.isFinite(position) || position < 0) {
        throw new NowPlayingError("Posizione non valida");
      }
      message.position = Math.min(position, track.duration ?? position);
    }
    this.reader.stdin.write(JSON.stringify(message) + "\n");
  }

  private clearTimer(name: "watchTimer" | "restartTimer" | "silenceTimer"): void {
    const timer = this[name];
    if (timer) clearTimeout(timer);
    this[name] = null;
  }

  private wanted(): boolean {
    return this.started && Date.now() < this.watchUntil;
  }

  private armSilenceTimer(child: ChildProcess): void {
    this.clearTimer("silenceTimer");
    this.silenceTimer = setTimeout(() => {
      if (this.reader !== child) return;
      this.log.warn("Brano in riproduzione: il lettore non risponde, riavvio");
      child.kill();
    }, this.timings.silenceMs);
    this.silenceTimer.unref?.();
  }

  private startReader(): void {
    this.clearTimer("restartTimer");
    let child: ChildProcess;
    try {
      child = this.spawnReader();
    } catch (err) {
      this.error = `Avvio del lettore non riuscito: ${(err as Error).message}`;
      this.scheduleRestart();
      return;
    }
    this.reader = child;
    this.readerStartedAt = Date.now();
    this.armSilenceTimer(child);

    let buffer = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (this.reader !== child) return;
      this.armSilenceTimer(child);
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const parsed = parseNowPlayingLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (parsed) this.onLine(parsed);
        newline = buffer.indexOf("\n");
      }
      // una riga senza fine non deve crescere senza limite (le copertine stanno sotto i 3 MB)
      if (buffer.length > 4 * 1024 * 1024) buffer = "";
    });
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-600);
    });
    child.stdin?.on("error", () => {});

    let finished = false;
    const finish = (code: number | null, err?: Error) => {
      if (finished) return;
      finished = true;
      if (this.reader !== child) return;
      this.reader = null;
      this.track = null;
      this.artwork = null;
      this.clearTimer("silenceTimer");
      if (!this.wanted()) return;
      const detail = err?.message ?? (stderr.trim().split("\n").pop() || `codice ${code}`);
      this.error = code === 2 ? "Brano in riproduzione non supportato su questo sistema" : `Lettore terminato: ${detail}`;
      this.log.warn(`Brano in riproduzione: ${this.error}`);
      // un lettore rimasto su a lungo riparte subito, uno che cade di continuo aspetta sempre di più
      if (Date.now() - this.readerStartedAt > 30_000) this.restartDelay = this.timings.restartMinMs;
      this.scheduleRestart(code === 2);
    };
    child.on("error", (err) => finish(null, err));
    child.on("exit", (code) => finish(code));
  }

  private scheduleRestart(slow = false): void {
    if (!this.wanted()) return;
    const delay = slow ? this.timings.restartMaxMs : this.restartDelay;
    this.restartDelay = Math.min(this.timings.restartMaxMs, this.restartDelay * 2);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.wanted()) this.startReader();
    }, delay);
    this.restartTimer.unref?.();
  }

  private stopReader(): void {
    this.clearTimer("restartTimer");
    this.clearTimer("silenceTimer");
    const child = this.reader;
    this.reader = null;
    this.track = null;
    this.artwork = null;
    if (child) {
      // chiudere stdin basta a far uscire il lettore; kill come rete di sicurezza
      child.stdin?.end();
      setTimeout(() => child.kill(), 1000).unref?.();
    }
  }

  private onLine(line: NowPlayingLine): void {
    if (line.kind === "art") {
      this.artwork = { readerId: line.id, id: ++this.artSeq, type: line.type, data: line.data };
      return;
    }
    this.error = line.error ?? null;
    const track = line.track;
    if (track) track.art_id = this.artwork && track.art_id === this.artwork.readerId ? this.artwork.id : null;
    this.track = track;
  }
}
