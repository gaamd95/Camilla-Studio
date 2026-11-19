// Finto CamillaDSP della demo (scripts/demo-camilla.mjs): deve applicare le modifiche come quello vero,
// altrimenti in demo Studio vede tornare indietro i valori dopo la verifica.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { freePort, waitFor } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts", "demo-camilla.mjs");
const DEMO = path.join(ROOT, "scripts", "demo", "demo.yml");

let dir: string;
let child: ChildProcess;
let ws: WebSocket;

function send(command: unknown): Promise<{ result: unknown; value?: unknown }> {
  return new Promise((resolve) => {
    ws.once("message", (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, { result: unknown; value?: unknown }>;
      resolve(Object.values(msg)[0]);
    });
    ws.send(JSON.stringify(command));
  });
}
const config = async () => JSON.parse((await send("GetConfigJson")).value as string);

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-demo-"));
  const cfg = path.join(dir, "demo.yml");
  copyFileSync(DEMO, cfg);
  const state = path.join(dir, "statefile.yml");
  writeFileSync(state, `config_path: '${cfg}'\nmute: [true, false, false, false, false]\nvolume: [-30.0, 0, 0, 0, 0]\n`);
  const port = await freePort();
  child = spawn(process.execPath, [SCRIPT, "-p", String(port), "-s", state], { stdio: "ignore" });
  await waitFor(
    () =>
      new Promise<boolean>((resolve) => {
        const probe = new WebSocket(`ws://127.0.0.1:${port}`);
        probe.once("open", () => {
          ws = probe;
          resolve(true);
        });
        probe.once("error", () => resolve(false));
      }),
    10_000,
  );
});

afterAll(() => {
  ws?.close();
  child?.kill();
  rmSync(dir, { recursive: true, force: true });
});

describe("demo-camilla", () => {
  it("parte con la config dello statefile e il volume salvato", async () => {
    expect((await send("GetVersion")).value).toBe("4.1.3");
    const cfg = await config();
    expect(cfg.title).toBe("Demo 2.1 + aux");
    expect((await send("GetVolume")).value).toBe(-30);
    expect((await send("GetMute")).value).toBe(true);
  });

  it("SetConfigValue cambia il valore indicato dal puntatore", async () => {
    const params = { type: "Peaking", freq: 120, q: 1.4, gain: 2.5 };
    const res = await send({ SetConfigValue: ["/filters/L_PEQ_1/parameters", params] });
    expect(res.result).toBe("Ok");
    expect((await config()).filters.L_PEQ_1.parameters).toEqual(params);
  });

  it("SetConfigValue su un percorso che non esiste: InvalidRequestError, config invariata", async () => {
    const before = await config();
    const res = await send({ SetConfigValue: ["/filters/Nope/parameters", {}] });
    expect(res.result).toEqual({ InvalidRequestError: expect.any(String) });
    expect(await config()).toEqual(before);
  });

  it("SetConfigJson sostituisce la config, Reload rilegge il file", async () => {
    const cfg = await config();
    cfg.title = "Changed";
    expect((await send({ SetConfigJson: JSON.stringify(cfg) })).result).toBe("Ok");
    expect((await config()).title).toBe("Changed");
    expect((await send("Reload")).result).toBe("Ok");
    expect((await config()).title).toBe("Demo 2.1 + aux");
  });

  it("fader: volume e mute per indice", async () => {
    expect((await send({ SetFaderVolume: [2, -12] })).result).toBe("Ok");
    expect((await send({ SetFaderMute: [2, true] })).result).toBe("Ok");
    const faders = (await send("GetFaders")).value as Array<{ volume: number; mute: boolean }>;
    expect(faders[2]).toEqual({ volume: -12, mute: true });
  });
});
