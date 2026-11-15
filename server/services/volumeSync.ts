import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import type { StateStore } from "./stateStore.ts";
import { VOLUME_TARGETS, rangeError } from "./systemSettings.ts";
import type { VolumeSyncSettings, VolumeTarget } from "./systemSettings.ts";

/** Con Windows allo 0% si manda questo valore, come faceva volume_sync.py: silenzio. */
export const SILENCE_DB = -100;

const READER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "volumeReader.ps1");

/**
 * Mappa lo scalare di Windows (0…1, già percettivo) sui dB di CamillaDSP in modo
 * lineare: 0% → db_min, 100% → db_max. A zero esatto va in silenzio.
 */
export function scalarToDb(scalar: number, dbMin: number, dbMax: number): number {
  if (!(scalar > 0)) return SILENCE_DB;
  const db = dbMin + (dbMax - dbMin) * Math.min(1, scalar);
  return Math.round(db * 10) / 10;
}

/** Comandi websocket per il fader scelto: Main usa SetVolume/SetMute, gli Aux i comandi per indice. */
export function volumeCommand(target: VolumeTarget, db: number): object {
  const index = VOLUME_TARGETS.indexOf(target);
  return index === 0 ? { SetVolume: db } : { SetFaderVolume: [index, db] };
}
export function muteCommand(target: VolumeTarget, muted: boolean): object {
  const index = VOLUME_TARGETS.indexOf(target);
  return index === 0 ? { SetMute: muted } : { SetFaderMute: [index, muted] };
}

export interface VolumeReading {
  scalar: number | null;
  muted: boolean | null;
  device: string | null;
  error?: string;
}

/** Interpreta una riga del lettore PowerShell; null se non è una lettura valida. */
export function parseReading(line: string): VolumeReading | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  const scalar =
    typeof input.scalar === "number" && Number.isFinite(input.scalar)
      ? Math.min(1, Math.max(0, input.scalar))
      : null;
  return {
    scalar,
    muted: scalar !== null && typeof input.muted === "boolean" ? input.muted : null,
    device: typeof input.device === "string" ? input.device : null,
    ...(typeof input.error === "string" ? { error: input.error } : {}),
  };
}

export class VolumeSyncError extends Error {}

export type ReaderState = "stopped" | "running" | "restarting";

export interface VolumeSyncStatus {
  /** false fuori da Windows: la funzione non esiste. */
  available: boolean;
  enabled: boolean;
  db_min: number;
  db_max: number;
  target: VolumeTarget;
  reader: ReaderState;
  /** Ultima lettura del volume di Windows, null se il lettore non ha ancora risposto. */
  windows: { scalar: number; percent: number; muted: boolean; device: string | null } | null;
  /** dB corrispondenti alla lettura con il range attuale. */
  db: number | null;
  camilla_connected: boolean;
  last_sent: { db: number | null; muted: boolean | null; at: number } | null;
  error: string | null;
}

export interface VolumeSyncLogger {
  info: (message: string) => void;
  warn: (message: string) => void;
}

export interface VolumeSyncTimings {
  restartMinMs: number;
  restartMaxMs: number;
  /** Dopo quanto un lettore rimasto in piedi azzera l'attesa tra i riavvii. */
  stableMs: number;
  reconnectMinMs: number;
  reconnectMaxMs: number;
  /** Per quanto il lettore resta acceso dopo l'ultima richiesta di anteprima. */
  watchMs: number;
  /** Senza righe per questo tempo il lettore è considerato bloccato e viene riavviato. */
  silenceMs: number;
}

const DEFAULT_TIMINGS: VolumeSyncTimings = {
  restartMinMs: 1000,
  restartMaxMs: 30_000,
  stableMs: 30_000,
  reconnectMinMs: 1000,
  reconnectMaxMs: 10_000,
  watchMs: 15_000,
  silenceMs: 20_000,
};

