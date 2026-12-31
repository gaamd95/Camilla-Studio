import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { hasMacVolume, spawnMacReader } from "./macVolume.ts";
import { hasPactl } from "./pulseVolume.ts";
import type { StateStore } from "./stateStore.ts";
import { VOLUME_TARGETS, rangeError } from "./systemSettings.ts";
import type { VolumeSyncSettings, VolumeTarget } from "./systemSettings.ts";

/** Con Windows allo 0% si manda questo valore, come faceva volume_sync.py: silenzio. */
export const SILENCE_DB = -100;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER_SCRIPT = path.join(HERE, "volumeReader.ps1");
const PULSE_READER = path.join(HERE, "volumeReaderPulse.ts");

/** Da dove arriva il volume di sistema: Windows (PowerShell), Linux (PulseAudio/PipeWire con pactl) o macOS (CoreAudio). */
export type VolumeBackend = "windows" | "pulse" | "coreaudio";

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

/**
 * Verso opposto: dB del fader di CamillaDSP -> scalare di Windows, lineare sullo stesso range.
 * Mai sotto 0,01: lo 0 vale "silenzio/mute" nella mappa diretta.
 */
export function dbToScalar(db: number, dbMin: number, dbMax: number): number {
  const scalar = (db - dbMin) / (dbMax - dbMin);
  if (!Number.isFinite(scalar)) return 0.01;
  return Math.round(Math.min(1, Math.max(0.01, scalar)) * 10000) / 10000;
}

/** Tolleranze anti-rimbalzo del verso opposto. */
const FADER_TOLERANCE_DB = 0.05;
const ECHO_TOLERANCE = 0.005;
/** Intervallo di lettura del fader e minimo tra due comandi a Windows (max ~10/s). */
const FADER_POLL_MS = 200;
const REVERSE_MIN_MS = 100;
const STALE_READING_MS = 1000;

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

/**
 * Sicurezza all'avvio:
 * - off:          nessun mute automatico (sync spento o mute_until_synced spento)
 * - muted-waiting: fader in mute, si attende il volume di Windows
 * - synced:       volume inviato e mute allineato a Windows
 * - timeout:      volume di Windows non arrivato in tempo: il fader RESTA in mute
 * - manual:       mute tolto a mano dall'utente (volume non ancora sincronizzato)
 */
export type SafetyState = "off" | "muted-waiting" | "synced" | "timeout" | "manual";

export interface VolumeSyncStatus {
  /** false se il sistema non ha un volume leggibile (né Windows, né pactl su Linux, né CoreAudio su macOS): la funzione non esiste. */
  available: boolean;
  /** Origine del volume di sistema; null se non disponibile. */
  backend: VolumeBackend | null;
  enabled: boolean;
  db_min: number;
  db_max: number;
  target: VolumeTarget;
  mute_until_synced: boolean;
  bidirectional: boolean;
  safety: SafetyState;
  /** Il suono può essere rimasto in mute per la sicurezza: "Togli mute" è possibile anche a sync spenta. */
  muted_by_safety: boolean;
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
  /** Dopo una (ri)connessione, attesa massima della prima lettura valida prima di dichiarare il timeout. */
  readingTimeoutMs: number;
  /** Attesa massima dell'Ok a SetVolume nella fase "volume inviato": scaduta, si torna in attesa e si riprova. */
  ackTimeoutMs: number;
}

const DEFAULT_TIMINGS: VolumeSyncTimings = {
  readingTimeoutMs: 10_000,
  ackTimeoutMs: 5000,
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
  /** Linux: pactl è presente? (sostituibile nei test; predefinito: lo prova davvero) */
  hasPulse?: () => boolean;
  /** macOS: il lettore c'è o si può compilare? (sostituibile nei test) */
  hasMac?: () => boolean;
  log?: VolumeSyncLogger;
  timings?: Partial<VolumeSyncTimings>;
}

