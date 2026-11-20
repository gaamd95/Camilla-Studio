import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { rotateIfLarge } from "./logFiles.ts";
import { processImageName } from "./procUtil.ts";
import { muteInStatefile, readStatefileConfigPath } from "./statefile.ts";
import { startupErrorFromLog } from "./startupError.ts";
import type { StartupError } from "./startupError.ts";
import type { CamillaProcessSettings } from "./systemSettings.ts";

/**
 * - managed:  camilladsp.exe è un processo figlio avviato da Studio
 * - managed:  (anche) un camilladsp.exe rimasto acceso da una sessione precedente di Studio, ritrovato
 *             tramite data/camilladsp.pid e verificato dal nome del processo ("orfano adottato")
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
  /** Argomenti con cui camilladsp viene davvero avviato (senza la config se vale lo statefile). */
  launch_args: string[];
  /** Config che verrà caricata al prossimo avvio (solo con manage: true). */
  next_config: NextConfig | null;
  /**
   * Perché il CamillaDSP gestito si è chiuso (letto dal log dopo l'ultimo avvio): dispositivo
   * assente, file dei coefficienti mancante, config non valida, porta occupata… null se è partito
   * bene, se non si è mai chiuso o se c'è un CamillaDSP avviato da fuori.
   */
  startup_error: StartupError | null;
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
  /** Un processo rimasto acceso così a lungo è partito bene: si toglie l'errore di avvio. */
  startupOkMs: number;
}

const DEFAULT_TIMINGS: CamillaProcessTimings = {
  backoffMinMs: 1000,
  backoffMaxMs: 30_000,
  stableMs: 60_000,
  attachPollMs: 5000,
  stopTimeoutMs: 4000,
  probeTimeoutMs: 1500,
  probeCacheMs: 3000,
  startupOkMs: 5000,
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
  /** File con il PID del camilladsp avviato da Studio (data/camilladsp.pid): serve a ritrovarlo dopo una chiusura brusca. */
  pidFile?: string;
  /** Sostituibili nei test. */
  imageOf?: (pid: number) => string | null;
  killPid?: (pid: number) => void;
}

function spawnHidden(exe: string, args: string[], logFd: number): ChildProcess {
  // stdout/stderr vanno direttamente sul file: così il processo non dipende da Studio
  // e può restare in esecuzione anche se Studio viene chiuso lasciandolo acceso.
  // detached: su Windows Node mette i figli non staccati in un job che viene chiuso (e i figli
  // uccisi) quando Studio esce: "Esci (lascia acceso CamillaDSP)" fermava comunque l'audio.
  // Fermarlo resta compito di stopChild, quando l'utente lo chiede.
  return spawn(exe, args, {
    cwd: path.dirname(exe),
    windowsHide: true,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
}

/** Opzioni di camilladsp che consumano il valore successivo. */
const VALUE_FLAGS = new Set([
  "-p", "--port", "-a", "--address", "-s", "--statefile", "-l", "--loglevel", "-o", "--logfile",
  "-w", "--wait", "-n", "--channels", "-e", "--format", "-f", "--samplerate", "-r", "--extra_samples",
  "--cert", "--pass", "--key",
]);

/** Percorso dello statefile passato a camilladsp (`-s <p>`, `--statefile <p>`, `--statefile=<p>`), se c'è. */
export function statefileFromArgs(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "-s" || a === "--statefile") && i + 1 < args.length) return args[i + 1];
    if (a.startsWith("--statefile=")) return a.slice("--statefile=".length);
  }
  return null;
}

/** Config passata a camilladsp: l'ultimo argomento posizionale, se c'è. */
export function configFromArgs(args: string[]): string | null {
  if (args.length === 0) return null;
  const last = args[args.length - 1];
  if (last.startsWith("-")) return null;
  if (args.length >= 2 && VALUE_FLAGS.has(args[args.length - 2])) return null;
  return last;
}

/** Config che CamillaDSP caricherà al prossimo avvio e da dove arriva. */
export interface NextConfig {
  path: string | null;
  /** statefile: config_path dello statefile; args: ultimo argomento di camilladsp.args. */
  source: "statefile" | "args" | null;
  /** state_config_missing: lo statefile indica un file che non c'è; no_config: nessuna config. */
  warning: "state_config_missing" | "no_config" | null;
  /** config_path dello statefile, anche se il file non esiste. */
  statefile_config: string | null;
}

