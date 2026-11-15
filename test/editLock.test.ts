import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../server/app.ts";
import { commandOfMessage, isCommandAllowedWhenLocked, isLockedRoute, lockedReply } from "../server/services/editLock.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import { startFakeCamilla } from "./system/helpers.ts";
import type { FakeCamilla } from "./system/helpers.ts";

let root: string;
let fake: FakeCamilla;
let app: FastifyInstance;
const host = { host: "127.0.0.1:5010" };

async function start(initialState?: object) {
  if (initialState) {
    mkdirSync(path.join(root, "data"), { recursive: true });
    writeFileSync(path.join(root, "data", "state.json"), JSON.stringify(initialState));
  }
  app = await buildApp({
    loaded: {
      settings: {
        ...DEFAULT_SETTINGS,
        camilla_port: fake.port,
        config_dir: path.join(root, "configs"),
        coeff_dir: path.join(root, "coeffs"),
        statefile_path: path.join(root, "statefile.yml"),
      },
      source: "defaults",
      file: null,
    },
    rootDir: root,
    logger: false,
    hostPort: () => (app?.server.address() as AddressInfo | null)?.port ?? 5010,
  });
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "camilla-lock-"));
  mkdirSync(path.join(root, "configs"));
  fake = await startFakeCamilla();
});
afterEach(async () => {
  await app?.close();
  await fake.close();
  rmSync(root, { recursive: true, force: true });
});

describe("regole del blocco", () => {
  it("lascia passare letture e volume/mute, rifiuta il resto", () => {
    for (const ok of ["GetVersion", "GetConfigJson", "ReadConfig", "ValidateConfig", "SetFaderVolume", "SetVolume", "ToggleMute", "AdjustFaderVolume", "SetFaderExternalVolume", "ToggleFaderMute"]) {
      expect(isCommandAllowedWhenLocked(ok), ok).toBe(true);
    }
    for (const no of ["SetConfigJson", "SetConfigValue", "Reload", "SetConfigFilePath", "Exit", "Stop", "SetUpdateInterval"]) {
      expect(isCommandAllowedWhenLocked(no), no).toBe(false);
    }
  });

  it("riconosce il comando e risponde nel formato di CamillaDSP", () => {
    expect(commandOfMessage('"Reload"')).toBe("Reload");
    expect(commandOfMessage('{"SetConfigJson":"{}"}')).toBe("SetConfigJson");
    expect(commandOfMessage("non json")).toBeNull();
    expect(JSON.parse(lockedReply("Reload"))).toEqual({ Reload: { result: "EditLocked" } });
  });

  it("isLockedRoute: scritture di config/file/processo sì, layout e volume sync no", () => {
    expect(isLockedRoute("PUT", "/api/configs/a.yml")).toBe(true);
    expect(isLockedRoute("POST", "/api/coeffs?name=x")).toBe(true);
    expect(isLockedRoute("POST", "/api/backups/x/restore")).toBe(true);
    expect(isLockedRoute("POST", "/api/system/camilladsp/stop")).toBe(true);
    expect(isLockedRoute("GET", "/api/configs")).toBe(false);
    expect(isLockedRoute("PUT", "/api/layout/a.yml")).toBe(false);
    expect(isLockedRoute("POST", "/api/system/volume-sync")).toBe(false);
    expect(isLockedRoute("POST", "/api/system/shutdown")).toBe(false);
  });
});

