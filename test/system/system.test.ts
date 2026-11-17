import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../server/app.ts";
import { probeWebSocket } from "../../server/services/camillaProcess.ts";
import { registerSystem } from "../../server/services/system.ts";
import type { SystemOptions } from "../../server/services/system.ts";
import { camillaProcessDefaults } from "../../server/services/systemSettings.ts";
import { DEFAULT_SETTINGS, SettingsError, parseSettings } from "../../server/settings.ts";
import { freePort, startFakeCamilla, waitFor } from "./helpers.ts";
import type { FakeCamilla } from "./helpers.ts";

class FakeReader extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  kill() {
    setImmediate(() => this.emit("exit", null, "SIGTERM"));
    return true;
  }
}

describe("studio.yml: volume_sync e camilladsp", () => {
  it("senza le chiavi valgono i predefiniti (tutto spento)", () => {
    const settings = parseSettings("port: 5010\n");
    expect(settings.volume_sync).toEqual({
      enabled: false,
      db_min: -60,
      db_max: 0,
      target: "main",
      mute_until_synced: true,
      bidirectional: true,
    });
    expect(settings.camilladsp.manage).toBe(false);
    // percorsi del sistema su cui girano i test (vedi platformDefaults.ts)
    expect(settings.camilladsp).toEqual(camillaProcessDefaults());
    if (process.platform === "win32") expect(settings.camilladsp.exe).toBe("C:/camilladsp/camilladsp.exe");
  });

  it("legge i valori indicati", () => {
    const settings = parseSettings(
      [
        "volume_sync: { enabled: true, db_min: -50, db_max: 5, target: Aux1 }",
        "camilladsp:",
        "  manage: true",
        '  exe: "D:/dsp/camilladsp.exe"',
        '  args: ["-p", 1234, "D:/dsp/config.yml"]',
      ].join("\n"),
    );
    expect(settings.volume_sync).toEqual({
      enabled: true,
      db_min: -50,
      db_max: 5,
      target: "aux1",
      mute_until_synced: true,
      bidirectional: true,
    });
    expect(parseSettings("volume_sync: { mute_until_synced: false }").volume_sync.mute_until_synced).toBe(false);
    expect(() => parseSettings("volume_sync: { mute_until_synced: 1 }")).toThrow(/true o false/);
    expect(settings.camilladsp).toEqual({
      manage: true,
      exe: "D:/dsp/camilladsp.exe",
      args: ["-p", "1234", "D:/dsp/config.yml"],
    });
    // i predefiniti condivisi non devono essere stati modificati
    expect(DEFAULT_SETTINGS.volume_sync.enabled).toBe(false);
    expect(DEFAULT_SETTINGS.camilladsp.manage).toBe(false);
  });

  it("rifiuta valori sbagliati con un messaggio chiaro", () => {
    expect(() => parseSettings("volume_sync: { db_max: 11 }")).toThrow(SettingsError);
    expect(() => parseSettings("volume_sync: { db_min: -5, db_max: -10 }")).toThrow(/db_min/);
    expect(() => parseSettings("volume_sync: { enabled: si }")).toThrow(/true o false/);
    expect(() => parseSettings("volume_sync: { target: aux9 }")).toThrow(/target/);
    expect(() => parseSettings("volume_sync: 3")).toThrow(/mappa/);
    expect(() => parseSettings("camilladsp: { manage: 1 }")).toThrow(/true o false/);
    expect(() => parseSettings("camilladsp: { args: -p 1234 }")).toThrow(/elenco/);
    expect(() => parseSettings('camilladsp: { exe: "" }')).toThrow(/percorso/);
  });

  it("studio.example.yml tiene spente le due funzioni", () => {
    const example = readFileSync(path.join(import.meta.dirname, "..", "..", "studio.example.yml"), "utf8");
    const settings = parseSettings(example, "studio.example.yml");
    expect(settings.volume_sync.enabled).toBe(false);
    expect(settings.camilladsp.manage).toBe(false);
  });
});