export interface VolumeSyncOptions {
  camillaUrl: string;
  settings: VolumeSyncSettings;
  state?: StateStore;
  platform?: NodeJS.Platform;
  /** Sostituibile nei test: deve restituire un processo che scrive righe JSON su stdout. */
  spawnReader?: () => ChildProcess;
  log?: VolumeSyncLogger;
  timings?: Partial<VolumeSyncTimings>;
}

function spawnPowerShellReader(): ChildProcess {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const exe = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return spawn(
    exe,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", READER_SCRIPT],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
  );
}

/**
 * Riporta il volume master di Windows su un fader di CamillaDSP.
 * Un processo PowerShell nascosto legge il volume; qui lo si converte in dB e lo si
 * invia su una connessione websocket dedicata, solo quando cambia.
 */
export class VolumeSync {
  readonly available: boolean;
  private readonly camillaUrl: string;
  private readonly state: StateStore | undefined;
  private readonly spawnReader: () => ChildProcess;
  private readonly log: VolumeSyncLogger;
  private readonly timings: VolumeSyncTimings;

  private enabled: boolean;
  private dbMin: number;
  private dbMax: number;
  private readonly target: VolumeTarget;

  private started = false;
  private watchUntil = 0;
  private watchTimer: NodeJS.Timeout | null = null;

  private reader: ChildProcess | null = null;
  private readerStartedAt = 0;
  private readerDelay: number;
  private readerTimer: NodeJS.Timeout | null = null;
  private silenceTimer: NodeJS.Timeout | null = null;
  private reading: VolumeReading | null = null;

  private socket: WebSocket | null = null;
  private socketOpen = false;
  private socketDelay: number;
  private socketTimer: NodeJS.Timeout | null = null;
  private sentDb: number | null = null;
  private sentMuted: boolean | null = null;
  private lastSent: VolumeSyncStatus["last_sent"] = null;
  private error: string | null = null;

  constructor(options: VolumeSyncOptions) {
    this.available = (options.platform ?? process.platform) === "win32";
    this.camillaUrl = options.camillaUrl;
    this.state = options.state;
    this.spawnReader = options.spawnReader ?? spawnPowerShellReader;
    this.log = options.log ?? { info: () => {}, warn: () => {} };
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.readerDelay = this.timings.restartMinMs;
    this.socketDelay = this.timings.reconnectMinMs;

    const saved = options.state?.get().volume_sync ?? {};
    this.enabled = this.available && (saved.enabled ?? options.settings.enabled);
    this.dbMin = options.settings.db_min;
    this.dbMax = options.settings.db_max;
    if (rangeError(saved.db_min ?? this.dbMin, saved.db_max ?? this.dbMax) === null) {
      this.dbMin = saved.db_min ?? this.dbMin;
      this.dbMax = saved.db_max ?? this.dbMax;
    }
    this.target = options.settings.target;
  }

  /** Da chiamare una volta, a server avviato. */
  start(): void {
    this.started = true;
    this.apply();
  }

  /** Ferma lettore e connessione; lo stato salvato non cambia. */
  stop(): void {
    this.started = false;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = null;
    this.apply();
  }