describe("blocco modifiche: stato e REST", () => {
  it("parte sbloccato, si cambia e resta salvato in state.json dopo il riavvio", async () => {
    await start();
    let res = await app.inject({ url: "/api/system/edit-lock", headers: host });
    expect(res.json()).toEqual({ locked: false });
    res = await app.inject({ method: "POST", url: "/api/system/edit-lock", headers: host, payload: { locked: true } });
    expect(res.json()).toEqual({ locked: true });
    expect(JSON.parse(readFileSync(path.join(root, "data", "state.json"), "utf8")).edit_lock).toBe(true);
    await app.close();

    await start();
    res = await app.inject({ url: "/api/system/edit-lock", headers: host });
    expect(res.json()).toEqual({ locked: true });
  });

  it("rifiuta un corpo non valido e un'origine estranea", async () => {
    await start();
    let res = await app.inject({ method: "POST", url: "/api/system/edit-lock", headers: host, payload: { locked: "si" } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({
      method: "POST",
      url: "/api/system/edit-lock",
      headers: { ...host, origin: "http://evil.example" },
      payload: { locked: true },
    });
    expect(res.statusCode).toBe(403);
  });

  it("con il lucchetto chiuso le route che scrivono rispondono 423, la lettura 200", async () => {
    await start({ edit_lock: true });
    const put = await app.inject({ method: "PUT", url: "/api/configs/a.yml", headers: host, payload: { config: {} } });
    expect(put.statusCode).toBe(423);
    expect(put.json()).toEqual({ error: "Modifiche bloccate" });
    for (const [method, url] of [
      ["POST", "/api/configs/a.yml/duplicate"],
      ["POST", "/api/configs/a.yml/rename"],
      ["DELETE", "/api/configs/a.yml"],
      ["POST", "/api/backups/x.yml/restore"],
      ["POST", "/api/coeffs?name=x.wav"],
      ["DELETE", "/api/coeffs/x.wav"],
      ["POST", "/api/system/camilladsp/stop"],
      ["POST", "/api/system/camilladsp/restart"],
    ] as const) {
      const res = await app.inject({ method, url, headers: host, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(423);
    }
    expect((await app.inject({ url: "/api/configs", headers: host })).statusCode).toBe(200);
    // posizioni dei nodi, volume sync e sblocco restano possibili
    const layout = await app.inject({
      method: "PUT",
      url: "/api/layout/a.yml",
      headers: host,
      payload: { nodes: { a: { x: 1, y: 2 } } },
    });
    expect(layout.statusCode).toBe(200);
    const sync = await app.inject({ method: "POST", url: "/api/system/volume-sync", headers: host, payload: {} });
    expect(sync.statusCode).not.toBe(423);
    const unlock = await app.inject({ method: "POST", url: "/api/system/edit-lock", headers: host, payload: { locked: false } });
    expect(unlock.json()).toEqual({ locked: false });
    expect((await app.inject({ method: "DELETE", url: "/api/configs/a.yml", headers: host })).statusCode).not.toBe(423);
    expect(existsSync(path.join(root, "configs"))).toBe(true);
  });
});

describe("blocco modifiche: proxy /ws", () => {
  const exchange = (url: string, messages: string[]) =>
    new Promise<string[]>((resolve, reject) => {
      const socket = new WebSocket(url);
      const got: string[] = [];
      socket.on("error", reject);
      socket.on("open", () => {
        for (const m of messages) socket.send(m);
      });
      socket.on("message", (data) => {
        got.push(data.toString());
        if (got.length === messages.length) {
          socket.close();
          resolve(got);
        }
      });
    });

  it("a lucchetto chiuso solo letture e volume/mute arrivano a CamillaDSP, le risposte restano in ordine", async () => {
    await start({ edit_lock: true });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`;
    const replies = await exchange(url, [
      '"GetState"',
      '{"SetConfigJson":"{}"}',
      '{"SetFaderVolume":[0,-20]}',
      '"Reload"',
      '"Exit"',
      '{"SetConfigFilePath":"x.yml"}',
      "non json",
      '"GetVersion"',
    ]);
    expect(replies.map((r) => JSON.parse(r))).toEqual([
      { GetState: { result: "Ok" } },
      { SetConfigJson: { result: "EditLocked" } },
      { SetFaderVolume: { result: "Ok" } },
      { Reload: { result: "EditLocked" } },
      { Exit: { result: "EditLocked" } },
      { SetConfigFilePath: { result: "EditLocked" } },
      { Invalid: { error: "EditLocked" } },
      { GetVersion: { result: "Ok" } },
    ]);
    expect(fake.received).toEqual(["GetState", { SetFaderVolume: [0, -20] }]);
  });

  it("sbloccato inoltra tutto", async () => {
    await start();
    await app.listen({ host: "127.0.0.1", port: 0 });
    const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`;
    const replies = await exchange(url, ['{"SetConfigJson":"{}"}', '"Reload"']);
    expect(replies.map((r) => JSON.parse(r))).toEqual([{ SetConfigJson: { result: "Ok" } }, { Reload: { result: "Ok" } }]);
    expect(fake.received).toEqual([{ SetConfigJson: "{}" }, "Reload"]);
  });
});
