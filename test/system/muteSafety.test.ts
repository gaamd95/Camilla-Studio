import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { WebSocketServer } from "ws";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CamillaProcess, configFromArgs, statefileFromArgs } from "../../server/services/camillaProcess.ts";
import { muteInStatefile } from "../../server/services/statefile.ts";
import { StateStore } from "../../server/services/stateStore.ts";
import { DEFAULT_VOLUME_SYNC } from "../../server/services/systemSettings.ts";
import { VolumeSync, VolumeSyncError } from "../../server/services/volumeSync.ts";
import { freePort, startFakeCamilla, waitFor } from "./helpers.ts";
import type { FakeCamilla } from "./helpers.ts";

// Solo finti CamillaDSP su porte libere e cartelle temporanee: il CamillaDSP vero
// e C:/camilladsp non vengono mai toccati.

class FakeReader extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  killed = false;
  emitReading(scalar: number | null, muted: boolean | null = false) {
    this.stdout.write(`${JSON.stringify({ scalar, muted, device: scalar === null ? null : "dev" })}\n`);
  }
  kill() {
    if (this.killed) return true;
    this.killed = true;
    setImmediate(() => this.emit("exit", null, "SIGTERM"));
    return true;
  }
}

const FAST = {
  restartMinMs: 20,
  restartMaxMs: 80,
  stableMs: 60_000,
  reconnectMinMs: 20,
  reconnectMaxMs: 80,
  watchMs: 120,
  silenceMs: 60_000,
  readingTimeoutMs: 150,
};

