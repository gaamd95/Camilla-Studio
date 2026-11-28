// Camilla Studio - "Aggiorna ora": installa da sé una nuova versione e si riavvia.
//
// Studio si installa come copia git del repository (install.ps1 / install.sh), quindi aggiornare
// vuol dire: portare la copia sul tag della release, reinstallare le dipendenze se sono cambiate,
// ricostruire l'interfaccia e riavviare Studio lasciando acceso CamillaDSP. Passi:
//   1. fetch     git fetch --tags (nulla cambia sul disco)
//   2. checkout  sul tag vX.Y.Z (avanti veloce se si è su un ramo, altrimenti checkout del tag)
//   3. deps      npm ci, solo se package-lock.json è cambiato
//   4. build     vite build in dist.next, poi scambio con dist: l'interfaccia in uso non si rompe
//   5. restart   Studio si chiude e si riavvia (CamillaDSP resta acceso)
// Se un passo dopo il checkout fallisce si torna alla versione di prima (e alle sue dipendenze).
// Non si aggiorna una copia con modifiche locali: si spiega il motivo e restano le istruzioni.

import { spawn } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

export type SelfUpdateStep = "fetch" | "checkout" | "deps" | "build" | "restart";
export type SelfUpdateState = "idle" | "running" | "restarting" | "failed";

export interface SelfUpdateStatus {
  /** Si può aggiornare da qui; altrimenti `reason` (chiave di msg()) dice perché. */
  supported: boolean;
  reason: string | null;
  state: SelfUpdateState;
  step: SelfUpdateStep | null;
  /** Versione in installazione (senza "v"). */
  target: string | null;
  /** Messaggio italiano (chiave di msg()) dell'ultimo errore. */
  error: string | null;
  /** Ultime righe dei comandi, per capire un errore. */
  log: string[];
}

export interface CommandResult {
  code: number;
  output: string;
}

export type RunCommand = (file: string, args: string[], cwd: string) => Promise<CommandResult>;

export interface SelfUpdateOptions {
  rootDir: string;
  /** Riavvia Studio (lo fornisce index.ts). Senza, l'aggiornamento non è disponibile. */
  requestRestart?: () => void;
  /** Solo per i test. */
  run?: RunCommand;
  platform?: NodeJS.Platform;
}

const LOG_LINES = 40;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** Esegue un comando senza shell (su Windows npm è un .cmd: lo si lancia tramite cmd.exe). */
export const runCommand: RunCommand = (file, args, cwd) =>
  new Promise((resolve) => {
    const child = spawn(file, args, { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    let output = "";
    const add = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > 64_000) output = output.slice(-32_000);
    };
    child.stdout?.on("data", add);
    child.stderr?.on("data", add);
    child.on("error", (err) => resolve({ code: -1, output: `${output}\n${err.message}` }));
    child.on("close", (code) => resolve({ code: code ?? -1, output }));
  });

export class SelfUpdate {
  private state: SelfUpdateState = "idle";
  private step: SelfUpdateStep | null = null;
  private target: string | null = null;
  private error: string | null = null;
  private log: string[] = [];
  private readonly run: RunCommand;
  private readonly platform: NodeJS.Platform;
  private readonly options: SelfUpdateOptions;

  constructor(options: SelfUpdateOptions) {
    this.options = options;
    this.run = options.run ?? runCommand;
    this.platform = options.platform ?? process.platform;
  }

  private get root() {
    return this.options.rootDir;
  }

  private npm(args: string[]) {
    return this.platform === "win32" ? this.run("cmd.exe", ["/d", "/s", "/c", "npm.cmd", ...args], this.root) : this.run("npm", args, this.root);
  }

  private git(args: string[]) {
    return this.run("git", args, this.root);
  }

