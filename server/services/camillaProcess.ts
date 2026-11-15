import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { rotateIfLarge } from "./logFiles.ts";
import { muteInStatefile } from "./statefile.ts";
import type { CamillaProcessSettings } from "./systemSettings.ts";

/**
 * - managed:  camilladsp.exe è un processo figlio avviato da Studio
 * - attached: sulla porta di CamillaDSP risponde già qualcuno (avviato da fuori): non lo si tocca
 * - waiting:  è caduto (o non è partito) e si attende prima di riprovare
 * - stopped:  nessun processo e nessun tentativo in corso
 */
export type CamillaProcessState = "managed" | "attached" | "waiting" | "stopped";

export interface CamillaProcessStatus {
  manage: boolean;
  state: CamillaProcessState;
  pid: number | null;
  started_at: number | null;
  uptime_s: number | null;
  /** Riavvii automatici dopo una caduta, da quando Studio è partito. */
  restarts: number;
  last_exit: { code: number | null; signal: string | null; at: number } | null;
  retry_at: number | null;
  exe: string;
  args: string[];
  error: string | null;
}

export class CamillaProcessError extends Error {}

export interface CamillaProcessLogger {
  info: (message: string) => void;
  warn: (message: string) => void;
}

export interface CamillaProcessTimings {
  backoffMinMs: number;
  backoffMaxMs: number;
  /** Un processo rimasto in piedi così a lungo azzera l'attesa tra i riavvii. */
  stableMs: number;
  /** Ogni quanto si ricontrolla la porta quando CamillaDSP è avviato da fuori. */
  attachPollMs: number;
  /** Tempo concesso a CamillaDSP per chiudersi da solo prima di terminarlo. */
  stopTimeoutMs: number;
  probeTimeoutMs: number;
  /** Per quanto si riusa l'ultimo controllo della porta nelle richieste di stato. */
  probeCacheMs: number;
}

const DEFAULT_TIMINGS: CamillaProcessTimings = {
  backoffMinMs: 1000,
  backoffMaxMs: 30_000,
  stableMs: 60_000,
  attachPollMs: 5000,
  stopTimeoutMs: 4000,
  probeTimeoutMs: 1500,
  probeCacheMs: 3000,
};

export interface CamillaProcessOptions {
  settings: CamillaProcessSettings;
  /** Websocket di CamillaDSP: serve per vedere se la porta è occupata e per il comando Exit. */
  camillaUrl: string;
  /** File in cui finiscono stdout e stderr del processo gestito. */
  logFile: string;
  /** Sostituibili nei test. */
  spawnChild?: (exe: string, args: string[], logFd: number) => ChildProcess;
  probe?: () => Promise<boolean>;
  /** Statefile di CamillaDSP: prima di ogni avvio vi si scrive il mute del fader di sicurezza. */
  statefilePath?: string;
  /** Se restituisce true, prima di ogni avvio si scrive il mute nello statefile (default: sempre). */
  muteOnStart?: () => boolean;
  /** Indice del fader da mettere in mute (0 = Main). */
  muteFaderIndex?: () => number;
  log?: CamillaProcessLogger;
  timings?: Partial<CamillaProcessTimings>;
}

function spawnHidden(exe: string, args: string[], logFd: number): ChildProcess {
  // stdout/stderr vanno direttamente sul file: così il processo non dipende da Studio
  // e può restare in esecuzione anche se Studio viene chiuso lasciandolo acceso.
  return spawn(exe, args, {
    cwd: path.dirname(exe),
    windowsHide: true,
    detached: false,
    stdio: ["ignore", logFd, logFd],
  });
}

const FREE_PORT_CODES = new Set(["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND"]);

/** true se all'indirizzo websocket risponde già qualcuno (CamillaDSP o altro). */
export function probeWebSocket(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: timeoutMs });
    let done = false;
    const finish = (inUse: boolean) => {
      if (done) return;
      done = true;
      try {
        if (socket.readyState === WebSocket.OPEN) socket.close(1000);
        else socket.terminate();
      } catch {
        // già chiuso
      }
      resolve(inUse);
    };
    socket.on("open", () => finish(true));
    socket.on("unexpected-response", () => finish(true));
    socket.on("error", (err) => {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (FREE_PORT_CODES.has(code)) return finish(false);
      // fallito l'handshake ma la porta ha risposto: occupata; un timeout invece no
      finish(!/timeout/i.test(err.message));
    });
  });
}