/** Linux: lettore in Node che usa pactl (stesso protocollo del lettore PowerShell). */
function spawnPulseReader(): ChildProcess {
  return spawn(process.execPath, [PULSE_READER], { stdio: ["pipe", "pipe", "pipe"] });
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
  readonly backend: VolumeBackend | null;
  private readonly camillaUrl: string;
  private readonly state: StateStore | undefined;
  private readonly spawnReader: () => ChildProcess;
  private readonly log: VolumeSyncLogger;
  private readonly timings: VolumeSyncTimings;

  private enabled: boolean;
  private dbMin: number;
  private dbMax: number;
  private readonly target: VolumeTarget;
  private muteUntilSynced: boolean;
  private bidirectional: boolean;

  /** Sequenza di sicurezza della connessione corrente: waiting → volume-sent → off (finita). */
  private phase: "off" | "waiting" | "volume-sent" = "off";
  private safety: SafetyState = "off";
  private safetyTimer: NodeJS.Timeout | null = null;
  private ackTimer: NodeJS.Timeout | null = null;
  /**
   * true finché il suono può essere in mute per la sequenza di sicurezza e non è stato ancora
   * riallineato a Windows. Resta vero anche se la sincronizzazione viene spenta: così "Togli mute"
   * funziona comunque (unmuteOffline, su una connessione a vita breve).
   */
  private mutedBySafety = false;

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

  // verso opposto (fader -> Windows)
  private pollTimer: NodeJS.Timeout | null = null;
  private pollPending: Record<string, number[]> = {};
  private pollSentAt = 0;
  /** Cresce a ogni nostro invio al fader: le risposte di lettura partite prima sono vecchie. */
  private pushGen = 0;
  private pendingScalar: number | null = null;
  private pendingMute: boolean | null = null;
  private reverseTimer: NodeJS.Timeout | null = null;
  /** Ultimi valori impostati su Windows da noi: le letture che li ripetono non tornano al fader. */
  private reverseScalar: number | null = null;
  private reverseMuted: boolean | null = null;
  private prevScalar: number | null = null;
  private prevMuted: boolean | null = null;
  private staleUntil = 0;

  constructor(options: VolumeSyncOptions) {
    const platform = options.platform ?? process.platform;
    this.backend =
      platform === "win32"
        ? "windows"
        : platform === "linux" && (options.hasPulse ?? hasPactl)()
          ? "pulse"
          : platform === "darwin" && (options.hasMac ?? hasMacVolume)()
            ? "coreaudio"
            : null;
    this.available = this.backend !== null;
    this.camillaUrl = options.camillaUrl;
    this.state = options.state;
    this.spawnReader = options.spawnReader ?? (this.backend === "pulse" ? spawnPulseReader : this.backend === "coreaudio" ? spawnMacReader : spawnPowerShellReader);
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
    this.muteUntilSynced = saved.mute_until_synced ?? options.settings.mute_until_synced;
    this.bidirectional = saved.bidirectional ?? options.settings.bidirectional;
  }

  /** true se all'avvio di CamillaDSP il fader di sicurezza va messo in mute (statefile). */
  wantsStartupMute(): boolean {
    return this.available && this.enabled && this.muteUntilSynced;
  }

  /** Indice del fader pilotato (0 = Main). */
  get faderIndex(): number {
    return VOLUME_TARGETS.indexOf(this.target);
  }

  /**
   * "Togli mute" a mano: solo con la sequenza di sicurezza ancora aperta (in attesa o in timeout).
   * Il volume di Windows, se arriva dopo, viene comunque sincronizzato.
   */
  unmute(): void {
    const waiting = this.safety === "muted-waiting" || this.safety === "timeout";
    if (!this.socket || !this.socketOpen || !waiting) {
      throw new VolumeSyncError("Nessun mute di sicurezza da togliere");
    }
    this.clearSafetyTimer();
    this.socket.send(JSON.stringify(muteCommand(this.target, false)));
    this.sentMuted = false;
    this.pushGen++;
    this.safety = "manual";
    this.mutedBySafety = false;
    this.phase = "waiting";
    this.lastSent = { db: this.sentDb, muted: false, at: Date.now() };
    this.log.warn("Sincronizzazione volume: mute tolto a mano prima della sincronizzazione");
  }

  /** true se c'è un mute di sicurezza da togliere ma la connessione di sync non è aperta (es. sync spenta). */
  canUnmuteOffline(): boolean {
    return this.mutedBySafety && !this.socketOpen;
  }

  /**
   * "Togli mute" quando la sincronizzazione è spenta o non collegata: SetMute false su una
   * connessione a vita breve. Scelta semplice e sicura: nessun mute automatico allo spegnimento
   * (il volume potrebbe non essere quello giusto), ma l'utente può sempre toglierlo da qui.
   */
  async unmuteOffline(): Promise<void> {
    if (!this.canUnmuteOffline()) throw new VolumeSyncError("Nessun mute di sicurezza da togliere");
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.camillaUrl, { perMessageDeflate: false, handshakeTimeout: 5000 });
      const timer = setTimeout(() => fail(new Error("timeout")), 5000);
      let settled = false;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.terminate();
        if (error) reject(new VolumeSyncError(`CamillaDSP non raggiungibile: ${error.message}`));
        else resolve();
      };
      const fail = (error: Error) => done(error);
      socket.on("open", () => socket.send(JSON.stringify(muteCommand(this.target, false))));
      socket.on("message", (data) => {
        try {
          const reply = JSON.parse(data.toString()) as Record<string, { result?: unknown }>;
          const body = Object.values(reply)[0];
          if (body?.result === "Ok") done();
          else fail(new Error(JSON.stringify(body?.result)));
        } catch {
          fail(new Error("risposta non valida"));
        }
      });
      socket.on("error", fail);
      socket.on("close", () => fail(new Error("connessione chiusa")));
    });
    this.mutedBySafety = false;
    this.sentMuted = false;
    this.log.warn("Sincronizzazione volume: mute di sicurezza tolto a mano (sync non collegata)");
  }

  /** Da chiamare una volta, a server avviato. */
  start(): void {
    this.started = true;
    // CamillaDSP avviato da Studio nasce muto (statefile): finché non si sincronizza, il mute va tolto a mano
    if (this.wantsStartupMute()) this.mutedBySafety = true;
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
  configure(patch: {
    enabled?: boolean;
    db_min?: number;
    db_max?: number;
    mute_until_synced?: boolean;
    bidirectional?: boolean;
  }): void {
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
      throw new VolumeSyncError(`"enabled" deve essere true o false`);
    }
    if (patch.mute_until_synced !== undefined && typeof patch.mute_until_synced !== "boolean") {
      throw new VolumeSyncError(`"mute_until_synced" deve essere true o false`);
    }
    if (patch.bidirectional !== undefined && typeof patch.bidirectional !== "boolean") {
      throw new VolumeSyncError(`"bidirectional" deve essere true o false`);
    }
    if (patch.enabled && !this.available) {
      throw new VolumeSyncError(
        "La sincronizzazione del volume non è disponibile su questo sistema: serve Windows, Linux con PipeWire o PulseAudio (comando pactl), oppure macOS con gli strumenti da riga di comando (xcode-select --install)",
      );
    }
    const dbMin = patch.db_min ?? this.dbMin;
    const dbMax = patch.db_max ?? this.dbMax;
    const error = rangeError(dbMin, dbMax);
    if (error) throw new VolumeSyncError(error);

    this.dbMin = dbMin;
    this.dbMax = dbMax;
    if (patch.enabled !== undefined) this.enabled = patch.enabled;
    if (patch.mute_until_synced !== undefined) this.muteUntilSynced = patch.mute_until_synced;
    if (patch.bidirectional !== undefined) this.bidirectional = patch.bidirectional;
    // con un range nuovo i valori già impostati su Windows non valgono più come "eco"
    this.reverseScalar = null;
    this.reverseMuted = null;
    this.clearReversePending();
    this.state?.update({
      volume_sync: {
        enabled: this.enabled,
        db_min: this.dbMin,
        db_max: this.dbMax,
        ...(patch.mute_until_synced !== undefined ? { mute_until_synced: this.muteUntilSynced } : {}),
        ...(patch.bidirectional !== undefined ? { bidirectional: this.bidirectional } : {}),
      },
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
      mute_until_synced: this.muteUntilSynced,
      bidirectional: this.bidirectional,
      safety: this.currentSafety(),
      muted_by_safety: this.mutedBySafety,
      backend: this.backend,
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

  private currentSafety(): SafetyState {
    if (!this.started || !this.available || !this.enabled) return "off";
    // Senza connessione la sequenza ripartirà all'apertura: nel frattempo CamillaDSP, se è
    // stato avviato da Studio, nasce già muto.
    if (!this.socketOpen) return this.muteUntilSynced ? "muted-waiting" : "off";
    return this.safety;
  }

  private clearSafetyTimer(): void {
    if (this.safetyTimer) clearTimeout(this.safetyTimer);
    this.safetyTimer = null;
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.ackTimer = null;
  }

  /** Inizio sequenza a ogni nuova connessione: mute subito, poi si aspetta Windows. */
  private beginSafety(socket: WebSocket): void {
    this.clearSafetyTimer();
    if (!this.muteUntilSynced) {
      this.phase = "off";
      this.safety = "off";
      return;
    }
    socket.send(JSON.stringify(muteCommand(this.target, true)));
    this.sentMuted = true;
    this.mutedBySafety = true;
    this.phase = "waiting";
    this.safety = "muted-waiting";
    this.lastSent = { db: this.sentDb, muted: true, at: Date.now() };
    this.safetyTimer = setTimeout(() => {
      this.safetyTimer = null;
      if (this.phase !== "waiting" || this.safety !== "muted-waiting") return;
      this.safety = "timeout";
      this.error = "Volume di Windows non letto: il suono resta in mute";
      this.log.warn(this.error);
    }, this.timings.readingTimeoutMs);
    this.safetyTimer.unref?.();
  }

  private describeReaderError(error: string): string {
    if (error === "no_device") {
      if (this.backend === "coreaudio") return "L'uscita predefinita del Mac manca o non ha un volume regolabile";
      return this.backend === "pulse"
        ? "Nessuna uscita audio predefinita in PipeWire/PulseAudio"
        : "Nessun dispositivo di uscita predefinito in Windows";
    }
    if (error === "pactl_missing") return "Comando pactl non trovato: installa pulseaudio-utils (o il pacchetto che fornisce pactl)";
    return error;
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
    this.trackEcho(reading);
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
      this.pollPending = {};
      this.pollSentAt = 0;
      this.pollTimer = setInterval(() => this.pollFader(), FADER_POLL_MS);
      this.pollTimer.unref?.();
      this.beginSafety(socket);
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
      this.resetSafety();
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
    this.resetSafety();
    this.clearReversePending();
    if (!socket) return;
    if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    else socket.close();
  }

  private resetSafety(): void {
    this.stopPolling();
    this.clearSafetyTimer();
    this.phase = "off";
    this.safety = "off";
  }

  /** Volume confermato: solo ora si allinea il mute a quello di Windows. */
  private finishSafety(): void {
    const socket = this.socket;
    const reading = this.reading;
    if (!socket || !this.socketOpen) return;
    this.clearSafetyTimer();
    this.phase = "off";
    this.safety = "synced";
    this.mutedBySafety = false;
    if (this.error?.startsWith("Volume di Windows non letto")) this.error = null;
    if (this.error?.startsWith("CamillaDSP non ha confermato")) this.error = null;
    const muted = reading?.muted ?? false;
    socket.send(JSON.stringify(muteCommand(this.target, muted)));
    this.sentMuted = muted;
    this.pushGen++;
    this.lastSent = { db: this.sentDb, muted, at: Date.now() };
    this.push(); // eventuale volume cambiato nel frattempo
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
      if (command === "GetVolume" || command === "GetMute" || command === "GetFaders") {
        this.onFaderReply(command, body as { result?: unknown; value?: unknown } | null);
        continue;
      }
      const awaited = this.phase === "volume-sent" && command === Object.keys(volumeCommand(this.target, 0))[0];
      if (result === "Ok") {
        if (this.error?.startsWith("CamillaDSP ha rifiutato")) this.error = null;
        if (awaited) this.finishSafety();
      } else if (result !== undefined) {
        this.error = `CamillaDSP ha rifiutato ${command}: ${JSON.stringify(result)}`;
        this.log.warn(this.error);
        if (awaited) {
          // volume non accettato: si resta in mute e si riprova alla prossima lettura
          this.clearSafetyTimer();
          this.phase = "waiting";
          this.safety = "timeout";
          this.sentDb = null;
        }
      }
    }
  }

  // ---- verso opposto: fader di CamillaDSP -> Windows ----

  private stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.pollPending = {};
  }

  private clearReversePending(): void {
    if (this.reverseTimer) clearTimeout(this.reverseTimer);
    this.reverseTimer = null;
    this.pendingScalar = null;
    this.pendingMute = null;
  }

  /** Solo a sequenza di sicurezza finita (o assente): mai in attesa, timeout o mute tolto a mano. */
  private reverseActive(): boolean {
    return (
      this.bidirectional &&
      this.enabled &&
      this.socketOpen &&
      this.phase === "off" &&
      (this.safety === "synced" || this.safety === "off") &&
      this.sentDb !== null
    );
  }

  private pollFader(): void {
    const socket = this.socket;
    if (!socket || !this.socketOpen || !this.reverseActive()) return;
    const waiting = Object.values(this.pollPending).some((queue) => queue.length > 0);
    if (waiting) {
      if (Date.now() - this.pollSentAt < 2000) return;
      this.pollPending = {}; // risposta mai arrivata: si riparte
    }
    const commands = this.faderIndex === 0 ? ["GetVolume", "GetMute"] : ["GetFaders"];
    this.pollSentAt = Date.now();
    for (const command of commands) {
      (this.pollPending[command] ??= []).push(this.pushGen);
      socket.send(JSON.stringify(command));
    }
  }

  private onFaderReply(command: string, body: { result?: unknown; value?: unknown } | null): void {
    const gen = this.pollPending[command]?.shift();
    if (gen === undefined || gen !== this.pushGen || !this.reverseActive()) return; // vecchia o fuori fase
    if (body?.result !== "Ok") return;
    const value = body.value;
    if (command === "GetVolume") {
      if (typeof value === "number") this.faderVolume(value);
    } else if (command === "GetMute") {
      if (typeof value === "boolean") this.faderMute(value);
    } else if (Array.isArray(value)) {
      const fader = value[this.faderIndex] as { volume?: unknown; mute?: unknown } | undefined;
      if (typeof fader?.volume === "number") this.faderVolume(fader.volume);
      if (typeof fader?.mute === "boolean") this.faderMute(fader.mute);
    }
  }

  private faderVolume(db: number): void {
    if (this.sentDb === null || Math.abs(db - this.sentDb) <= FADER_TOLERANCE_DB) return; // il nostro invio
    this.sentDb = db; // cambiato da altri: da qui in poi è il valore noto
    this.pendingScalar = dbToScalar(db, this.dbMin, this.dbMax);
    this.flushReverse();
  }

  private faderMute(muted: boolean): void {
    if (this.sentMuted === null || muted === this.sentMuted) return;
    this.sentMuted = muted;
    this.pendingMute = muted;
    this.flushReverse();
  }

  /** Al massimo ~10 comandi al secondo a Windows; vince l'ultimo valore. */
  private flushReverse(): void {
    if (this.reverseTimer) return; // partirà alla scadenza con l'ultimo valore
    this.sendReverse();
    this.reverseTimer = setTimeout(() => {
      this.reverseTimer = null;
      if (this.pendingScalar !== null || this.pendingMute !== null) this.flushReverse();
    }, REVERSE_MIN_MS);
    this.reverseTimer.unref?.();
  }

  private sendReverse(): void {
    const scalar = this.pendingScalar;
    const mute = this.pendingMute;
    this.pendingScalar = null;
    this.pendingMute = null;
    const stdin = this.reader?.stdin;
    if ((scalar === null && mute === null) || !stdin) return;
    this.prevScalar = this.reading?.scalar ?? null;
    this.prevMuted = this.reading?.muted ?? null;
    this.staleUntil = Date.now() + STALE_READING_MS;
    try {
      if (scalar !== null) {
        stdin.write(JSON.stringify({ set: scalar }) + "\n");
        this.reverseScalar = scalar;
      }
      if (mute !== null) {
        stdin.write(JSON.stringify({ mute }) + "\n");
        this.reverseMuted = mute;
      }
    } catch {
      // lettore già chiuso: verrà riavviato
    }
  }

  /** Letture di Windows (vecchie o nuove) che ripetono ciò che abbiamo appena impostato: nessun rimbalzo. */
  private echoScalar(scalar: number): boolean {
    if (this.reverseScalar === null) return false;
    if (Math.abs(scalar - this.reverseScalar) <= ECHO_TOLERANCE) return true;
    return Date.now() < this.staleUntil && this.prevScalar !== null && Math.abs(scalar - this.prevScalar) <= ECHO_TOLERANCE;
  }
  private echoMute(muted: boolean): boolean {
    if (this.reverseMuted === null) return false;
    return muted === this.reverseMuted || (Date.now() < this.staleUntil && this.prevMuted === muted);
  }

  /** Una lettura che si discosta davvero dai valori impostati da noi è un cambio fatto in Windows. */
  private trackEcho(reading: VolumeReading): void {
    if (reading.scalar === null) return;
    if (this.reverseScalar !== null && !this.echoScalar(reading.scalar)) this.reverseScalar = null;
    if (this.reverseMuted !== null && !this.echoMute(reading.muted ?? false)) this.reverseMuted = null;
  }

  /** Invia volume e mute a CamillaDSP, ma solo i valori cambiati rispetto all'ultimo invio. */
  private push(): void {
    const socket = this.socket;
    const reading = this.reading;
    if (!this.enabled || !socket || !this.socketOpen || !reading || reading.scalar === null) return;
    const db = scalarToDb(reading.scalar, this.dbMin, this.dbMax);
    const muted = reading.muted ?? false;
    if (this.phase === "volume-sent") return; // si attende l'Ok del volume
    if (this.phase === "waiting") {
      // Primo volume valido: lo si invia ancora in mute; il mute di Windows segue all'Ok.
      this.clearSafetyTimer();
      socket.send(JSON.stringify(volumeCommand(this.target, db)));
      this.sentDb = db;
      this.phase = "volume-sent";
      this.lastSent = { db, muted: this.sentMuted, at: Date.now() };
      // se l'Ok non arriva si torna in attesa (sempre in mute) e si rimanda il volume
      this.ackTimer = setTimeout(() => {
        this.ackTimer = null;
        if (this.phase !== "volume-sent") return;
        this.phase = "waiting";
        this.safety = "timeout";
        this.sentDb = null;
        this.error = "CamillaDSP non ha confermato il volume: riprovo, il suono resta in mute";
        this.log.warn(this.error);
        this.push();
      }, this.timings.ackTimeoutMs);
      this.ackTimer.unref?.();
      return;
    }
    let sent = false;
    if (db !== this.sentDb && !this.echoScalar(reading.scalar)) {
      socket.send(JSON.stringify(volumeCommand(this.target, db)));
      this.sentDb = db;
      sent = true;
      this.reverseScalar = null;
    }
    if (muted !== this.sentMuted && !this.echoMute(muted)) {
      socket.send(JSON.stringify(muteCommand(this.target, muted)));
      this.sentMuted = muted;
      sent = true;
      this.reverseMuted = null;
    }
    if (sent) this.pushGen++;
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
