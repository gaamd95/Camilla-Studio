import { t } from "../i18n/index.ts";
import type {
  CamillaConfig,
  ChannelLabels,
  Fader,
  ProcessingState,
  SignalLevels,
  StopReason,
} from "../types/camilla.ts";

/**
 * Client websocket per CamillaDSP v4.
 *
 * Il protocollo non ha id di richiesta: le risposte arrivano nello stesso
 * ordine dei comandi, quindi si abbinano con una coda FIFO. Ogni risposta ha
 * la forma {"NomeComando": {"result": "Ok" | "Error", "value": ...}}; un
 * comando sconosciuto o malformato produce {"Invalid": {"error": "..."}}.
 */

export type CamillaCommand = string | Record<string, unknown>;
export type ConnectionStatus = "connecting" | "open" | "closed";

export class CamillaError extends Error {
  readonly command: string;
  readonly value: unknown;
  constructor(command: string, value: unknown, message?: string) {
    super(message ?? `${command}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
    this.name = "CamillaError";
    this.command = command;
    this.value = value;
  }
}

/** La richiesta non è partita, o la connessione è caduta prima della risposta. */
export class CamillaDisconnectedError extends Error {
  constructor(message = t("non connesso a CamillaDSP")) {
    super(message);
    this.name = "CamillaDisconnectedError";
  }
}

/** Comando di scrittura rifiutato perché le scritture sono disattivate. */
export class CamillaWriteBlockedError extends Error {
  readonly locked: boolean;
  constructor(command: string, locked = false) {
    super(locked ? t("Modifiche bloccate") : t("{command}: scrittura non consentita", { command }));
    this.locked = locked;
    this.name = "CamillaWriteBlockedError";
  }
}

export function commandName(command: CamillaCommand): string {
  if (typeof command === "string") return command;
  const keys = Object.keys(command);
  if (keys.length !== 1) throw new TypeError("un comando deve avere esattamente una chiave");
  return keys[0];
}

/** Comandi che non modificano lo stato di CamillaDSP. */
export function isReadOnlyCommand(name: string): boolean {
  // GetSignal*SinceLast e GetCaptureSignal*SinceLast azzerano solo il proprio
  // contatore per-connessione: sono letture.
  return /^(Get|Read|Validate)[A-Z]/.test(name);
}

/** Scritture che restano consentite a lucchetto chiuso (stessa lista di server/services/editLock.ts). */
export const LOCK_ALLOWED_WRITES: ReadonlySet<string> = new Set([
  "SetVolume",
  "SetMute",
  "AdjustVolume",
  "ToggleMute",
  "SetFaderVolume",
  "SetFaderMute",
  "SetFaderExternalVolume",
  "AdjustFaderVolume",
  "ToggleFaderMute",
  "ResetClippedSamples",
]);

/** Minimo indispensabile di WebSocket, per poter iniettare un finto socket nei test. */
export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface CamillaWsOptions {
  url: string;
  /** Se false (predefinito) vengono inviati solo i comandi di lettura. */
  allowWrites?: boolean;
  /**
   * Con allowWrites attivo, limita le scritture ai comandi elencati
   * (null = qualsiasi comando).
   */
  allowedWrites?: ReadonlySet<string> | null;
  /** Blocco modifiche globale: se restituisce true passano solo letture e volume/mute. */
  isLocked?: () => boolean;
  requestTimeoutMs?: number;
  reconnectMinMs?: number;
  reconnectMaxMs?: number;
  createSocket?: (url: string) => WebSocketLike;
}

interface Pending {
  name: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const WS_OPEN = 1;

export class CamillaWs {
  private readonly options: Required<CamillaWsOptions>;
  private socket: WebSocketLike | null = null;
  private pending: Pending[] = [];
  private status: ConnectionStatus = "closed";
  private wanted = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay: number;
  private readonly listeners = new Set<(status: ConnectionStatus) => void>();

  constructor(options: CamillaWsOptions) {
    this.options = {
      allowWrites: false,
      allowedWrites: null,
      isLocked: () => false,
      requestTimeoutMs: 5000,
      reconnectMinMs: 500,
      reconnectMaxMs: 5000,
      createSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
      ...options,
    };
    this.reconnectDelay = this.options.reconnectMinMs;
  }

  get connectionStatus(): ConnectionStatus {
    return this.status;
  }

  get writesAllowed(): boolean {
    return this.options.allowWrites;
  }

  /** Numero di richieste in attesa di risposta. */
  get pendingCount(): number {
    return this.pending.length;
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Apre la connessione e la mantiene aperta, riconnettendosi quando cade. */
  connect(): void {
    this.wanted = true;
    if (this.socket) return;
    this.clearReconnectTimer();
    this.open();
  }

  /** Chiude la connessione e smette di riconnettersi. */
  close(): void {
    this.wanted = false;
    this.clearReconnectTimer();
    this.dropSocket(new CamillaDisconnectedError(t("connessione chiusa")));
  }

  /** Invia un comando e restituisce il `value` della risposta. */
  request<T = unknown>(command: CamillaCommand): Promise<T> {
    const name = commandName(command);
    if (!isReadOnlyCommand(name)) {
      if (this.options.isLocked() && !LOCK_ALLOWED_WRITES.has(name)) {
        return Promise.reject(new CamillaWriteBlockedError(name, true));
      }
      const allowed = this.options.allowedWrites;
      if (!this.options.allowWrites || (allowed && !allowed.has(name))) {
        return Promise.reject(new CamillaWriteBlockedError(name));
      }
    }
    const socket = this.socket;
    if (!socket || this.status !== "open" || socket.readyState !== WS_OPEN) {
      return Promise.reject(new CamillaDisconnectedError());
    }
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = {
        name,
        resolve: resolve as (value: unknown) => void,
        reject,
        // Una risposta persa sfaserebbe la coda: meglio ripartire da capo.
        timer: setTimeout(() => this.resync(t("{name}: nessuna risposta", { name })), this.options.requestTimeoutMs),
      };
      this.pending.push(entry);
      try {
        socket.send(JSON.stringify(command));
      } catch (err) {
        this.resync(t("{name}: invio non riuscito ({err})", { name, err: (err as Error).message }));
      }
    });
  }

  // ---- Letture ----

  getVersion = () => this.request<string>("GetVersion");
  getState = () => this.request<ProcessingState>("GetState");
  getStopReason = () => this.request<StopReason>("GetStopReason");
  getCaptureRate = () => this.request<number>("GetCaptureRate");
  getRateAdjust = () => this.request<number>("GetRateAdjust");
  getBufferLevel = () => this.request<number>("GetBufferLevel");
  getProcessingLoad = () => this.request<number>("GetProcessingLoad");
  getResamplerLoad = () => this.request<number>("GetResamplerLoad");
  getClippedSamples = () => this.request<number>("GetClippedSamples");
  getSignalLevelsSinceLast = () => this.request<SignalLevels>("GetSignalLevelsSinceLast");
  getFaders = () => this.request<Fader[]>("GetFaders");
  getChannelLabels = () => this.request<ChannelLabels>("GetChannelLabels");
  getConfigFilePath = () => this.request<string | null>("GetConfigFilePath");
  getConfig = async () => JSON.parse(await this.request<string>("GetConfigJson")) as CamillaConfig;

  // ---- Scritture (rifiutate se allowWrites è false o il comando non è tra quelli consentiti) ----

  setFaderVolume = (fader: number, volume: number) =>
    this.request<null>({ SetFaderVolume: [fader, volume] });
  setFaderMute = (fader: number, mute: boolean) =>
    this.request<null>({ SetFaderMute: [fader, mute] });
  resetClippedSamples = () => this.request<null>("ResetClippedSamples");

  // ---- Interni ----

  private open(): void {
    this.setStatus("connecting");
    let socket: WebSocketLike;
    try {
      socket = this.options.createSocket(this.options.url);
    } catch {
      this.setStatus("closed");
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.reconnectDelay = this.options.reconnectMinMs;
      this.setStatus("open");
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.handleMessage(event.data);
    };
    socket.onerror = () => {
      // seguito sempre da onclose, che fa il lavoro
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.dropSocket(new CamillaDisconnectedError(t("connessione persa")));
      this.scheduleReconnect();
    };
  }

  private handleMessage(data: unknown): void {
    let name: string;
    let body: { result?: string; value?: unknown; error?: unknown };
    try {
      const message = JSON.parse(String(data)) as Record<string, typeof body>;
      name = Object.keys(message)[0];
      body = message[name] ?? {};
    } catch {
      this.resync(t("risposta non decodificabile"));
      return;
    }
    const entry = this.pending.shift();
    if (!entry) return; // risposta non richiesta: si ignora
    clearTimeout(entry.timer);

    if (name === "Invalid") {
      entry.reject(new CamillaError(entry.name, body.error, t("{name}: comando non valido ({err})", { name: entry.name, err: String(body.error) })));
    } else if (name !== entry.name) {
      entry.reject(new CamillaError(entry.name, null, t("{name}: ricevuta la risposta di {other}", { name: entry.name, other: name })));
      this.resync(`coda sfasata: atteso ${entry.name}, ricevuto ${name}`);
    } else if (body.result === "Ok") {
      entry.resolve(body.value ?? null);
    } else {
      entry.reject(new CamillaError(name, body.value ?? body.result));
    }
  }

  /** La coda non è più affidabile: si chiude e si riapre la connessione. */
  private resync(reason: string): void {
    this.dropSocket(new CamillaDisconnectedError(reason));
    this.scheduleReconnect();
  }

  private dropSocket(reason: Error): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try {
        socket.close();
      } catch {
        // già chiuso
      }
    }
    const pending = this.pending;
    this.pending = [];
    for (const entry of pending) {
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.setStatus("closed");
  }

  private scheduleReconnect(): void {
    if (!this.wanted || this.reconnectTimer !== null) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.options.reconnectMaxMs);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wanted && !this.socket) this.open();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }
}