/** Chiede a CamillaDSP di chiudersi da solo con il comando websocket "Exit". */
function sendExit(url: string, timeoutMs: number): void {
  const socket = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: timeoutMs });
  socket.on("open", () => {
    socket.send(JSON.stringify("Exit"), () => {
      setTimeout(() => socket.terminate(), 200).unref?.();
    });
  });
  socket.on("error", () => {});
}

/**
 * Avvia e tiene in vita camilladsp.exe quando `camilladsp.manage` è true.
 * Non avvia mai una seconda copia: se la porta risponde già, si limita a osservare.
 */
export class CamillaProcess {
  private readonly settings: CamillaProcessSettings;
  private readonly camillaUrl: string;
  readonly logFile: string;
  private readonly spawnChild: NonNullable<CamillaProcessOptions["spawnChild"]>;
  private readonly probe: () => Promise<boolean>;
  private readonly log: CamillaProcessLogger;
  private readonly timings: CamillaProcessTimings;
  private readonly statefilePath: string | undefined;
  private readonly muteOnStart: () => boolean;
  private readonly muteFaderIndex: () => number;

  /** true: Studio vuole CamillaDSP acceso (e lo riavvia se cade). */
  private desired = false;
  private child: ChildProcess | null = null;
  private startedAt: number | null = null;
  private attached = false;
  private probedAt = 0;
  private restarts = 0;
  private lastExit: CamillaProcessStatus["last_exit"] = null;
  private error: string | null = null;
  private backoff: number;
  private retryTimer: NodeJS.Timeout | null = null;
  private retryAt: number | null = null;
  private ensuring: Promise<void> | null = null;

  constructor(options: CamillaProcessOptions) {
    this.settings = options.settings;
    this.camillaUrl = options.camillaUrl;
    this.logFile = options.logFile;
    this.spawnChild = options.spawnChild ?? spawnHidden;
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.probe = options.probe ?? (() => probeWebSocket(this.camillaUrl, this.timings.probeTimeoutMs));
    this.log = options.log ?? { info: () => {}, warn: () => {} };
    this.statefilePath = options.statefilePath;
    this.muteOnStart = options.muteOnStart ?? (() => true);
    this.muteFaderIndex = options.muteFaderIndex ?? (() => 0);
    this.backoff = this.timings.backoffMinMs;
  }

  get manage(): boolean {
    return this.settings.manage;
  }

  /** true se in questo momento c'è un processo avviato da Studio. */
  get owned(): boolean {
    return this.child !== null;
  }

  /** All'avvio di Studio: con manage=true accende CamillaDSP (o si aggancia a quello esistente). */
  async init(): Promise<void> {
    if (!this.settings.manage) return;
    this.desired = true;
    await this.ensure();
  }

  async start(): Promise<void> {
    this.requireManage();
    this.desired = true;
    this.clearRetry();
    this.backoff = this.timings.backoffMinMs;
    this.error = null;
    await this.ensure();
  }