  private remember(output: string) {
    const lines = output.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l !== "");
    this.log = [...this.log, ...lines].slice(-LOG_LINES);
  }

  /** Si può aggiornare da qui? Null se sì, altrimenti il motivo. */
  async blocker(): Promise<string | null> {
    if (!this.options.requestRestart) return "aggiornamento automatico non disponibile in questa modalità";
    if (!existsSync(path.join(this.root, ".git"))) return "Studio non è una copia git: aggiorna a mano";
    const status = await this.git(["status", "--porcelain", "--untracked-files=no"]);
    if (status.code !== 0) return "git non trovato: aggiorna a mano";
    if (status.output.trim() !== "") return "ci sono file di Studio modificati a mano: aggiorna a mano";
    return null;
  }

  private cached: { at: number; reason: string | null } | null = null;

  /** Come blocker(), ricordato per un minuto: la vista Sistema chiede lo stato ogni pochi secondi. */
  private async cachedBlocker(): Promise<string | null> {
    if (this.cached && Date.now() - this.cached.at < 60_000) return this.cached.reason;
    const reason = await this.blocker();
    this.cached = { at: Date.now(), reason };
    return reason;
  }

  async status(): Promise<SelfUpdateStatus> {
    const reason = this.state === "idle" || this.state === "failed" ? await this.cachedBlocker() : null;
    return {
      supported: reason === null,
      reason,
      state: this.state,
      step: this.step,
      target: this.target,
      error: this.error,
      log: this.log,
    };
  }

  get busy(): boolean {
    return this.state === "running" || this.state === "restarting";
  }

  /**
   * Avvia l'aggiornamento a `version` e torna subito (lo stato si legge con status()). Errore se
   * è già in corso, la versione non è valida o l'aggiornamento non è possibile.
   */
  async start(version: string): Promise<void> {
    if (this.busy) throw new SelfUpdateError("aggiornamento già in corso");
    if (!VERSION.test(version)) throw new SelfUpdateError("versione non valida");
    const reason = await this.blocker();
    this.cached = { at: Date.now(), reason };
    if (reason) throw new SelfUpdateError(reason);
    this.state = "running";
    this.target = version;
    this.error = null;
    this.log = [];
    void this.install(version).catch((err: unknown) => {
      this.remember(err instanceof Error ? err.message : String(err));
      this.fail("aggiornamento non riuscito");
    });
  }

  private fail(error: string) {
    this.state = "failed";
    this.error = error;
  }

  private async install(version: string): Promise<void> {
    const tag = `v${version}`;
    const step = async (name: SelfUpdateStep, work: () => Promise<CommandResult>) => {
      this.step = name;
      const result = await work();
      this.remember(result.output);
      return result.code === 0;
    };

    // 1. fetch: nulla cambia
    if (!(await step("fetch", () => this.git(["fetch", "--tags", "--force", "origin"])))) {
      return this.fail("download da GitHub non riuscito");
    }
    const head = await this.git(["rev-parse", "HEAD"]);
    const branch = await this.git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const before = head.output.trim();
    const onBranch = branch.code === 0;
    const lockBefore = await this.git(["rev-parse", "HEAD:package-lock.json"]);

    // 2. checkout: su un ramo si va avanti veloce fino al tag, altrimenti si passa al tag
    const moved = await step("checkout", () =>
      onBranch ? this.git(["merge", "--ff-only", "--quiet", tag]) : this.git(["checkout", "--quiet", tag]),
    );
    if (!moved) return this.fail(onBranch ? "la copia di Studio non si può portare avanti fino alla nuova versione" : "versione non trovata");

    const rollback = async () => {
      await (onBranch ? this.git(["reset", "--keep", before]) : this.git(["checkout", "--quiet", before]));
    };

    // 3. deps: solo se il lockfile è cambiato
    const lockAfter = await this.git(["rev-parse", "HEAD:package-lock.json"]);
    const depsChanged = lockBefore.output.trim() !== lockAfter.output.trim();
    if (depsChanged && !(await step("deps", () => this.npm(["ci", "--no-audit", "--no-fund"])))) {
      await rollback();
      await this.npm(["ci", "--no-audit", "--no-fund"]);
      return this.fail("installazione delle dipendenze non riuscita: resta la versione di prima");
    }

    // 4. build in dist.next, poi scambio: se fallisce, dist resta quella in uso
    const next = path.join(this.root, "dist.next");
    const dist = path.join(this.root, "dist");
    const old = path.join(this.root, "dist.old");
    rmSync(next, { recursive: true, force: true });
    const vite = path.join("node_modules", "vite", "bin", "vite.js");
    const built = await step("build", () => this.run(process.execPath, [vite, "build", "--outDir", "dist.next", "--emptyOutDir"], this.root));
    if (!built || !existsSync(path.join(next, "index.html"))) {
      rmSync(next, { recursive: true, force: true });
      await rollback();
      if (depsChanged) await this.npm(["ci", "--no-audit", "--no-fund"]);
      return this.fail("costruzione dell'interfaccia non riuscita: resta la versione di prima");
    }
    try {
      rmSync(old, { recursive: true, force: true });
      if (existsSync(dist)) renameSync(dist, old);
      renameSync(next, dist);
    } catch (err) {
      // su Windows un file in uso può bloccare lo scambio: si rimette tutto com'era
      this.remember(err instanceof Error ? err.message : String(err));
      if (!existsSync(dist) && existsSync(old)) renameSync(old, dist);
      rmSync(next, { recursive: true, force: true });
      await rollback();
      if (depsChanged) await this.npm(["ci", "--no-audit", "--no-fund"]);
      return this.fail("costruzione dell'interfaccia non riuscita: resta la versione di prima");
    }
    rmSync(old, { recursive: true, force: true });

    // 5. restart
    this.step = "restart";
    this.state = "restarting";
    // si lascia il tempo alla pagina di leggere lo stato "restarting"
    setTimeout(() => this.options.requestRestart?.(), 1500);
  }
}

export class SelfUpdateError extends Error {}