describe("mute di sicurezza in VolumeSync", () => {
  let camilla: FakeCamilla;
  let dir: string;
  let readers: FakeReader[];
  let sync: VolumeSync | null;

  const make = (
    settings: Partial<typeof DEFAULT_VOLUME_SYNC> = {},
    overrides: Partial<ConstructorParams> = {},
  ) => {
    sync = new VolumeSync({
      camillaUrl: camilla.url,
      settings: { ...DEFAULT_VOLUME_SYNC, enabled: true, ...settings },
      state: new StateStore(dir),
      platform: "win32",
      spawnReader: () => {
        const reader = new FakeReader();
        readers.push(reader);
        return reader as unknown as ChildProcess;
      },
      timings: FAST,
      ...overrides,
    });
    return sync;
  };
  type ConstructorParams = ConstructorParameters<typeof VolumeSync>[0];

  beforeEach(async () => {
    camilla = await startFakeCamilla();
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-mute-"));
    readers = [];
    sync = null;
  });
  afterEach(async () => {
    sync?.stop();
    await camilla.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("sequenza: SetMute true, SetVolume, SetMute con il mute di Windows", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    expect(camilla.received).toEqual([{ SetMute: true }]);
    expect(s.status().safety).toBe("muted-waiting");

    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received).toEqual([{ SetMute: true }, { SetVolume: -30 }, { SetMute: false }]);
    expect(s.status().safety).toBe("synced");
  });

  it("con Windows in mute il mute resta", async () => {
    const s = make();
    s.start();
    await waitFor(() => readers.length === 1);
    await waitFor(() => s.status().camilla_connected);
    readers[0].emitReading(0.5, true);
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received[2]).toEqual({ SetMute: true });
  });

  it("il mute di Windows parte solo dopo l'Ok del volume", async () => {
    // finto CamillaDSP che trattiene la risposta a SetVolume finché non viene rilasciata
    const received: unknown[] = [];
    let release: (() => void) | null = null;
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => server.on("listening", () => resolve()));
    server.on("connection", (socket) => {
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as Record<string, unknown>;
        received.push(message);
        const command = Object.keys(message)[0];
        const reply = () => socket.send(JSON.stringify({ [command]: { result: "Ok" } }));
        if (command === "SetVolume") release = reply;
        else reply();
      });
    });
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const s = make({}, { camillaUrl: url });
      s.start();
      await waitFor(() => s.status().camilla_connected && readers.length === 1);
      readers[0].emitReading(0.5, false);
      await waitFor(() => received.length === 2);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(received).toEqual([{ SetMute: true }, { SetVolume: -30 }]);
      expect(s.status().safety).toBe("muted-waiting");
      (release as unknown as () => void)();
      await waitFor(() => received.length === 3);
      expect(received[2]).toEqual({ SetMute: false });
      expect(s.status().safety).toBe("synced");
    } finally {
      for (const client of server.clients) client.terminate();
      server.close();
    }
  });

  it("se l'Ok del volume non arriva entro il timeout si torna in attesa e si riprova", async () => {
    const received: unknown[] = [];
    let swallow = true;
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => server.on("listening", () => resolve()));
    server.on("connection", (socket) => {
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as Record<string, unknown>;
        received.push(message);
        const command = Object.keys(message)[0];
        if (command === "SetVolume" && swallow) return; // nessuna risposta
        socket.send(JSON.stringify({ [command]: { result: "Ok" } }));
      });
    });
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const s = make({}, { camillaUrl: url, timings: { ...FAST, ackTimeoutMs: 100 } });
      s.start();
      await waitFor(() => s.status().camilla_connected && readers.length === 1);
      readers[0].emitReading(0.5, false);
      await waitFor(() => received.filter((m) => "SetVolume" in (m as object)).length === 2);
      expect(received.some((m) => JSON.stringify(m) === JSON.stringify({ SetMute: false }))).toBe(false);
      swallow = false;
      await waitFor(() => s.status().safety === "synced");
      expect(received[received.length - 1]).toEqual({ SetMute: false });
    } finally {
      for (const client of server.clients) client.terminate();
      server.close();
    }
  });

  it("sync spento mentre il suono è in mute di sicurezza: il mute si toglie comunque", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected);
    await waitFor(() => s.status().safety === "timeout");
    s.configure({ enabled: false });
    await waitFor(() => !s.status().camilla_connected);
    expect(s.status().muted_by_safety).toBe(true);
    expect(s.canUnmuteOffline()).toBe(true);
    expect(() => s.unmute()).toThrow(VolumeSyncError); // la via normale non c'è più
    await s.unmuteOffline();
    expect(camilla.received[camilla.received.length - 1]).toEqual({ SetMute: false });
    expect(s.status().muted_by_safety).toBe(false);
    await expect(s.unmuteOffline()).rejects.toThrow(VolumeSyncError);
  });

  it("senza lettura valida entro il timeout il mute resta e lo stato è timeout", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected);
    readers[0].emitReading(null, null); // lettura non valida (nessun dispositivo)
    await waitFor(() => s.status().safety === "timeout");
    expect(camilla.received).toEqual([{ SetMute: true }]); // mai un SetMute false
    expect(s.status().error).toMatch(/non letto/);
  });

  it("togli mute a mano: SetMute false e stato manual", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected);
    await waitFor(() => s.status().safety === "timeout");
    s.unmute();
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received[1]).toEqual({ SetMute: false });
    expect(s.status().safety).toBe("manual");
    expect(() => s.unmute()).toThrow(VolumeSyncError); // niente da togliere
    // una lettura tardiva sincronizza comunque il volume
    readers[0].emitReading(0.5, false);
    await waitFor(() => s.status().safety === "synced");
    expect(camilla.received.slice(2)).toEqual([{ SetVolume: -30 }, { SetMute: false }]);
  });

  it("togli mute senza connessione o senza mute di sicurezza viene rifiutato", () => {
    const s = make({ mute_until_synced: false });
    expect(() => s.unmute()).toThrow(VolumeSyncError);
  });

  it("la sequenza si ripete a ogni riconnessione", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => s.status().safety === "synced");

    const port = camilla.port;
    await camilla.close();
    await waitFor(() => !s.status().camilla_connected);
    camilla = await startFakeCamilla(port);
    await waitFor(() => camilla.received.length === 3, 8000);
    // CamillaDSP riavviato: prima il mute, poi volume e mute di Windows dall'ultima lettura
    expect(camilla.received).toEqual([{ SetMute: true }, { SetVolume: -30 }, { SetMute: false }]);
    expect(s.status().safety).toBe("synced");
  });

  it("con il sync spento nessun mute automatico", async () => {
    const s = make({ enabled: false });
    s.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(camilla.connections).toBe(0);
    expect(s.status().safety).toBe("off");
    expect(s.wantsStartupMute()).toBe(false);
  });

  it("con mute_until_synced spento il comportamento è quello di prima", async () => {
    const s = make({ mute_until_synced: false });
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received).toEqual([{ SetVolume: -30 }, { SetMute: false }]);
    expect(s.status().safety).toBe("off");
  });

  it("fader Aux: usa SetFaderMute e SetFaderVolume", async () => {
    const s = make({ target: "aux2" });
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received).toEqual([
      { SetFaderMute: [2, true] },
      { SetFaderVolume: [2, -30] },
      { SetFaderMute: [2, false] },
    ]);
    expect(s.faderIndex).toBe(2);
  });

  it("l'impostazione si cambia a caldo e si salva", () => {
    const s = make();
    s.configure({ mute_until_synced: false });
    expect(s.status().mute_until_synced).toBe(false);
    expect(new StateStore(dir).get().volume_sync?.mute_until_synced).toBe(false);
    expect(() => s.configure({ mute_until_synced: "no" as unknown as boolean })).toThrow(VolumeSyncError);
  });
});

