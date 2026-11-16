import { t } from "../i18n/index.ts";
// Camilla Studio - invio delle modifiche a CamillaDSP mentre si trascina.
//
// Regole (dal piano):
// - parametri di un filtro: `SetConfigValue` sul puntatore JSON
//   `/filters/<nome>/parameters` con l'oggetto completo dei parametri.
//   Formato verificato sui sorgenti v4.1.3 (socketserver.rs):
//     comando   {"SetConfigValue": ["/filters/low_Boost/parameters", {...}]}
//     risposta  {"SetConfigValue": {"result": "Ok"}}
//   dove `result` può anche essere "RateLimitExceededError" o un oggetto come
//   {"ConfigValidationError": "..."}. Ripiego: `SetConfigJson` con la config
//   intera, se `SetConfigValue` non è disponibile o non trova il percorso.
// - coalescenza guidata dalle risposte: una sola richiesta in volo, per ogni
//   chiave vince l'ultimo valore, al massimo 30 invii al secondo, nuovo
//   tentativo su RateLimitExceededError.
// - modifiche strutturali: un invio per azione (`SetConfigJson`), mai durante
//   un trascinamento; scartano gli aggiornamenti dei parametri ancora in coda,
//   perché la config intera li contiene già.

import type { CamillaConfig } from "../types/camilla.ts";

export const MAX_UPDATES_PER_SECOND = 30;
const RATE_LIMIT_RETRY_MS = 60;
const MAX_RATE_LIMIT_RETRIES = 20;

/** Il minimo che serve del client websocket. */
export interface Requester {
  request<T = unknown>(command: string | Record<string, unknown>): Promise<T>;
}

/** Puntatore JSON (RFC 6901) ai parametri di un filtro. */
export function filterParametersPointer(name: string): string {
  return `/filters/${name.replaceAll("~", "~0").replaceAll("/", "~1")}/parameters`;
}

function errorValue(error: unknown): unknown {
  return (error as { value?: unknown } | null)?.value;
}

export function isRateLimitError(error: unknown): boolean {
  return errorValue(error) === "RateLimitExceededError";
}

/** `SetConfigValue` non esiste (versioni vecchie) o non trova il percorso: si passa a SetConfigJson. */
export function needsFullConfigFallback(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null;
  if (e?.name !== "CamillaError") return false;
  const value = errorValue(error);
  if (value !== null && typeof value === "object" && "InvalidRequestError" in value) return true;
  return typeof e.message === "string" && (e.message.includes("comando non valido") || e.message.includes("invalid command"));
}

export interface CoalescerOptions {
  /** Intervallo minimo tra due invii, in ms. */
  minIntervalMs?: number;
  now?: () => number;
  onError?: (error: unknown, key: string) => void;
  /** Chiamata quando non resta nulla da inviare. */
  onIdle?: () => void;
}

/**
 * Coda "vince l'ultimo": per ogni chiave tiene solo il valore più recente e
 * manda una richiesta alla volta, aspettando la risposta prima della successiva.
 */
export class Coalescer<V> {
  private readonly pending = new Map<string, V>();
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSentAt = -Infinity;
  private retries = 0;
  private idleWaiters: Array<() => void> = [];
  private readonly send: (key: string, value: V) => Promise<unknown>;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly onError?: (error: unknown, key: string) => void;
  private readonly onIdle?: () => void;

  constructor(send: (key: string, value: V) => Promise<unknown>, options: CoalescerOptions = {}) {
    this.send = send;
    this.minIntervalMs = options.minIntervalMs ?? 1000 / MAX_UPDATES_PER_SECOND;
    this.now = options.now ?? (() => performance.now());
    this.onError = options.onError;
    this.onIdle = options.onIdle;
  }

  get busy(): boolean {
    return this.inFlight || this.pending.size > 0;
  }

  /** Mette in coda un valore: sostituisce quello eventualmente in attesa per la stessa chiave. */
  push(key: string, value: V): void {
    this.pending.set(key, value);
    this.pump();
  }