describe("/api/system", () => {
  let rootDir: string;
  let camilla: FakeCamilla;
  let app: FastifyInstance;
  let readers: FakeReader[];
  let exits: number;

  const start = async (overrides: Partial<SystemOptions> = {}) => {
    app = Fastify({ logger: false });
    registerSystem(app, {
      loaded: {
        settings: {
          ...DEFAULT_SETTINGS,
          statefile_path: path.join(rootDir, "statefile.yml"),
          camilla_port: camilla.port,
        },
        source: "defaults",
        file: null,
      },
      rootDir,
      version: "9.9.9",
      platform: "win32",
      requestExit: () => {
        exits += 1;
      },
      volumeSync: {
        spawnReader: () => {
          const reader = new FakeReader();
          readers.push(reader);
          return reader as unknown as ChildProcess;
        },
      },
      camillaProcess: { timings: { probeCacheMs: 0 } },
      ...overrides,
    });
    await app.ready();
  };

  beforeEach(async () => {
    rootDir = mkdtempSync(path.join(tmpdir(), "camilla-studio-sys-"));
    camilla = await startFakeCamilla();
    readers = [];
    exits = 0;
  });
  afterEach(async () => {
    await app?.close();
    await camilla.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("stato iniziale: tutto spento, CamillaDSP esterno agganciato", async () => {
    await start();
    const body = (await app.inject({ url: "/api/system" })).json();
    expect(body.studio).toMatchObject({ pid: process.pid, version: "9.9.9", can_shutdown: true });
    expect(body.volume_sync).toMatchObject({
      available: true,
      enabled: false,
      db_min: -60,
      db_max: 0,
      target: "main",
      reader: "stopped",
      windows: null,
    });
    expect(body.camilladsp).toMatchObject({ manage: false, state: "attached", pid: null });
    expect(body.logs.map((log: { id: string }) => log.id)).toEqual(["camilladsp", "studio"]);
    expect(body.autostart).toMatchObject({ kind: process.env.APPDATA ? "windows" : null });
    expect(body.autostart.install_script).toMatch(/install-autostart\.ps1$/);
    expect(readers).toHaveLength(0);
    expect(camilla.received).toEqual([]);
  });

  it("watch=1 accende solo la lettura del volume", async () => {
    await start();
    await app.inject({ url: "/api/system?watch=1" });
    expect(readers).toHaveLength(1);
    readers[0].stdout.write('{"scalar":0.3,"muted":false,"device":"d"}\n');
    await waitFor(async () => (await app.inject({ url: "/api/system?watch=1" })).json().volume_sync.db === -42);
    expect(camilla.received).toEqual([]);
  });

  it("interruttore e range via REST, salvati in data/state.json", async () => {
    await start();
    const post = (payload: unknown) =>
      app.inject({ method: "POST", url: "/api/system/volume-sync", payload: payload as object });

    const on = await post({ enabled: true, db_min: -40 });
    expect(on.statusCode).toBe(200);
    expect(on.json().volume_sync).toMatchObject({ enabled: true, db_min: -40, db_max: 0 });
    await waitFor(() => readers.length === 1);
    readers[0].stdout.write('{"scalar":0.5,"muted":true,"device":"d"}\n');
    await waitFor(() => camilla.received.length === 3);
    // mute_until_synced è attivo di default: mute, volume, poi il mute di Windows
    expect(camilla.received).toEqual([{ SetMute: true }, { SetVolume: -20 }, { SetMute: true }]);
    expect(on.json().volume_sync).toMatchObject({ mute_until_synced: true });
    expect(JSON.parse(readFileSync(path.join(rootDir, "data", "state.json"), "utf8"))).toEqual({
      volume_sync: { enabled: true, db_min: -40, db_max: 0 },
    });
    expect(existsSync(path.join(rootDir, "studio.yml"))).toBe(false);

    expect((await post({ db_min: 5 })).statusCode).toBe(400);
    expect((await post({ enabled: "no" })).statusCode).toBe(400);
    expect((await post([1])).statusCode).toBe(400);

    const off = await post({ enabled: false });
    expect(off.json().volume_sync.enabled).toBe(false);
  });

  it("togli mute: 409 senza mute di sicurezza, poi SetMute false e stato manual", async () => {
    await start({
      volumeSync: {
        spawnReader: () => {
          const reader = new FakeReader();
          readers.push(reader);
          return reader as unknown as ChildProcess;
        },
        timings: { readingTimeoutMs: 100 },
      },
    });
    const unmute = () => app.inject({ method: "POST", url: "/api/system/volume-sync/unmute", payload: {} });
    expect((await unmute()).statusCode).toBe(409); // sync spento
    await app.inject({ method: "POST", url: "/api/system/volume-sync", payload: { enabled: true } });
    await waitFor(() => camilla.received.length === 1);
    await waitFor(async () => (await app.inject({ url: "/api/system" })).json().volume_sync.safety === "timeout");
    const response = await unmute();
    expect(response.statusCode).toBe(200);
    expect(response.json().volume_sync.safety).toBe("manual");
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received).toEqual([{ SetMute: true }, { SetMute: false }]);
  });

  it("rifiuta le azioni chieste da pagine di altri siti", async () => {
    await start();
    const evil = { origin: "https://evil.example", host: "localhost:5010" };
    for (const url of ["/api/system/volume-sync", "/api/system/volume-sync/unmute","/api/system/shutdown", "/api/system/camilladsp/start"]) {
      const response = await app.inject({ method: "POST", url, headers: evil, payload: { enabled: true } });
      expect(response.statusCode).toBe(403);
    }
    expect(exits).toBe(0);
    expect(readers).toHaveLength(0);
    const same = await app.inject({
      method: "POST",
      url: "/api/system/volume-sync",
      headers: { origin: "http://localhost:5010", host: "localhost:5010" },
      payload: { db_max: -3 },
    });
    expect(same.statusCode).toBe(200);
  });

  it("senza manage i comandi sul processo rispondono 409", async () => {
    await start();
    for (const action of ["start", "stop", "restart"]) {
      const response = await app.inject({ method: "POST", url: `/api/system/camilladsp/${action}`, payload: {} });
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toMatch(/manage: true/);
    }
    expect(camilla.received).toEqual([]);
  });

  it("legge i log consentiti e nessun altro file", async () => {
    await start();
    expect((await app.inject({ url: "/api/system/logs/studio" })).json()).toMatchObject({
      exists: false,
      text: "",
    });
    mkdirSync(path.join(rootDir, "data"), { recursive: true });
    writeFileSync(path.join(rootDir, "data", "camilladsp.log"), "uno\ndue\ntre\n");
    const log = (await app.inject({ url: "/api/system/logs/camilladsp?lines=2" })).json();
    expect(log).toMatchObject({ exists: true, truncated: true, text: "due\ntre" });
    expect((await app.inject({ url: "/api/system/logs/..%2Fstate.json" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/system/logs/constructor" })).statusCode).toBe(404);
  });

  it("Spegni Studio chiede la chiusura; non ferma un CamillaDSP che non ha avviato", async () => {
    await start();
    const response = await app.inject({
      method: "POST",
      url: "/api/system/shutdown",
      payload: { stop_camilladsp: true },
    });
    expect(response.json()).toEqual({ ok: true, camilladsp_stopped: false });
    await waitFor(() => exits === 1);
    await app.close();
    expect(camilla.received).toEqual([]); // nessun Exit al CamillaDSP esterno
  });

  it("Spegni Studio: il CamillaDSP gestito si ferma solo con la conferma", async () => {
    const port = await freePort();
    const dummy = path.join(import.meta.dirname, "dummyCamilla.mjs");
    const pids: number[] = [];
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      for (const confirm of [false, true]) {
        await start({
          loaded: {
            settings: {
              ...DEFAULT_SETTINGS,
              statefile_path: path.join(rootDir, "statefile.yml"),
              camilla_port: port,
              camilladsp: { manage: true, exe: process.execPath, args: [dummy, String(port)] },
            },
            source: "defaults",
            file: null,
          },
        });
        const readStatus = async () => (await app.inject({ url: "/api/system" })).json().camilladsp;
        // all'avvio lo stato passa da "waiting" (controllo della porta) a "managed"/"attached"
        await waitFor(async () => (await readStatus()).state !== "waiting");
        const before = await readStatus();
        if (!confirm) {
          expect(before).toMatchObject({ manage: true, state: "managed" });
          pids.push(before.pid);
          await waitFor(() => probeWebSocket(`ws://127.0.0.1:${port}`, 1000));
        } else {
          // secondo giro: quello lasciato acceso viene ritrovato, non raddoppiato
          expect(before).toMatchObject({ manage: true, state: "attached", pid: null });
          const stop = await app.inject({ method: "POST", url: "/api/system/camilladsp/stop", payload: {} });
          expect(stop.statusCode).toBe(409);
        }
        const response = await app.inject({
          method: "POST",
          url: "/api/system/shutdown",
          payload: { stop_camilladsp: confirm },
        });
        // confermato ma non avviato da questo Studio: resta comunque acceso
        expect(response.json()).toEqual({ ok: true, camilladsp_stopped: false });
        await app.close();
        expect(alive(pids[0])).toBe(true);
        // senza PID file (non è un orfano nostro) il secondo Studio può solo agganciarsi
        rmSync(path.join(rootDir, "data", "camilladsp.pid"), { force: true });
      }

      // terzo giro: Studio lo avvia e, con la conferma, lo ferma
      process.kill(pids[0]);
      await waitFor(() => !alive(pids[0]));
      await start({
        loaded: {
          settings: {
            ...DEFAULT_SETTINGS,
            statefile_path: path.join(rootDir, "statefile.yml"),
            camilla_port: port,
            camilladsp: { manage: true, exe: process.execPath, args: [dummy, String(port)] },
          },
          source: "defaults",
          file: null,
        },
      });
      await waitFor(async () => (await app.inject({ url: "/api/system" })).json().camilladsp.state !== "waiting");
      const managed = (await app.inject({ url: "/api/system" })).json().camilladsp;
      expect(managed.state).toBe("managed");
      pids.push(managed.pid);
      const response = await app.inject({
        method: "POST",
        url: "/api/system/shutdown",
        payload: { stop_camilladsp: true },
      });
      expect(response.json()).toEqual({ ok: true, camilladsp_stopped: true });
      await app.close();
      await waitFor(() => !alive(managed.pid));
    } finally {
      for (const pid of pids) {
        try {
          process.kill(pid);
        } catch {
          // già terminato
        }
      }
    }
  }, 30_000);

  it("fuori da Windows la sincronizzazione non è disponibile", async () => {
    await start({ platform: "linux", volumeSync: { hasPulse: () => false } });
    const body = (await app.inject({ url: "/api/system?watch=1" })).json();
    expect(body.volume_sync).toMatchObject({ available: false, enabled: false });
    expect(body.autostart).toMatchObject({ kind: "systemd", supported: true });
    expect(body.autostart.install_script).toMatch(/install-autostart\.sh$/);
    const response = await app.inject({
      method: "POST",
      url: "/api/system/volume-sync",
      payload: { enabled: true },
    });
    expect(response.statusCode).toBe(400);
    expect(readers).toHaveLength(0);
  });

  it("lo stato segnala l'esposizione in rete (bind_address non loopback)", async () => {
    await start();
    expect((await app.inject({ url: "/api/system" })).json().studio).toMatchObject({
      bind_address: "127.0.0.1",
      lan_exposed: false,
    });
    await app.close();
    await start({
      loaded: {
        settings: {
          ...DEFAULT_SETTINGS,
          statefile_path: path.join(rootDir, "statefile.yml"),
          camilla_port: camilla.port,
          bind_address: "0.0.0.0",
        },
        source: "defaults",
        file: null,
      },
    });
    expect((await app.inject({ url: "/api/system" })).json().studio.lan_exposed).toBe(true);
  });

  it("buildApp registra le rotte di Sistema", async () => {
    app = await buildApp({
      loaded: {
        settings: { ...DEFAULT_SETTINGS, camilla_port: camilla.port, port: 0 },
        source: "defaults",
        file: null,
      },
      rootDir,
      logger: false,
      hostPort: () => 80,
    });
    await app.ready();
    const body = (await app.inject({ url: "/api/system" })).json();
    expect(body.studio.can_shutdown).toBe(false);
    expect(body.volume_sync.enabled).toBe(false);
    const shutdown = await app.inject({ method: "POST", url: "/api/system/shutdown", payload: {} });
    expect(shutdown.statusCode).toBe(501);
  });
});
