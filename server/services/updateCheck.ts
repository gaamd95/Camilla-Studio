import type { StateStore } from "./stateStore.ts";

/**
 * Controllo "aggiornamento disponibile": chiede a GitHub l'ultima release pubblicata di Camilla Studio
 * e la confronta con la versione di package.json. Nessun dato personale: solo una GET anonima con
 * User-Agent generico. Spento dall'interfaccia (data/state.json) o con STUDIO_NO_UPDATE_CHECK=1:
 * in quel caso nessuna richiesta di rete.
 */

export const RELEASES_URL = "https://api.github.com/repos/gaamd95/Camilla-Studio/releases/latest";
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const FIRST_CHECK_DELAY_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 10 * 1000;

interface SemVer {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

function parseSemVer(text: string): SemVer | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

/**
 * Confronto SemVer: <0 se a è più vecchia di b, 0 se uguali, >0 se più nuova.
 * Una versione stabile è più nuova di una prerelease della stessa versione (1.0.0 > 1.0.0-beta.2).
 * Versioni non valide: null.
 */
export function compareVersions(a: string, b: string): number | null {
  const va = parseSemVer(a);
  const vb = parseSemVer(b);
  if (!va || !vb) return null;
  for (const key of ["major", "minor", "patch"] as const) {
    if (va[key] !== vb[key]) return va[key] < vb[key] ? -1 : 1;
  }
  if (va.pre.length === 0 || vb.pre.length === 0) {
    return va.pre.length === vb.pre.length ? 0 : va.pre.length === 0 ? 1 : -1;
  }
  const n = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < n; i++) {
    const pa = va.pre[i];
    const pb = vb.pre[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const na = /^\d+$/.test(pa);
    const nb = /^\d+$/.test(pb);
    if (na && nb) return Number(pa) < Number(pb) ? -1 : 1;
    if (na) return -1;
    if (nb) return 1;
    return pa < pb ? -1 : 1;
  }
  return 0;
}

export interface UpdateCheckStatus {
  enabled: boolean;
  /** Spento da STUDIO_NO_UPDATE_CHECK=1: l'interruttore non può riaccenderlo. */
  forced_off: boolean;
  current: string;
  latest: string | null;
  available: boolean;
  url: string | null;
  published_at: string | null;
  checked_at: number | null;
  checking: boolean;
  /** Messaggio italiano (chiave di msg()), null se l'ultimo controllo è andato bene. */
  error: string | null;
}

export interface UpdateCheckOptions {
  currentVersion: string;
  state?: StateStore;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  log?: { info: (message: string) => void };
  /** Pianifica i controlli automatici in start(). false: solo "Controlla ora". */
  schedule?: boolean;
  firstDelayMs?: number;
  intervalMs?: number;
}

export class UpdateCheck {
  private readonly current: string;
  private readonly state: StateStore | undefined;
  private readonly forcedOff: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly log: { info: (message: string) => void };
  private readonly schedule: boolean;
  private readonly firstDelayMs: number;
  private readonly intervalMs: number;

  private latest: string | null = null;
  private url: string | null = null;
  private publishedAt: string | null = null;
  private checkedAt: number | null = null;
  private error: string | null = null;
  private running: Promise<void> | null = null;
  private timer: unknown = null;
  private started = false;
  /** Ultimo errore scritto nel log: lo stesso errore non si ripete a ogni controllo. */
  private loggedError: string | null = null;

  constructor(options: UpdateCheckOptions) {
    this.current = options.currentVersion;
    this.state = options.state;
    const env = options.env ?? process.env;
    this.forcedOff = env.STUDIO_NO_UPDATE_CHECK === "1" || env.STUDIO_NO_UPDATE_CHECK?.toLowerCase() === "true";
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimeout ?? ((fn, ms) => {
      const handle = setTimeout(fn, ms);
      handle.unref?.();
      return handle;
    });
    this.clearTimer = options.clearTimeout ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
    this.log = options.log ?? { info: () => {} };
    this.schedule = options.schedule ?? true;
    this.firstDelayMs = options.firstDelayMs ?? FIRST_CHECK_DELAY_MS;
    this.intervalMs = options.intervalMs ?? CHECK_INTERVAL_MS;

    // l'ultimo controllo salvato evita di richiedere subito dopo un riavvio
    const saved = this.state?.get().update_check;
    if (saved) {
      if (typeof saved.checked_at === "number" && Number.isFinite(saved.checked_at)) this.checkedAt = saved.checked_at;
      if (typeof saved.latest === "string") this.latest = saved.latest;
      if (typeof saved.url === "string") this.url = saved.url;
      if (typeof saved.published_at === "string") this.publishedAt = saved.published_at;
    }
  }

