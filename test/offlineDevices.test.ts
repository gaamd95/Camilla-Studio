import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { buildApp } from "../server/app.ts";
import { ConfigFiles, FileError } from "../server/services/configFiles.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import type { StudioSettings } from "../server/settings.ts";
import { freePort, waitFor } from "./system/helpers.ts";

const DUMMY = path.join(path.dirname(fileURLToPath(import.meta.url)), "system", "dummyCamilla.mjs");

const CONFIG = `# config di prova
title: Prova
devices:
  samplerate: 48000
  chunksize: 1024 # commento da conservare
  capture:
    type: Wasapi
    channels: 2
    format: F32
    device: "Line In (Example)"
    exclusive: false
  playback:
    type: Asio
    channels: 2
    device: "Example USB ASIO"
filters:
  gain:
    type: Gain
    parameters:
      gain: -3
pipeline: []
`;

let root: string;
let configDir: string;
let statefile: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "studio-offline-"));
  configDir = path.join(root, "configs");
  statefile = path.join(root, "statefile.yml");
  mkdirSync(configDir, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const service = () =>
  new ConfigFiles({
    configDir,
    coeffDir: path.join(root, "coeffs"),
    statefilePath: statefile,
    backupDir: path.join(root, "data", "backups"),
    layoutDir: path.join(root, "data", "layout"),
  });

describe("config senza estensione", () => {
  it("elenca solo i file senza estensione che sono config di CamillaDSP", () => {
    writeFileSync(path.join(configDir, "salvata-da-gui"), CONFIG);
    writeFileSync(path.join(configDir, "LEGGIMI"), "solo testo, non una config");
    writeFileSync(path.join(configDir, "binario"), Buffer.from([0, 1, 2, 3, 0, 100]));
    writeFileSync(path.join(configDir, ".nascosto"), CONFIG);
    writeFileSync(path.join(configDir, "note.txt"), CONFIG);
    writeFileSync(path.join(configDir, "normale.yml"), CONFIG);
    const list = service().listConfigs();
    expect(list.map((c) => [c.name, c.extensionless])).toEqual([
      ["normale.yml", false],
      ["salvata-da-gui", true],
    ]);
    expect(list[1]).toMatchObject({ valid: true, title: "Prova", active: false });
  });

  it("quella indicata dallo statefile risulta attiva e si può leggere", () => {
    writeFileSync(path.join(configDir, "attiva"), CONFIG);
    writeFileSync(statefile, `config_path: ${path.join(configDir, "attiva")}\nmute: [false, false, false, false, false]\n`);
    const files = service();
    expect(files.listConfigs().find((c) => c.name === "attiva")?.active).toBe(true);
    expect(files.readConfig("attiva").config).toMatchObject({ title: "Prova" });
    // un file senza estensione qualunque resta illeggibile
    writeFileSync(path.join(configDir, "LEGGIMI"), "testo");
    expect(() => files.readConfig("LEGGIMI")).toThrow(FileError);
  });

  it("Rinomina in .yml: rinomina e aggiorna config_path nello statefile, lasciando il resto", () => {
    writeFileSync(path.join(configDir, "attiva"), CONFIG);
    writeFileSync(statefile, `config_path: ${path.join(configDir, "attiva")}\nmute:\n  - true\n  - false\nvolume: [-20, 0]\n`);
    const result = service().renameToYml("attiva");
    expect(result.statefile_updated).toBe(true);
    expect(result.config).toMatchObject({ name: "attiva.yml", extensionless: false, active: true });
    expect(existsSync(path.join(configDir, "attiva"))).toBe(false);
    expect(readFileSync(path.join(configDir, "attiva.yml"), "utf8")).toBe(CONFIG);
    const state = parse(readFileSync(statefile, "utf8"));
    expect(state).toEqual({ config_path: path.join(configDir, "attiva.yml"), mute: [true, false], volume: [-20, 0] });
  });

  it("Rinomina in .yml: non tocca lo statefile se la config non è attiva, rifiuta i doppioni", () => {
    writeFileSync(path.join(configDir, "altra"), CONFIG);
    writeFileSync(statefile, "config_path: /altrove/x.yml\n");
    const files = service();
    expect(files.renameToYml("altra").statefile_updated).toBe(false);
    expect(readFileSync(statefile, "utf8")).toBe("config_path: /altrove/x.yml\n");
    writeFileSync(path.join(configDir, "doppia"), CONFIG);
    writeFileSync(path.join(configDir, "doppia.yml"), CONFIG);
    expect(() => files.renameToYml("doppia")).toThrow(/esiste già/);
    expect(() => files.renameToYml("doppia.yml")).toThrow(FileError);
  });
});

describe("ConfigFiles.updateDevices", () => {
  it("cambia solo il nome del dispositivo, conserva il resto (commenti compresi) e salva un backup", () => {
    writeFileSync(path.join(configDir, "a.yml"), CONFIG);
    const files = service();
    const saved = files.updateDevices("a.yml", { playback: { type: "Asio", device: "Other ASIO" } });
    expect(saved.backup).toMatch(/^a\.yml\.\d{8}-\d{6}-\d{3}\.yml$/);
    expect(readFileSync(path.join(root, "data", "backups", saved.backup!), "utf8")).toBe(CONFIG);
    const text = readFileSync(path.join(configDir, "a.yml"), "utf8");
    expect(text).toContain("# commento da conservare");
    expect(text).toContain("# config di prova");
    const config = parse(text);
    expect(config.devices.playback).toEqual({ type: "Asio", channels: 2, device: "Other ASIO" });
    expect(config.devices.capture.device).toBe("Line In (Example)");
    expect(config.filters).toEqual({ gain: { type: "Gain", parameters: { gain: -3 } } });
  });

  it("cambiando tipo tiene channels/format e toglie le opzioni del tipo vecchio; null = predefinito", () => {
    writeFileSync(path.join(configDir, "a.yml"), CONFIG);
    service().updateDevices("a.yml", { capture: { type: "Asio", device: null } });
    const config = parse(readFileSync(path.join(configDir, "a.yml"), "utf8"));
    expect(config.devices.capture).toEqual({ type: "Asio", channels: 2, format: "F32" });
  });

  it("rifiuta tipi e nomi non validi senza toccare il file", () => {
    writeFileSync(path.join(configDir, "a.yml"), CONFIG);
    const files = service();
    expect(() => files.updateDevices("a.yml", { capture: { type: "File", device: "x" } })).toThrow(FileError);
    expect(() => files.updateDevices("a.yml", { capture: { type: "Wasapi", device: "a\nb" } })).toThrow(FileError);
    expect(() => files.updateDevices("a.yml", {})).toThrow(FileError);
    expect(readFileSync(path.join(configDir, "a.yml"), "utf8")).toBe(CONFIG);
  });
});

describe("API dei dispositivi a CamillaDSP spento", () => {
  let app: FastifyInstance | null = null;
  const host = { host: "127.0.0.1:5010" };

  async function start(settings: Partial<StudioSettings>, initialState?: object) {
    if (initialState) {
      mkdirSync(path.join(root, "data"), { recursive: true });
      writeFileSync(path.join(root, "data", "state.json"), JSON.stringify(initialState));
    }
    app = await buildApp({
      loaded: {
        settings: {
          ...DEFAULT_SETTINGS,
          config_dir: configDir,
          coeff_dir: path.join(root, "coeffs"),
          statefile_path: statefile,
          ...settings,
        },
        source: "defaults",
        file: null,
      },
      rootDir: root,
      logger: false,
      hostPort: () => (app?.server.address() as AddressInfo | null)?.port ?? 5010,
    });
    await app.ready();
    return app;
  }
  afterEach(async () => {
    await app?.close();
    app = null;
  });

  it("legge la config attiva, salva i dispositivi (con backup) e rispetta il blocco modifiche", async () => {
    const port = await freePort(); // nessun CamillaDSP in ascolto
    writeFileSync(path.join(configDir, "attiva"), CONFIG);
    writeFileSync(statefile, `config_path: ${path.join(configDir, "attiva")}\n`);
    const a = await start({ camilla_port: port });
    const info = (await a.inject({ url: "/api/system/camilladsp/devices", headers: host })).json();
    expect(info).toMatchObject({
      manage: false,
      connected: false,
      reason: null,
      config: { name: "attiva", extensionless: true },
      playback: { type: "Asio", device: "Example USB ASIO" },
    });

    const foreign = await a.inject({
      method: "POST",
      url: "/api/system/camilladsp/devices",
      headers: { ...host, origin: "http://evil.example" },
      payload: { playback: { type: "Wasapi", device: "Speakers" } },
    });
    expect(foreign.statusCode).toBe(403);

    const res = await a.inject({
      method: "POST",
      url: "/api/system/camilladsp/devices",
      headers: host,
      payload: { playback: { type: "Wasapi", device: "Speakers (Example)" } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ restarted: false, playback: { type: "Wasapi", device: "Speakers (Example)" } });
    expect(readdirSync(path.join(root, "data", "backups"))).toHaveLength(1);
    expect(parse(readFileSync(path.join(configDir, "attiva"), "utf8")).filters.gain.type).toBe("Gain");

    // lucchetto chiuso: 423, file invariato
    await a.inject({ method: "POST", url: "/api/system/edit-lock", headers: host, payload: { locked: true } });
    const before = readFileSync(path.join(configDir, "attiva"), "utf8");
    const locked = await a.inject({
      method: "POST",
      url: "/api/system/camilladsp/devices",
      headers: host,
      payload: { playback: { type: "Asio", device: "X" } },
    });
    expect(locked.statusCode).toBe(423);
    expect(readFileSync(path.join(configDir, "attiva"), "utf8")).toBe(before);
  });

  it("rifiuta se CamillaDSP risponde, e senza config attiva", async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((r) => server.once("listening", r));
    server.on("connection", (s) => s.on("message", (d) => {
      const m = JSON.parse(d.toString());
      const c = typeof m === "string" ? m : Object.keys(m)[0];
      s.send(JSON.stringify({ [c]: { result: "Ok", value: "4.1.3" } }));
    }));
    try {
      writeFileSync(path.join(configDir, "a.yml"), CONFIG);
      writeFileSync(statefile, `config_path: ${path.join(configDir, "a.yml")}\n`);
      const a = await start({ camilla_port: (server.address() as AddressInfo).port });
      const busy = await a.inject({
        method: "POST",
        url: "/api/system/camilladsp/devices",
        headers: host,
        payload: { playback: { type: "Asio", device: "X" } },
      });
      expect(busy.statusCode).toBe(409);
    } finally {
      for (const c of server.clients) c.terminate();
      await new Promise((r) => server.close(r));
    }
    rmSync(statefile);
    await app?.close();
    const a = await start({ camilla_port: await freePort() });
    const none = await a.inject({
      method: "POST",
      url: "/api/system/camilladsp/devices",
      headers: host,
      payload: { playback: { type: "Asio", device: "X" } },
    });
    expect(none.statusCode).toBe(409);
    expect((await a.inject({ url: "/api/system/camilladsp/devices", headers: host })).json().reason).toBe("no_config");
  });

  it("con manage: true salva e riavvia il CamillaDSP gestito", async () => {
    const port = await freePort();
    writeFileSync(path.join(configDir, "a.yml"), CONFIG);
    writeFileSync(statefile, `config_path: ${path.join(configDir, "a.yml")}\n`);
    const a = await start({
      camilla_port: port,
      camilladsp: { manage: true, exe: process.execPath, args: [DUMMY, String(port), "--fail-with", "ERROR ASIO playback open error: Failed to load ASIO driver 'Example USB ASIO'", "-s", statefile] },
    });
    await waitFor(async () => {
      const s = (await a.inject({ url: "/api/system", headers: host })).json();
      return s.camilladsp.startup_error?.kind === "device";
    }, 8000);
    const res = await a.inject({
      method: "POST",
      url: "/api/system/camilladsp/devices",
      headers: host,
      payload: { playback: { type: "Asio", device: "Other ASIO" } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().restarted).toBe(true);
    expect(parse(readFileSync(path.join(configDir, "a.yml"), "utf8")).devices.playback.device).toBe("Other ASIO");
  });

  it("cache dei dispositivi: salvata e restituita", async () => {
    const a = await start({ camilla_port: await freePort() });
    const bad = await a.inject({ method: "POST", url: "/api/system/device-cache", headers: host, payload: { side: "x" } });
    expect(bad.statusCode).toBe(400);
    const ok = await a.inject({
      method: "POST",
      url: "/api/system/device-cache",
      headers: host,
      payload: { side: "playback", type: "Wasapi", devices: [{ value: "Speakers", label: "Speakers" }, { nope: 1 }] },
    });
    expect(ok.statusCode).toBe(200);
    const info = (await a.inject({ url: "/api/system/camilladsp/devices", headers: host })).json();
    expect(info.cache.playback.Wasapi.devices).toEqual([{ value: "Speakers", label: "Speakers" }]);
  });

  it("Rinomina in .yml via API: aggiorna statefile e, se CamillaDSP usa quel file, SetConfigFilePath", async () => {
    const received: unknown[] = [];
    const old = path.join(configDir, "gui");
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((r) => server.once("listening", r));
    server.on("connection", (s) => s.on("message", (d) => {
      const m = JSON.parse(d.toString());
      received.push(m);
      const c = typeof m === "string" ? m : Object.keys(m)[0];
      s.send(JSON.stringify({ [c]: { result: "Ok", value: c === "GetConfigFilePath" ? old : "4.1.3" } }));
    }));
    try {
      writeFileSync(old, CONFIG);
      writeFileSync(statefile, `config_path: ${old}\n`);
      const a = await start({ camilla_port: (server.address() as AddressInfo).port });
      const res = await a.inject({ method: "POST", url: "/api/configs/gui/rename-yml", headers: host, payload: {} });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ statefile_updated: true, camilla_updated: true, config: { name: "gui.yml" } });
      expect(received).toContainEqual({ SetConfigFilePath: `${old}.yml` });
      expect(parse(readFileSync(statefile, "utf8")).config_path).toBe(`${old}.yml`);
    } finally {
      for (const c of server.clients) c.terminate();
      await new Promise((r) => server.close(r));
    }
  });
});