  /** Scarta tutto quello che non è ancora partito. */
  clear(): void {
    this.pending.clear();
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.inFlight) this.settle();
  }

  /** Si risolve quando la coda è vuota e nessuna richiesta è in volo. */
  idle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    if (this.inFlight || this.timer !== null) return;
    if (this.pending.size === 0) {
      this.settle();
      return;
    }
    const wait = this.lastSentAt + this.minIntervalMs - this.now();
    if (wait > 0) {
      this.schedule(wait);
      return;
    }
    const [key, value] = this.pending.entries().next().value as [string, V];
    this.pending.delete(key);
    this.inFlight = true;
    this.lastSentAt = this.now();
    this.send(key, value).then(
      () => {
        this.retries = 0;
        this.inFlight = false;
        this.pump();
      },
      (error: unknown) => {
        this.inFlight = false;
        if (isRateLimitError(error) && this.retries < MAX_RATE_LIMIT_RETRIES) {
          this.retries++;
          // si riprova con lo stesso valore, a meno che nel frattempo ne sia arrivato uno più nuovo
          if (!this.pending.has(key)) this.pending.set(key, value);
          this.schedule(RATE_LIMIT_RETRY_MS);
          return;
        }
        this.retries = 0;
        this.onError?.(error, key);
        this.pump();
      },
    );
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, ms);
  }

  private settle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
    this.onIdle?.();
  }
}

export interface LiveUpdaterOptions extends CoalescerOptions {
  /** La config di lavoro corrente, per il ripiego su SetConfigJson. */
  getConfig: () => CamillaConfig | null;
}

/** Porta a CamillaDSP le modifiche dell'editor: parametri al volo e cambi strutturali. */
export class LiveUpdater {
  private readonly ws: Requester;
  private readonly getConfig: () => CamillaConfig | null;
  private readonly queue: Coalescer<Record<string, unknown>>;
  private structural: Promise<void> = Promise.resolve();
  private structuralPending = 0;
  /** Dopo il primo ripiego si smette di provare SetConfigValue. */
  private useFullConfig = false;

  constructor(ws: Requester, options: LiveUpdaterOptions) {
    this.ws = ws;
    this.getConfig = options.getConfig;
    this.queue = new Coalescer((name, parameters) => this.sendParameters(name, parameters), options);
  }

  get busy(): boolean {
    return this.queue.busy || this.structuralPending > 0;
  }

  /** Aggiorna i parametri di un filtro (coalescente: si può chiamare a ogni movimento del mouse). */
  setParameters(name: string, parameters: Record<string, unknown>): void {
    this.queue.push(name, parameters);
  }

  /** Si risolve quando tutti gli aggiornamenti dei parametri sono stati confermati. */
  idle(): Promise<void> {
    return this.queue.idle();
  }

  /**
   * Cambio strutturale: invia la config intera, una volta sola. Gli
   * aggiornamenti dei parametri ancora in coda vengono scartati (sono già
   * dentro `config`); quello eventualmente in volo viene atteso.
   */
  applyConfig(config: CamillaConfig): Promise<void> {
    this.structuralPending++;
    const run = async () => {
      try {
        this.queue.clear();
        await this.queue.idle();
        await this.sendFullConfig(config);
      } finally {
        this.structuralPending--;
      }
    };
    const result = this.structural.then(run, run);
    this.structural = result.catch(() => undefined);
    return result;
  }

  private async sendParameters(name: string, parameters: Record<string, unknown>): Promise<void> {
    if (!this.useFullConfig) {
      try {
        await this.ws.request({ SetConfigValue: [filterParametersPointer(name), parameters] });
        return;
      } catch (error) {
        if (!needsFullConfigFallback(error)) throw error;
        this.useFullConfig = true;
      }
    }
    const config = this.getConfig();
    if (!config?.filters?.[name]) throw new Error(t("filtro \"{name}\" non trovato nella config", { name }));
    const filters = { ...config.filters, [name]: { ...config.filters[name], parameters } };
    await this.ws.request({ SetConfigJson: JSON.stringify({ ...config, filters }) });
  }

  private async sendFullConfig(config: CamillaConfig): Promise<void> {
    const command = { SetConfigJson: JSON.stringify(config) };
    for (let attempt = 0; ; attempt++) {
      try {
        await this.ws.request(command);
        return;
      } catch (error) {
        if (!isRateLimitError(error) || attempt >= MAX_RATE_LIMIT_RETRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_RETRY_MS));
      }
    }
  }
}