  get enabled(): boolean {
    return !this.forcedOff && this.state?.get().update_check?.enabled !== false;
  }

  status(): UpdateCheckStatus {
    const enabled = this.enabled;
    const newer = this.latest !== null && (compareVersions(this.latest, this.current) ?? 0) > 0;
    return {
      enabled,
      forced_off: this.forcedOff,
      current: this.current,
      latest: this.latest,
      available: enabled && newer,
      url: this.url,
      published_at: this.publishedAt,
      checked_at: this.checkedAt,
      checking: this.running !== null,
      error: enabled ? this.error : null,
    };
  }

  /** Avvia i controlli automatici: il primo poco dopo l'avvio (se l'ultimo ha più di 24 h), poi ogni 24 h. */
  start(): void {
    this.started = true;
    this.plan();
  }

  stop(): void {
    this.started = false;
    this.cancelTimer();
  }

  /** Accende o spegne il controllo (salvato in data/state.json). */
  setEnabled(enabled: boolean): void {
    this.state?.update({ update_check: { enabled } });
    if (!this.enabled) this.error = null;
    this.plan();
  }

  /** Controllo immediato ("Controlla ora"). Spento: non fa nulla. */
  async checkNow(): Promise<void> {
    if (!this.enabled) return;
    if (!this.running) {
      this.running = this.fetchLatest().finally(() => {
        this.running = null;
        this.plan();
      });
    }
    await this.running;
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private plan(): void {
    this.cancelTimer();
    if (!this.started || !this.schedule || !this.enabled) return;
    const due = this.checkedAt === null ? 0 : this.checkedAt + this.intervalMs - this.now();
    const delay = Math.max(this.firstDelayMs, due);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.checkNow();
    }, delay);
  }

  private async fetchLatest(): Promise<void> {
    let error: string | null = null;
    let detail = "";
    try {
      const response = await this.fetchFn(RELEASES_URL, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "camilla-studio" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.status === 404) {
        error = "Nessuna release pubblicata trovata su GitHub";
      } else if (response.status === 403 || response.status === 429) {
        error = "Troppe richieste a GitHub: riprovo più tardi";
      } else if (!response.ok) {
        error = "GitHub ha risposto con un errore ({code})";
        detail = String(response.status);
      } else {
        const body = (await response.json()) as Record<string, unknown>;
        const tag = typeof body.tag_name === "string" ? body.tag_name.trim().replace(/^v/i, "") : "";
        if (body.draft === true || body.prerelease === true) {
          // /releases/latest le esclude già: per sicurezza non si mostrano
          error = null;
        } else if (compareVersions(tag, "0.0.0") === null) {
          error = "Risposta di GitHub non valida";
        } else {
          this.latest = tag;
          this.url = typeof body.html_url === "string" && /^https:\/\//.test(body.html_url) ? body.html_url : null;
          this.publishedAt = typeof body.published_at === "string" ? body.published_at : null;
        }
      }
    } catch (err) {
      const name = (err as Error).name;
      error = name === "TimeoutError" || name === "AbortError" ? "GitHub non ha risposto in tempo" : "GitHub non raggiungibile";
      detail = (err as Error).message;
    }

    this.checkedAt = this.now();
    this.error = error === null ? null : error.replace("{code}", detail);
    if (error === null) {
      this.loggedError = null;
    } else if (this.loggedError !== error) {
      this.loggedError = error;
      this.log.info(`Controllo aggiornamenti non riuscito: ${this.error}${detail && !error.includes("{code}") ? ` (${detail})` : ""}`);
    }
    try {
      this.state?.update({
        update_check: {
          checked_at: this.checkedAt,
          latest: this.latest ?? undefined,
          url: this.url ?? undefined,
          published_at: this.publishedAt ?? undefined,
        },
      });
    } catch {
      // disco non scrivibile: resta il risultato in memoria
    }
  }
}
