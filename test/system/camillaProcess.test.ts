import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CamillaProcess, CamillaProcessError, probeWebSocket } from "../../server/services/camillaProcess.ts";
import { rotateIfLarge, tailFile } from "../../server/services/logFiles.ts";
import { freePort, startFakeCamilla, waitFor } from "./helpers.ts";

// Il processo gestito nei test è sempre questo finto camilladsp (un piccolo script Node)
// su una porta libera scelta al momento: il CamillaDSP vero non viene mai toccato.
const DUMMY = path.join(path.dirname(fileURLToPath(import.meta.url)), "dummyCamilla.mjs");

const FAST = {
  backoffMinMs: 40,
  backoffMaxMs: 200,
  stableMs: 60_000,
  attachPollMs: 60,
  stopTimeoutMs: 3000,
  probeTimeoutMs: 1000,
  probeCacheMs: 0,
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("CamillaProcess", () => {
  let dir: string;
  let logFile: string;
  let port: number;
  let proc: CamillaProcess | null;
  const strayPids: number[] = [];

  const make = (extraArgs: string[] = [], manage = true, timings = {}) => {
    proc = new CamillaProcess({
      settings: { manage, exe: process.execPath, args: [DUMMY, String(port), ...extraArgs] },
      camillaUrl: `ws://127.0.0.1:${port}`,
      logFile,
      timings: { ...FAST, ...timings },
    });
    return proc;
  };
  const listening = () => probeWebSocket(`ws://127.0.0.1:${port}`, 1000);

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-cp-"));
    logFile = path.join(dir, "data", "camilladsp.log");
    port = await freePort();
    proc = null;
  });
  afterEach(async () => {
    await proc?.shutdown(true);
    for (const pid of strayPids.splice(0)) {
      try {
        process.kill(pid);
      } catch {
        // già terminato
      }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("manage=false: non avvia nulla e rifiuta i comandi", async () => {
    const p = make([], false);
    await p.init();
    expect(await p.status()).toMatchObject({ manage: false, state: "stopped", pid: null });
    await expect(p.start()).rejects.toThrow(CamillaProcessError);
    await expect(p.stop()).rejects.toThrow(CamillaProcessError);
    expect(await listening()).toBe(false);
  });

  it("manage=false con CamillaDSP esterno: risulta agganciato", async () => {
    const external = await startFakeCamilla(port);
    try {
      const p = make([], false);
      await p.init();
      expect(await p.status()).toMatchObject({ state: "attached", pid: null });
    } finally {
      await external.close();
    }
  });

  it("avvia il processo nascosto, scrive il log e lo ferma con Exit", async () => {
    const p = make();
    await p.init();
    const status = await p.status();
    expect(status).toMatchObject({ manage: true, state: "managed", restarts: 0, error: null });
    expect(status.pid).toBeGreaterThan(0);
    expect(status.uptime_s).toBeGreaterThanOrEqual(0);
    const pid = status.pid as number;
    strayPids.push(pid);
    await waitFor(listening);
    await waitFor(() => readFileSync(logFile, "utf8").includes("riga su stderr"));
    const log = readFileSync(logFile, "utf8");
    expect(log).toMatch(/Camilla Studio avvia: /);
    expect(log).toContain(`dummy in ascolto sulla porta ${port}`);

    await p.start(); // già acceso: nessun secondo processo
    expect((await p.status()).pid).toBe(pid);

    await p.stop();
    expect(await p.status()).toMatchObject({ state: "stopped", pid: null });
    expect((await p.status()).last_exit).toMatchObject({ code: 0 });
    expect(readFileSync(logFile, "utf8")).toContain("dummy: ricevuto Exit");
    await waitFor(() => !alive(pid));
    // fermato apposta: non riparte da solo
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect((await p.status()).state).toBe("stopped");
  });

  it("se ignora Exit viene terminato dopo il tempo concesso", async () => {
    const p = make(["--ignore-exit"], true, { stopTimeoutMs: 300 });
    await p.init();
    const pid = (await p.status()).pid as number;
    strayPids.push(pid);
    await waitFor(listening);
    await p.stop();
    expect((await p.status()).state).toBe("stopped");
    await waitFor(() => !alive(pid));
  });

  it("probeWebSocket: solo chi risponde a GetVersion è CamillaDSP", async () => {
    const camilla = await startFakeCamilla(port);
    expect(await probeWebSocket(`ws://127.0.0.1:${port}`, 500)).toBe(true);
    await camilla.close();
    // un websocket muto (nessuna risposta) e un server HTTP qualsiasi non sono CamillaDSP
    const mute = new WebSocketServer({ host: "127.0.0.1", port });
    expect(await probeWebSocket(`ws://127.0.0.1:${port}`, 300)).toBe(false);
    await new Promise((resolve) => mute.close(resolve));
    const http = createServer((_req, res) => res.end("ciao"));
    await new Promise<void>((resolve) => http.listen(port, "127.0.0.1", resolve));
    expect(await probeWebSocket(`ws://127.0.0.1:${port}`, 300)).toBe(false);
    await new Promise((resolve) => http.close(resolve));
    expect(await probeWebSocket(`ws://127.0.0.1:${port}`, 300)).toBe(false);
  });

  it("orfano di una sessione precedente: adottato dal PID file, fermabile e riavviabile", async () => {
    const pidFile = path.join(dir, "data", "camilladsp.pid");
    const make2 = (extra: Record<string, unknown> = {}) =>
      new CamillaProcess({
        settings: { manage: true, exe: process.execPath, args: [DUMMY, String(port)] },
        camillaUrl: `ws://127.0.0.1:${port}`,
        logFile,
        pidFile,
        timings: { ...FAST },
        ...extra,
      });
    const first = make2();
    await first.init();
    const pid = (await first.status()).pid as number;
    strayPids.push(pid);
    await waitFor(listening);
    expect(readFileSync(pidFile, "utf8")).toBe(String(pid));
    await first.shutdown(false); // chiusura "brusca": il processo resta acceso e il PID file anche

    // un PID che non è un camilladsp: resta "attached", intoccabile
    const stranger = make2({ imageOf: () => "notepad.exe" });
    await stranger.init();
    expect(await stranger.status()).toMatchObject({ state: "attached", pid: null });
    await expect(stranger.stop()).rejects.toThrow(/non è stato avviato da Studio/);
    await stranger.shutdown(false);

    const second = make2();
    proc = second;
    await second.init();
    expect(await second.status()).toMatchObject({ state: "managed", pid });
    expect(second.owned).toBe(true);
    await second.restart();
    const after = await second.status();
    expect(after.state).toBe("managed");
    expect(after.pid).not.toBe(pid);
    strayPids.push(after.pid as number);
    await waitFor(() => !alive(pid));
    await second.stop();
    expect(existsSync(pidFile)).toBe(false);
    expect((await second.status()).state).toBe("stopped");
  });

  it("porta già occupata: si aggancia senza avviare un secondo CamillaDSP", async () => {
    const external = await startFakeCamilla(port);
    const p = make();
    try {
      await p.init();
      expect(await p.status()).toMatchObject({ manage: true, state: "attached", pid: null });
      await expect(p.stop()).rejects.toThrow(/non è stato avviato da Studio/);
      await expect(p.restart()).rejects.toThrow(CamillaProcessError);
      expect(external.received).toEqual([]); // nessun Exit al processo di qualcun altro
      expect(() => readFileSync(logFile)).toThrow(); // nessun avvio, nessun log
    } finally {
      await external.close();
    }
    // quando quello esterno sparisce, Studio avvia il suo
    await waitFor(async () => (await p.status()).state === "managed");
    strayPids.push((await p.status()).pid as number);
  });

  it("riavvia dopo una caduta, con attesa crescente", async () => {
    const p = make(["--crash-after", "150"]);
    await p.init();
    const first = (await p.status()).pid as number;
    strayPids.push(first);
    await waitFor(async () => (await p.status()).restarts >= 1);
    const crashed = await p.status();
    expect(crashed.last_exit).toMatchObject({ code: 3 });
    expect(crashed.error).toMatch(/CamillaDSP si è chiuso \(codice 3\)/);
    await waitFor(async () => {
      const s = await p.status();
      return s.state === "managed" && s.pid !== first;
    });
    strayPids.push((await p.status()).pid as number);
    await waitFor(async () => (await p.status()).restarts >= 2);
    await p.stop().catch(() => {});
    const log = readFileSync(logFile, "utf8");
    expect(log.match(/Camilla Studio avvia: /g)?.length).toBeGreaterThanOrEqual(2);
    expect(log).toContain("dummy: crash simulato");
  });

  it("eseguibile inesistente: errore visibile e nuovi tentativi", async () => {
    proc = new CamillaProcess({
      settings: { manage: true, exe: path.join(dir, "non-esiste.exe"), args: [] },
      camillaUrl: `ws://127.0.0.1:${port}`,
      logFile,
      timings: FAST,
    });
    await proc.init();
    await waitFor(async () => (await proc?.status())?.error != null);
    const status = await proc.status();
    expect(status.error).toMatch(/Avvio di CamillaDSP non riuscito/);
    expect(["waiting", "stopped"]).toContain(status.state);
    expect(status.pid).toBeNull();
  });

  it("alla chiusura di Studio può restare acceso, e al riavvio viene ritrovato", async () => {
    const p = make();
    await p.init();
    const pid = (await p.status()).pid as number;
    strayPids.push(pid);
    await waitFor(listening);
    await p.shutdown(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(alive(pid)).toBe(true);
    expect(await listening()).toBe(true);

    const next = make();
    await next.init();
    expect(await next.status()).toMatchObject({ state: "attached", pid: null });
    expect(alive(pid)).toBe(true);
  });

  it("alla chiusura di Studio, di norma, il processo gestito viene fermato", async () => {
    const p = make();
    await p.init();
    const pid = (await p.status()).pid as number;
    strayPids.push(pid);
    await waitFor(listening);
    await p.shutdown(true);
    await waitFor(() => !alive(pid));
  });
});

describe("file di log", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-log-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("ruota i file troppo grandi tenendone pochi", () => {
    const file = path.join(dir, "x.log");
    expect(rotateIfLarge(file, 10)).toBe(false);
    for (const generation of ["uno", "due", "tre", "quattro"]) {
      writeFileSync(file, `${generation} ${"x".repeat(20)}`);
      expect(rotateIfLarge(file, 10, 2)).toBe(true);
    }
    expect(readFileSync(`${file}.1`, "utf8")).toMatch(/^quattro/);
    expect(readFileSync(`${file}.2`, "utf8")).toMatch(/^tre/);
    expect(() => readFileSync(`${file}.3`)).toThrow();
    writeFileSync(file, "corto");
    expect(rotateIfLarge(file, 10, 2)).toBe(false);
  });

  it("legge la coda di un file", () => {
    const file = path.join(dir, "y.log");
    expect(tailFile(file)).toEqual({ exists: false, size: 0, truncated: false, text: "" });
    writeFileSync(file, Array.from({ length: 50 }, (_, i) => `riga ${i + 1}`).join("\r\n") + "\r\n");
    expect(tailFile(file, 100)).toMatchObject({ exists: true, truncated: false });
    const tail = tailFile(file, 3);
    expect(tail.text).toBe("riga 48\nriga 49\nriga 50");
    expect(tail.truncated).toBe(true);
    const small = tailFile(file, 100, 30);
    expect(small.truncated).toBe(true);
    expect(small.text.endsWith("riga 50")).toBe(true);
    expect(small.text.startsWith("riga ")).toBe(true);
  });
});

describe("CamillaProcess: chiudere Studio lasciando acceso CamillaDSP", () => {
  it("il processo gestito resta in esecuzione dopo l'uscita di Studio (shutdown(false))", async () => {
    const { spawnSync } = await import("node:child_process");
    const dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-leave-"));
    const port = await freePort();
    const host = path.join(path.dirname(fileURLToPath(import.meta.url)), "leaveRunningHost.ts");
    const out = spawnSync(process.execPath, [host, String(port), path.join(dir, "camilladsp.log"), DUMMY], { encoding: "utf8", timeout: 20_000 });
    const pid = Number(/pid (\d+)/.exec(out.stdout)?.[1] ?? 0);
    try {
      expect(pid).toBeGreaterThan(0);
      // Studio è uscito: il finto CamillaDSP deve rispondere ancora
      await new Promise((r) => setTimeout(r, 500));
      expect(await probeWebSocket(`ws://127.0.0.1:${port}`, 2000)).toBe(true);
    } finally {
      try {
        if (pid) process.kill(pid);
      } catch {
        // già terminato
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 30_000);
});