  /** Ferma il processo avviato da Studio. Uno avviato da fuori non viene mai toccato. */
  async stop(): Promise<void> {
    this.requireManage();
    if (!this.child) await this.refreshProbe(true);
    if (!this.child && this.attached) {
      throw new CamillaProcessError(
        "CamillaDSP non è stato avviato da Studio: va chiuso da dove è stato avviato",
      );
    }
    this.desired = false;
    this.clearRetry();
    await this.ensuring;
    await this.stopChild();
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  /**
   * Alla chiusura di Studio. stopChild=false lascia in esecuzione il processo gestito
   * (alla prossima partenza Studio lo ritroverà sulla porta e si aggancerà).
   */
  async shutdown(stopChild: boolean): Promise<void> {
    this.desired = false;
    this.clearRetry();
    await this.ensuring;
    if (stopChild) {
      await this.stopChild();
    } else if (this.child) {
      const child = this.child;
      this.child = null;
      child.removeAllListeners("exit");
      child.unref();
    }
  }

  async status(): Promise<CamillaProcessStatus> {
    if (!this.child) await this.refreshProbe(false);
    const state: CamillaProcessState = this.child
      ? "managed"
      : this.attached
        ? "attached"
        : this.retryTimer && this.desired
          ? "waiting"
          : "stopped";
    return {
      manage: this.settings.manage,
      state,
      pid: this.child?.pid ?? null,
      started_at: this.child ? this.startedAt : null,
      uptime_s:
        this.child && this.startedAt !== null ? Math.round((Date.now() - this.startedAt) / 1000) : null,
      restarts: this.restarts,
      last_exit: this.lastExit,
      retry_at: state === "waiting" ? this.retryAt : null,
      exe: this.settings.exe,
      args: this.settings.args,
      error: this.error,
    };
  }

  private requireManage(): void {
    if (!this.settings.manage) {
      throw new CamillaProcessError(
        'La gestione di CamillaDSP è spenta: imposta "camilladsp.manage: true" in studio.yml',
      );
    }
  }

  private async refreshProbe(force: boolean): Promise<void> {
    if (!force && Date.now() - this.probedAt < this.timings.probeCacheMs) return;
    this.attached = await this.probe();
    this.probedAt = Date.now();
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryAt = null;
  }

  private scheduleRetry(delay: number): void {
    this.clearRetry();
    this.retryAt = Date.now() + delay;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryAt = null;
      void this.ensure();
    }, delay);
    this.retryTimer.unref?.();
  }

  /** Se serve, avvia il processo; se la porta è già occupata resta agganciato e ricontrolla più tardi. */
  private ensure(): Promise<void> {
    this.ensuring ??= this.ensureOnce().finally(() => {
      this.ensuring = null;
    });
    return this.ensuring;
  }

  private async ensureOnce(): Promise<void> {
    if (!this.desired || this.child) return;
    await this.refreshProbe(true);
    if (!this.desired || this.child) return;
    if (this.attached) {
      // C'è già un CamillaDSP: non se ne avvia un secondo. Se sparisce, lo si avvia.
      this.scheduleAttachPoll();
      return;
    }
    this.spawnNow();
  }

  private scheduleAttachPoll(): void {
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.ensure();
    }, this.timings.attachPollMs);
    this.retryTimer.unref?.();
  }

  private spawnNow(): void {
    // Sicurezza: CamillaDSP deve nascere muto, mai a un volume non ancora sincronizzato.
    // Se lo statefile non si può scrivere si va avanti: ci pensa VolumeSync alla connessione.
    if (this.statefilePath && this.muteOnStart()) {
      muteInStatefile(this.statefilePath, this.muteFaderIndex(), (message) => this.log.warn(message));
    }
    let child: ChildProcess;
    let fd: number | null = null;
    try {
      mkdirSync(path.dirname(this.logFile), { recursive: true });
      rotateIfLarge(this.logFile);
      fd = openSync(this.logFile, "a");
      writeSync(
        fd,
        `\n===== ${new Date().toISOString()} Camilla Studio avvia: ${this.settings.exe} ${this.settings.args.join(" ")}\n`,
      );
      child = this.spawnChild(this.settings.exe, this.settings.args, fd);
    } catch (err) {
      this.failed(`Avvio di CamillaDSP non riuscito: ${(err as Error).message}`);
      return;
    } finally {
      if (fd !== null) closeSync(fd);
    }

    this.child = child;
    this.startedAt = Date.now();
    this.attached = false;
    this.error = null;
    this.log.info(`CamillaDSP avviato (PID ${child.pid ?? "?"})`);

    let finished = false;
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      if (this.child !== child) return;
      this.child = null;
      this.failed(`Avvio di CamillaDSP non riuscito: ${err.message}`);
    });
    child.on("exit", (code, signal) => {
      if (finished) return;
      finished = true;
      if (this.child !== child) return;
      this.child = null;
      this.lastExit = { code, signal, at: Date.now() };
      if (!this.desired) return;
      const ranMs = Date.now() - (this.startedAt ?? Date.now());
      if (ranMs >= this.timings.stableMs) this.backoff = this.timings.backoffMinMs;
      this.restarts += 1;
      this.failed(
        `CamillaDSP si è chiuso (${signal ? `segnale ${signal}` : `codice ${code}`}): vedi il log`,
      );
    });
  }

  /** Registra l'errore e, se CamillaDSP deve restare acceso, programma un nuovo tentativo. */
  private failed(message: string): void {
    this.error = message;
    this.log.warn(message);
    if (!this.desired) return;
    const delay = this.backoff;
    this.backoff = Math.min(this.timings.backoffMaxMs, this.backoff * 2);
    this.scheduleRetry(delay);
  }

  /** Chiusura ordinata: comando Exit via websocket, poi terminazione se non basta. */
  private stopChild(): Promise<void> {
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.log.warn("CamillaDSP non si è chiuso da solo: lo termino");
        try {
          child.kill();
        } catch {
          // già terminato
        }
        // se nemmeno così arriva l'evento exit, non si resta bloccati
        setTimeout(finish, 1000).unref?.();
      }, this.timings.stopTimeoutMs);
      child.once("exit", finish);
      if (child.exitCode !== null || child.signalCode !== null) return finish();
      sendExit(this.camillaUrl, this.timings.stopTimeoutMs);
    });
  }
}