  /** Tiene acceso il lettore per un po' anche a funzione spenta (anteprima nell'interfaccia). */
  watch(): void {
    if (!this.available || !this.started) return;
    this.watchUntil = Date.now() + this.timings.watchMs;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      this.apply();
    }, this.timings.watchMs + 50);
    this.watchTimer.unref?.();
    this.apply();
  }

  /** Cambia interruttore e/o range a caldo e li salva in data/state.json. */
  configure(patch: { enabled?: boolean; db_min?: number; db_max?: number }): void {
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
      throw new VolumeSyncError(`"enabled" deve essere true o false`);
    }
    if (patch.enabled && !this.available) {
      throw new VolumeSyncError("La sincronizzazione del volume è disponibile solo su Windows");
    }
    const dbMin = patch.db_min ?? this.dbMin;
    const dbMax = patch.db_max ?? this.dbMax;
    const error = rangeError(dbMin, dbMax);
    if (error) throw new VolumeSyncError(error);

    this.dbMin = dbMin;
    this.dbMax = dbMax;
    if (patch.enabled !== undefined) this.enabled = patch.enabled;
    this.state?.update({
      volume_sync: { enabled: this.enabled, db_min: this.dbMin, db_max: this.dbMax },
    });
    this.apply();
    this.push();
  }

  status(): VolumeSyncStatus {
    const reading = this.reading;
    const hasVolume = reading !== null && reading.scalar !== null;
    return {
      available: this.available,
      enabled: this.enabled,
      db_min: this.dbMin,
      db_max: this.dbMax,
      target: this.target,
      reader: this.reader ? "running" : this.readerTimer ? "restarting" : "stopped",
      windows: hasVolume
        ? {
            scalar: reading.scalar as number,
            percent: Math.round((reading.scalar as number) * 100),
            muted: reading.muted ?? false,
            device: reading.device,
          }
        : null,
      db: hasVolume ? scalarToDb(reading.scalar as number, this.dbMin, this.dbMax) : null,
      camilla_connected: this.socketOpen,
      last_sent: this.lastSent,
      error: this.error ?? (reading?.error ? this.describeReaderError(reading.error) : null),
    };
  }

  private describeReaderError(error: string): string {
    return error === "no_device" ? "Nessun dispositivo di uscita predefinito in Windows" : error;
  }

  /** Allinea lettore e connessione a ciò che serve in questo momento. */
  private apply(): void {
    const active = this.started && this.available;
    const wantReader = active && (this.enabled || Date.now() < this.watchUntil);
    const wantSocket = active && this.enabled;

    if (wantReader) {
      if (!this.reader && !this.readerTimer) this.startReader();
    } else {
      this.stopReader();
    }
    if (wantSocket) {
      if (!this.socket && !this.socketTimer) this.connect();
    } else {
      this.disconnect();
    }
  }

  // ---- lettore PowerShell ----

  private startReader(): void {
    let child: ChildProcess;
    try {
      child = this.spawnReader();
    } catch (err) {
      this.readerFailed(`Avvio del lettore del volume non riuscito: ${(err as Error).message}`);
      return;
    }
    this.reader = child;
    this.readerStartedAt = Date.now();
    this.armSilenceTimer();

    let buffer = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (this.reader !== child) return;
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const reading = parseReading(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (reading) this.onReading(reading);
        newline = buffer.indexOf("\n");
      }
    });
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-600);
    });
    // Se il lettore muore, la scrittura su stdin fallisce: non deve far cadere il server.
    child.stdin?.on("error", () => {});

    let finished = false;
    const finish = (reason: string) => {
      if (finished) return;
      finished = true;
      if (this.reader !== child) return;
      this.reader = null;
      const detail = stderr.trim().split(/\r?\n/)[0];
      this.readerFailed(`Il lettore del volume si è fermato (${reason})${detail ? `: ${detail}` : ""}`);
    };
    child.on("error", (err) => finish(err.message));
    child.on("exit", (code, signal) => finish(signal ? `segnale ${signal}` : `codice ${code}`));
  }

  private readerFailed(message: string): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    this.reading = null;
    this.error = message;
    this.log.warn(message);
    if (Date.now() - this.readerStartedAt >= this.timings.stableMs) {
      this.readerDelay = this.timings.restartMinMs;
    }
    const delay = this.readerDelay;
    this.readerDelay = Math.min(this.timings.restartMaxMs, this.readerDelay * 2);
    this.readerTimer = setTimeout(() => {
      this.readerTimer = null;
      this.apply();
    }, delay);
    this.readerTimer.unref?.();
  }

  private stopReader(): void {
    if (this.readerTimer) clearTimeout(this.readerTimer);
    this.readerTimer = null;
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    this.readerDelay = this.timings.restartMinMs;
    const child = this.reader;
    if (!child) return;
    this.reader = null;
    this.reading = null;
    this.error = null;
    killReader(child);
  }

  private armSilenceTimer(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      const child = this.reader;
      if (!child) return;
      this.reader = null;
      killReader(child);
      this.readerFailed("Il lettore del volume non risponde");
    }, this.timings.silenceMs);
    this.silenceTimer.unref?.();
  }

  private onReading(reading: VolumeReading): void {
    this.armSilenceTimer();
    this.reading = reading;
    if (this.error?.startsWith("Il lettore") || this.error?.startsWith("Avvio del lettore")) {
      this.error = null;
    }
    this.push();
  }

  // ---- connessione a CamillaDSP ----

  private connect(): void {
    const socket = new WebSocket(this.camillaUrl, { perMessageDeflate: false, handshakeTimeout: 5000 });
    this.socket = socket;
    socket.on("open", () => {
      if (this.socket !== socket) return;
      this.socketOpen = true;
      this.socketDelay = this.timings.reconnectMinMs;
      // Dopo una (ri)connessione CamillaDSP può avere un altro volume: si rimanda tutto.
      this.sentDb = null;
      this.sentMuted = null;
      this.log.info("Sincronizzazione volume: collegato a CamillaDSP");
      this.push();
    });
    socket.on("message", (data) => {
      if (this.socket !== socket) return;
      this.onReply(data.toString());
    });
    socket.on("error", () => {
      // la chiusura che segue fa ripartire il tentativo
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.socketOpen = false;
      const delay = this.socketDelay;
      this.socketDelay = Math.min(this.timings.reconnectMaxMs, this.socketDelay * 2);
      this.socketTimer = setTimeout(() => {
        this.socketTimer = null;
        this.apply();
      }, delay);
      this.socketTimer.unref?.();
    });
  }

  private disconnect(): void {
    if (this.socketTimer) clearTimeout(this.socketTimer);
    this.socketTimer = null;
    this.socketDelay = this.timings.reconnectMinMs;
    const socket = this.socket;
    this.socket = null;
    this.socketOpen = false;
    this.sentDb = null;
    this.sentMuted = null;
    if (!socket) return;
    if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    else socket.close();
  }

  private onReply(text: string): void {
    let reply: unknown;
    try {
      reply = JSON.parse(text);
    } catch {
      return;
    }
    if (!reply || typeof reply !== "object") return;
    for (const [command, body] of Object.entries(reply as Record<string, unknown>)) {
      const result = (body as { result?: unknown } | null)?.result;
      if (result === "Ok") {
        if (this.error?.startsWith("CamillaDSP ha rifiutato")) this.error = null;
      } else if (result !== undefined) {
        this.error = `CamillaDSP ha rifiutato ${command}: ${JSON.stringify(result)}`;
        this.log.warn(this.error);
      }
    }
  }

  /** Invia volume e mute a CamillaDSP, ma solo i valori cambiati rispetto all'ultimo invio. */
  private push(): void {
    const socket = this.socket;
    const reading = this.reading;
    if (!this.enabled || !socket || !this.socketOpen || !reading || reading.scalar === null) return;
    const db = scalarToDb(reading.scalar, this.dbMin, this.dbMax);
    const muted = reading.muted ?? false;
    let sent = false;
    if (db !== this.sentDb) {
      socket.send(JSON.stringify(volumeCommand(this.target, db)));
      this.sentDb = db;
      sent = true;
    }
    if (muted !== this.sentMuted) {
      socket.send(JSON.stringify(muteCommand(this.target, muted)));
      this.sentMuted = muted;
      sent = true;
    }
    if (sent) this.lastSent = { db: this.sentDb, muted: this.sentMuted, at: Date.now() };
  }
}

function killReader(child: ChildProcess): void {
  try {
    child.stdin?.end();
  } catch {
    // già chiuso
  }
  try {
    child.kill();
  } catch {
    // già terminato
  }
}