describe("statefile: mute prima dell'avvio", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-sf-"));
    file = path.join(dir, "statefile.yml");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const SAMPLE = [
    "---",
    "config_path: C:/camilladsp/configs/config.yml",
    "mute:",
    "  - false",
    "  - false",
    "  - true",
    "  - false",
    "  - false",
    "volume:",
    "  - -12.5",
    "  - 0.0",
    "  - 0.0",
    "  - 0.0",
    "  - 0.0",
    "",
  ].join("\n");

  it("mette mute[0] a true e conserva gli altri campi, senza file temporanei", () => {
    writeFileSync(file, SAMPLE);
    expect(muteInStatefile(file, 0)).toBe("written");
    expect(parse(readFileSync(file, "utf8"))).toEqual({
      config_path: "C:/camilladsp/configs/config.yml",
      mute: [true, false, true, false, false],
      volume: [-12.5, 0, 0, 0, 0],
    });
    expect(readdirSync(dir)).toEqual(["statefile.yml"]);
  });

  it("indice diverso e mute mancante: lo completa a 5 fader", () => {
    writeFileSync(file, "config_path: x.yml\nvolume: [0, 0, 0, 0, 0]\n");
    expect(muteInStatefile(file, 3)).toBe("written");
    expect(parse(readFileSync(file, "utf8")).mute).toEqual([false, false, false, true, false]);
  });

  it("file mancante: ne crea uno minimo, tutto in mute", () => {
    const logs: string[] = [];
    expect(muteInStatefile(file, 0, (m) => logs.push(m), { configPath: "C:/x/config.yml" })).toBe("created");
    expect(parse(readFileSync(file, "utf8"))).toEqual({
      config_path: "C:/x/config.yml",
      mute: [true, true, true, true, true],
      volume: [-30, 0, 0, 0, 0],
    });
    expect(logs).toHaveLength(1);
  });

  it("argomenti di camilladsp: statefile e config", () => {
    expect(statefileFromArgs(["-p", "1234", "-s", "C:/s.yml", "C:/c.yml"])).toBe("C:/s.yml");
    expect(statefileFromArgs(["--statefile", "s.yml"])).toBe("s.yml");
    expect(statefileFromArgs(["--statefile=s.yml", "c.yml"])).toBe("s.yml");
    expect(statefileFromArgs(["-p", "1234"])).toBeNull();
    expect(configFromArgs(["-p", "1234", "-s", "s.yml", "C:/c.yml"])).toBe("C:/c.yml");
    expect(configFromArgs(["-p", "1234"])).toBeNull();
    expect(configFromArgs(["-v"])).toBeNull();
  });

  it("CamillaProcess: statefile diverso negli argomenti -> avviso e mute scritto in quello degli argomenti", async () => {
    const argsFile = path.join(dir, "da-args.yml");
    const warnings: string[] = [];
    const proc = new CamillaProcess({
      settings: { manage: true, exe: path.join(dir, "finto.exe"), args: ["-s", argsFile, path.join(dir, "c.yml")] },
      camillaUrl: "ws://127.0.0.1:1",
      logFile: path.join(dir, "data", "camilladsp.log"),
      statefilePath: file,
      muteOnStart: () => true,
      probe: async () => false,
      log: { info: () => {}, warn: (m) => warnings.push(m) },
      spawnChild: () => {
        const child = new EventEmitter() as unknown as ChildProcess;
        Object.assign(child, { pid: 1, exitCode: null, signalCode: null, unref: () => {}, kill: () => true });
        return child;
      },
    });
    try {
      await proc.init();
      expect(existsSync(file)).toBe(false);
      expect(parse(readFileSync(argsFile, "utf8"))).toMatchObject({
        config_path: path.join(dir, "c.yml"),
        mute: [true, true, true, true, true],
      });
      expect(warnings.some((w) => w.includes("ATTENZIONE") && w.includes(argsFile))).toBe(true);
    } finally {
      await proc.shutdown(false);
    }
  });

  it("file illeggibile: non lancia, non scrive e segnala", () => {
    const logs: string[] = [];
    writeFileSync(file, "- [non una mappa");
    expect(muteInStatefile(file, 0, (m) => logs.push(m))).toBe("invalid");
    expect(readFileSync(file, "utf8")).toBe("- [non una mappa");
    expect(logs).toHaveLength(1);
  });

  it("CamillaProcess scrive lo statefile prima di ogni avvio, anche dopo un crash", async () => {
    writeFileSync(file, SAMPLE);
    const port = await freePort();
    const snapshots: unknown[] = [];
    let spawns = 0;
    const proc = new CamillaProcess({
      settings: { manage: true, exe: "finto", args: [] },
      camillaUrl: `ws://127.0.0.1:${port}`,
      logFile: path.join(dir, "data", "camilladsp.log"),
      statefilePath: file,
      muteOnStart: () => true,
      probe: async () => false,
      timings: { backoffMinMs: 20, backoffMaxMs: 40, probeCacheMs: 0 },
      spawnChild: () => {
        spawns += 1;
        snapshots.push((parse(readFileSync(file, "utf8")) as { mute: boolean[] }).mute);
        const child = new EventEmitter() as unknown as ChildProcess;
        Object.assign(child, { pid: 1, exitCode: null, signalCode: null, unref: () => {}, kill: () => true });
        if (spawns === 1) {
          // crash subito; nel frattempo "CamillaDSP" ha rimesso il mute a false
          setTimeout(() => {
            writeFileSync(file, SAMPLE.replace("  - true\n", "  - false\n"));
            child.emit("exit", 1, null);
          }, 20);
        }
        return child;
      },
    });
    try {
      await proc.init();
      await waitFor(() => spawns === 2);
      expect(snapshots[0]).toEqual([true, false, true, false, false]);
      expect(snapshots[1]).toEqual([true, false, false, false, false]);
    } finally {
      await proc.shutdown(false);
    }
  });

  it("CamillaProcess non scrive lo statefile se muteOnStart è false", async () => {
    writeFileSync(file, SAMPLE);
    const proc = new CamillaProcess({
      settings: { manage: true, exe: "finto", args: [] },
      camillaUrl: "ws://127.0.0.1:1",
      logFile: path.join(dir, "data", "camilladsp.log"),
      statefilePath: file,
      muteOnStart: () => false,
      probe: async () => false,
      spawnChild: () => {
        const child = new EventEmitter() as unknown as ChildProcess;
        Object.assign(child, { pid: 1, exitCode: null, signalCode: null, unref: () => {}, kill: () => true });
        return child;
      },
    });
    try {
      await proc.init();
      expect(readFileSync(file, "utf8")).toBe(SAMPLE);
    } finally {
      await proc.shutdown(false);
    }
  });
});