export interface LaunchPlan {
  args: string[];
  next: NextConfig;
}

/**
 * Argomenti con cui avviare davvero camilladsp. La config attiva ha una sola fonte: il
 * config_path dello statefile, che CamillaDSP aggiorna da sé a ogni cambio di config. Se gli
 * argomenti finiscono con una config (installazioni precedenti) e lo statefile indica una config
 * che esiste, quella degli argomenti viene tolta: sulla riga di comando avrebbe la precedenza e
 * al riavvio riporterebbe CamillaDSP alla config vecchia (issue #5).
 * Se lo statefile manca, o indica un file che non c'è, si usa la config degli argomenti.
 */
export function planLaunch(
  args: string[],
  statefile: string | null,
  baseDir: string,
  deps: { exists?: (p: string) => boolean; readConfig?: (file: string) => string | null | undefined } = {},
): LaunchPlan {
  const exists = deps.exists ?? existsSync;
  const readConfig = deps.readConfig ?? readStatefileConfigPath;
  const argConfig = configFromArgs(args);
  const stateConfig = statefile ? readConfig(path.resolve(baseDir, statefile)) : undefined;
  if (stateConfig && exists(path.resolve(baseDir, stateConfig))) {
    return {
      args: argConfig ? args.slice(0, -1) : args,
      next: { path: stateConfig, source: "statefile", warning: null, statefile_config: stateConfig },
    };
  }
  const statefileConfig = stateConfig ?? null;
  const stateMissing = statefileConfig ? ("state_config_missing" as const) : null;
  if (argConfig) {
    return { args, next: { path: argConfig, source: "args", warning: stateMissing, statefile_config: statefileConfig } };
  }
  return {
    args,
    next: {
      path: statefileConfig,
      source: statefileConfig ? "statefile" : null,
      warning: stateMissing ?? "no_config",
      statefile_config: statefileConfig,
    },
  };
}

/**
 * true se all'indirizzo websocket c'è davvero CamillaDSP: dopo l'apertura si manda GetVersion
 * (sola lettura) e si attende la risposta `{"GetVersion": ...}`. Un altro programma sulla porta,
 * un handshake scaduto ("Opening handshake has timed out") o il silenzio non contano.
 */
