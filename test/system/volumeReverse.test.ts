import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StateStore } from "../../server/services/stateStore.ts";
import { DEFAULT_VOLUME_SYNC } from "../../server/services/systemSettings.ts";
import { VolumeSync, dbToScalar } from "../../server/services/volumeSync.ts";
import { waitFor } from "./helpers.ts";

class FakeReader extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  commands: Record<string, unknown>[] = [];
  constructor() {
    super();
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) if (line.trim()) this.commands.push(JSON.parse(line));
    });
  }
  emitReading(scalar: number, muted = false) {
    this.stdout.write(`${JSON.stringify({ scalar, muted, device: "d" })}\n`);
  }
  kill() {
    setImmediate(() => this.emit("exit", null, "SIGTERM"));
    return true;
  }
}

/** Finto CamillaDSP con fader di stato: risponde ai Get* con i valori correnti. */
async function startState() {
  const faders = [
    { volume: 0, mute: false },
    { volume: 0, mute: false },
  ];
  const received: unknown[] = [];
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server.on("listening", () => resolve()));
  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString()) as string | Record<string, unknown>;
      received.push(message);
      const cmd = typeof message === "string" ? message : Object.keys(message)[0];
      const arg = typeof message === "string" ? null : message[cmd];
      let reply: Record<string, unknown> = { result: "Ok" };
      const idx = (n: unknown) => (n as number[])[0];
      if (cmd === "SetVolume") faders[0].volume = arg as number;
      else if (cmd === "SetMute") faders[0].mute = arg as boolean;
      else if (cmd === "SetFaderVolume") faders[idx(arg)].volume = (arg as number[])[1];
      else if (cmd === "SetFaderMute") faders[idx(arg)].mute = (arg as unknown as boolean[])[1];
      else if (cmd === "GetVolume") reply = { result: "Ok", value: faders[0].volume };
      else if (cmd === "GetMute") reply = { result: "Ok", value: faders[0].mute };
      else if (cmd === "GetFaders") reply = { result: "Ok", value: faders };
      socket.send(JSON.stringify({ [cmd]: reply }));
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `ws://127.0.0.1:${port}`,
    faders,
    received,
    close: () => new Promise<void>((done) => {
      for (const c of server.clients) c.terminate();
      server.close(() => done());
    }),
  };
}

const FAST = { restartMinMs: 20, restartMaxMs: 80, stableMs: 60_000, reconnectMinMs: 20, reconnectMaxMs: 80, silenceMs: 60_000, readingTimeoutMs: 400 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("dbToScalar", () => {
  it("mappa inversa lineare con clamp a 0,01…1", () => {
    expect(dbToScalar(-30, -60, 0)).toBe(0.5);
    expect(dbToScalar(0, -60, 0)).toBe(1);
    expect(dbToScalar(-80, -60, 0)).toBe(0.01);
    expect(dbToScalar(-100, -60, 0)).toBe(0.01);
    expect(dbToScalar(6, -60, 0)).toBe(1);
    expect(dbToScalar(-35, -50, -10)).toBe(0.375);
  });
});

describe("sincronizzazione bidirezionale", () => {
  let camilla: Awaited<ReturnType<typeof startState>>;
  let dir: string;
  let readers: FakeReader[];
  let sync: VolumeSync | null;

  const make = (target: "main" | "aux1" = "main", extra: Partial<ConstructorParameters<typeof VolumeSync>[0]["settings"]> = {}) => {
    sync = new VolumeSync({
      camillaUrl: camilla.url,
      settings: { ...DEFAULT_VOLUME_SYNC, enabled: true, mute_until_synced: false, target, ...extra },
      state: new StateStore(dir),
      platform: "win32",
      spawnReader: () => {
        const r = new FakeReader();
        readers.push(r);
        return r as unknown as ChildProcess;
      },
      timings: FAST,
    });
    return sync;
  };
  const ready = async (s: VolumeSync) => {
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.received.filter((m) => typeof m === "object").length >= 2);
  };

  beforeEach(async () => {
    camilla = await startState();
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-rev-"));
    readers = [];
    sync = null;
  });
  afterEach(async () => {
    sync?.stop();
    await camilla.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("muovere il fader Main imposta il volume di Windows, senza rimbalzo", async () => {
    const s = make();
    await ready(s);
    await sleep(500);
    expect(readers[0].commands).toEqual([]); // il nostro stesso invio non torna indietro

    camilla.faders[0].volume = -15; // l'utente muove Main in Studio
    await waitFor(() => readers[0].commands.length === 1);
    expect(readers[0].commands[0]).toEqual({ set: 0.75 });

    const before = camilla.received.filter((m) => typeof m === "object" && m !== null && "SetVolume" in m).length;
    readers[0].emitReading(0.75, false); // eco di Windows: non si rimanda al fader
    readers[0].emitReading(0.5, false); // lettura vecchia, ancora in volo
    await sleep(500);
    expect(camilla.received.filter((m) => typeof m === "object" && m !== null && "SetVolume" in m)).toHaveLength(before);
    expect(readers[0].commands).toHaveLength(1);
  });

  it("il mute del fader diventa mute di Windows", async () => {
    const s = make();
    await ready(s);
    camilla.faders[0].mute = true;
    await waitFor(() => readers[0].commands.length === 1);
    expect(readers[0].commands[0]).toEqual({ mute: true });
  });

  it("un trascinamento rapido manda al massimo ~10 comandi/s, vince l'ultimo", async () => {
    const s = make();
    await ready(s);
    for (const db of [-40, -35, -30, -25, -20]) camilla.faders[0].volume = db;
    await sleep(700);
    const sets = readers[0].commands.filter((c) => "set" in c);
    expect(sets.length).toBeLessThanOrEqual(3);
    expect(sets[sets.length - 1]).toEqual({ set: dbToScalar(-20, -60, 0) });
  });

  it("bidirezionale spento: nessun comando a Windows e nessun polling", async () => {
    const s = make("main", { bidirectional: false });
    await ready(s);
    camilla.faders[0].volume = -15;
    await sleep(600);
    expect(readers[0].commands).toEqual([]);
    expect(camilla.received).not.toContain("GetVolume");
    s.configure({ bidirectional: true });
    expect(s.status().bidirectional).toBe(true);
    expect(new StateStore(dir).get().volume_sync?.bidirectional).toBe(true);
    await waitFor(() => readers[0].commands.length === 1);
  });

  it("durante la sicurezza all'avvio (mute in attesa / timeout) non c'è sync inversa", async () => {
    const s = make("main", { mute_until_synced: true });
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    camilla.faders[0].volume = -15; // nessuna lettura di Windows: si resta in attesa
    await sleep(300);
    expect(s.status().safety).toBe("muted-waiting");
    await waitFor(() => s.status().safety === "timeout");
    await sleep(300);
    expect(camilla.received).not.toContain("GetVolume");
    expect(readers[0].commands).toEqual([]);
  });

  it("un fader Aux si legge con GetFaders", async () => {
    const s = make("aux1");
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.faders[1].volume === -30);
    camilla.faders[1].volume = -45;
    await waitFor(() => readers[0].commands.length === 1);
    expect(readers[0].commands[0]).toEqual({ set: 0.25 });
    expect(camilla.received).toContain("GetFaders");
    expect(camilla.received).not.toContain("GetVolume");
  });
});