export function probeWebSocket(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: timeoutMs });
    let done = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (isCamilla: boolean) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        if (socket.readyState === WebSocket.OPEN) socket.close(1000);
        else socket.terminate();
      } catch {
        // già chiuso
      }
      resolve(isCamilla);
    };
    socket.on("open", () => {
      timer = setTimeout(() => finish(false), timeoutMs);
      socket.send(JSON.stringify("GetVersion"));
    });
    socket.on("message", (data) => {
      try {
        const reply: unknown = JSON.parse(data.toString());
        finish(typeof reply === "object" && reply !== null && "GetVersion" in reply);
      } catch {
        finish(false);
      }
    });
    socket.on("unexpected-response", () => finish(false));
    socket.on("close", () => finish(false));
    socket.on("error", () => finish(false));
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
  private readonly pidFile: string | undefined;
  private readonly imageOf: (pid: number) => string | null;
  private readonly killPid: (pid: number) => void;
  /** PID di un camilladsp lasciato da una sessione precedente di Studio e adottato. */
  private orphanPid: number | null = null;

  /** true: Studio vuole CamillaDSP acceso (e lo riavvia se cade). */
  private desired = false;
  private child: ChildProcess | null = null;
  private startedAt: number | null = null;
  private attached = false;
  private probedAt = 0;
  private restarts = 0;
  private lastExit: CamillaProcessStatus["last_exit"] = null;
  private error: string | null = null;
  private startupError: StartupError | null = null;
  private startupOkTimer: NodeJS.Timeout | null = null;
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
    this.pidFile = options.pidFile;
    this.imageOf = options.imageOf ?? processImageName;
    this.killPid = options.killPid ?? ((pid) => process.kill(pid));
  }

  get manage(): boolean {
    return this.settings.manage;
  }

  /** true se in questo momento c'è un processo avviato da Studio. */
  get owned(): boolean {
    return this.child !== null || this.orphanPid !== null;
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
    this.startupError = null;
    await this.ensure();
  }

  /** Ferma il processo avviato da Studio. Uno avviato da fuori non viene mai toccato. */
  async stop(): Promise<void> {
    this.requireManage();
    if (!this.child) await this.refreshProbe(true);
    if (!this.child && this.attached && this.orphanPid === null) {
      throw new CamillaProcessError(
        "CamillaDSP non è stato avviato da Studio: va chiuso da dove è stato avviato",
      );
    }
    this.desired = false;
    this.clearRetry();
    await this.ensuring;
    await this.stopChild();
    await this.stopOrphan();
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
      await this.stopOrphan();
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
      : this.attached && this.orphanPid !== null
        ? "managed"
        : this.attached
        ? "attached"
        : this.retryTimer && this.desired
          ? "waiting"
          : "stopped";
    return {
      manage: this.settings.manage,
      state,
      pid: this.child?.pid ?? this.orphanPid,
      started_at: this.child ? this.startedAt : null,
      uptime_s:
        this.child && this.startedAt !== null ? Math.round((Date.now() - this.startedAt) / 1000) : null,
      restarts: this.restarts,
      last_exit: this.lastExit,
      retry_at: state === "waiting" ? this.retryAt : null,
      exe: this.settings.exe,
      args: this.settings.args,
      launch_args: this.settings.manage ? this.launchPlan().args : this.settings.args,
      next_config: this.settings.manage ? this.launchPlan().next : null,
      startup_error: state === "attached" ? null : this.startupError,
      error: this.error,
    };
  }

  /** Statefile letto da CamillaDSP: quello di -s negli argomenti, se c'è, altrimenti quello di studio.yml. */
  private statefileTarget(): string | null {
    return statefileFromArgs(this.settings.args) ?? this.statefilePath ?? null;
  }

  private launchPlan(): LaunchPlan {
    return planLaunch(this.settings.args, this.statefileTarget(), path.dirname(this.settings.exe));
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
    if (this.settings.manage && !this.child) this.checkOrphan();
  }

  private expectedImage(): string {
    return path.basename(this.settings.exe).toLowerCase();
  }

  private readPidFile(): number | null {
    if (!this.pidFile) return null;
    try {
      const pid = Number.parseInt(readFileSync(this.pidFile, "utf8"), 10);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  private writePidFile(pid: number | undefined): void {
    if (!this.pidFile || !pid) return;
    try {
      mkdirSync(path.dirname(this.pidFile), { recursive: true });
      writeFileSync(this.pidFile, String(pid), "utf8");
    } catch (err) {
      this.log.warn(`PID di CamillaDSP non salvato (${this.pidFile}): ${(err as Error).message}`);
    }
  }

  private removePidFile(): void {
    if (!this.pidFile) return;
    try {
      rmSync(this.pidFile, { force: true });
    } catch {
      // niente da pulire
    }
  }

  /**
   * Porta occupata da CamillaDSP ma non da un nostro figlio: se il PID di data/camilladsp.pid è un
   * processo con il nome dell'eseguibile atteso, è l'orfano di una sessione precedente e lo si adotta
   * (così si può fermare e riavviare). Senza PID corrispondente resta "attached" e intoccabile.
   */
  private checkOrphan(): void {
    if (this.orphanPid !== null) {
      if (!this.attached || this.imageOf(this.orphanPid)?.toLowerCase() !== this.expectedImage()) {
        this.orphanPid = null;
        this.removePidFile();
      }
      return;
    }
    if (!this.attached) return;
    const pid = this.readPidFile();
    if (pid !== null && this.imageOf(pid)?.toLowerCase() === this.expectedImage()) {
      this.orphanPid = pid;
      this.log.info(`CamillaDSP rimasto acceso da una sessione precedente di Studio (PID ${pid}): lo gestisco`);
    }
  }

  /** Ferma l'orfano adottato: comando Exit, poi terminazione se non basta. */
  private async stopOrphan(): Promise<void> {
    const pid = this.orphanPid;
    if (pid === null) return;
    const gone = () => this.imageOf(pid)?.toLowerCase() !== this.expectedImage();
    const waitGone = async (ms: number) => {
      const end = Date.now() + ms;
      while (Date.now() < end && !gone()) await new Promise((r) => setTimeout(r, 50));
      return gone();
    };
    sendExit(this.camillaUrl, this.timings.stopTimeoutMs);
    if (!(await waitGone(this.timings.stopTimeoutMs))) {
      this.log.warn(`CamillaDSP (PID ${pid}) non si è chiuso da solo: lo termino`);
      try {
        this.killPid(pid);
      } catch {
        // già terminato
      }
      await waitGone(1000);
    }
    this.orphanPid = null;
    this.attached = false;
    this.probedAt = 0;
    this.removePidFile();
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
    // Lo statefile che CamillaDSP legge è quello degli argomenti (-s), non per forza quello di studio.yml.
    const argsState = statefileFromArgs(this.settings.args);
    let target = this.statefilePath;
    if (argsState) {
      const resolve = (p: string) => {
        const full = path.resolve(path.dirname(this.settings.exe), p);
        return process.platform === "win32" ? full.toLowerCase() : full;
      };
      if (this.statefilePath && resolve(argsState) !== resolve(this.statefilePath)) {
        this.log.warn(
          `ATTENZIONE: camilladsp.args usa lo statefile "${argsState}" ma studio.yml indica "${this.statefilePath}". ` +
            "Il mute di sicurezza viene scritto nel primo (è quello che legge CamillaDSP): allinea i due percorsi.",
        );
      }
      target = argsState;
    }
    if (target && this.muteOnStart()) {
      muteInStatefile(target, this.muteFaderIndex(), (message) => this.log.warn(message), {
        configPath: configFromArgs(this.settings.args),
      });
    }
    const plan = this.launchPlan();
    if (plan.args.length < this.settings.args.length) {
      this.log.info(
        `Config dallo statefile (${plan.next.path}): ignoro la config in fondo a camilladsp.args ` +
          `(${configFromArgs(this.settings.args)}), puoi toglierla da studio.yml`,
      );
    } else if (plan.next.warning === "state_config_missing") {
      this.log.warn(
        `La config indicata nello statefile non esiste (${plan.next.statefile_config}): uso quella di camilladsp.args (${plan.next.path})`,
      );
    }
    let child: ChildProcess;
    let fd: number | null = null;
    try {
      mkdirSync(path.dirname(this.logFile), { recursive: true });
      rotateIfLarge(this.logFile);
      fd = openSync(this.logFile, "a");
      writeSync(
        fd,
        `\n===== ${new Date().toISOString()} Camilla Studio avvia: ${this.settings.exe} ${plan.args.join(" ")}\n`,
      );
      child = this.spawnChild(this.settings.exe, plan.args, fd);
    } catch (err) {
      this.failed(`Avvio di CamillaDSP non riuscito: ${(err as Error).message}`);
      return;
    } finally {
      if (fd !== null) closeSync(fd);
    }

    this.child = child;
    this.orphanPid = null;
    this.writePidFile(child.pid);
    this.startedAt = Date.now();
    this.attached = false;
    this.error = null;
    this.log.info(`CamillaDSP avviato (PID ${child.pid ?? "?"})`);
    if (this.startupOkTimer) clearTimeout(this.startupOkTimer);
    this.startupOkTimer = setTimeout(() => {
      this.startupOkTimer = null;
      if (this.child === child) this.startupError = null;
    }, this.timings.startupOkMs);
    this.startupOkTimer.unref?.();

    let finished = false;
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      if (this.child !== child) return;
      this.child = null;
      this.removePidFile();
      this.failed(`Avvio di CamillaDSP non riuscito: ${err.message}`);
    });
    child.on("exit", (code, signal) => {
      if (finished) return;
      finished = true;
      if (this.child !== child) return;
      this.child = null;
      this.removePidFile();
      this.lastExit = { code, signal, at: Date.now() };
      if (!this.desired) return;
      this.readStartupError();
      const ranMs = Date.now() - (this.startedAt ?? Date.now());
      if (ranMs >= this.timings.stableMs) this.backoff = this.timings.backoffMinMs;
      this.restarts += 1;
      this.failed(
        `CamillaDSP si è chiuso (${signal ? `segnale ${signal}` : `codice ${code}`}): vedi il log`,
      );
    });
  }

  /** Legge dal log il motivo della chiusura appena avvenuta. */
  private readStartupError(): void {
    try {
      const found = startupErrorFromLog(this.logFile);
      this.startupError = found ? { ...found, at: Date.now() } : null;
      if (found) this.log.warn(`CamillaDSP: ${found.detail}`);
    } catch {
      // log illeggibile: resta il messaggio generico
    }
  }

  /** true se in questo momento CamillaDSP risponde sulla sua porta (controllo nuovo, senza cache). */
  async reachable(): Promise<boolean> {
    return this.probe();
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
