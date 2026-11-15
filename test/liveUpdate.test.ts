import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CamillaError, CamillaWriteBlockedError, CamillaWs } from "../src/api/camillaWs.ts";
import type { WebSocketLike } from "../src/api/camillaWs.ts";
import {
  Coalescer,
  LiveUpdater,
  filterParametersPointer,
  isRateLimitError,
  needsFullConfigFallback,
} from "../src/api/liveUpdate.ts";
import { addStudioNode } from "../src/eq/edit.ts";
import { ALLOWED_WRITE_COMMANDS } from "../src/flags.ts";
import { sampleConfig } from "./eq/sampleConfig.ts";

/** Finto CamillaDSP: registra i comandi e risponde quando glielo dice il test. */
class FakeWs {
  sent: Array<Record<string, unknown>> = [];
  private waiting: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];

  request<T>(command: string | Record<string, unknown>): Promise<T> {
    this.sent.push(typeof command === "string" ? { [command]: null } : command);
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({ resolve: resolve as (v: unknown) => void, reject });
    });
  }
  get inFlight() {
    return this.waiting.length;
  }
  async ok() {
    this.waiting.shift()!.resolve(null);
    await flush();
  }
  async fail(error: unknown) {
    this.waiting.shift()!.reject(error);
    await flush();
  }
  names() {
    return this.sent.map((c) => Object.keys(c)[0]);
  }
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const rateLimit = () => new CamillaError("SetConfigValue", "RateLimitExceededError");
const pointerOf = (command: Record<string, unknown>) => (command.SetConfigValue as [string, unknown])[0];
const valueOf = (command: Record<string, unknown>) => (command.SetConfigValue as [string, unknown])[1];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("filterParametersPointer", () => {
  it("costruisce il puntatore JSON con gli escape di RFC 6901", () => {
    expect(filterParametersPointer("low_Boost")).toBe("/filters/low_Boost/parameters");
    expect(filterParametersPointer("a/b~c")).toBe("/filters/a~1b~0c/parameters");
  });
});

describe("Coalescer", () => {
  it("una richiesta in volo alla volta, vince l'ultimo valore", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    live.setParameters("low_Boost", { freq: 91 });
    live.setParameters("low_Boost", { freq: 92 });
    live.setParameters("low_Boost", { freq: 93 });
    expect(ws.sent).toHaveLength(1);
    expect(valueOf(ws.sent[0])).toEqual({ freq: 91 });
    expect(pointerOf(ws.sent[0])).toBe("/filters/low_Boost/parameters");

    await ws.ok();
    await vi.advanceTimersByTimeAsync(40);
    expect(ws.sent).toHaveLength(2);
    expect(valueOf(ws.sent[1])).toEqual({ freq: 93 }); // il 92 è stato scavalcato
    await ws.ok();
    await vi.advanceTimersByTimeAsync(100);
    expect(ws.sent).toHaveLength(2);
    expect(live.busy).toBe(false);
  });

  it("non parte la seconda finché la prima non ha risposto", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    live.setParameters("a", { freq: 1 });
    live.setParameters("a", { freq: 2 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(ws.sent).toHaveLength(1);
    expect(live.busy).toBe(true);
  });

  it("al massimo 30 invii al secondo anche con risposte immediate", async () => {
    let sent = 0;
    const queue = new Coalescer<number>(async () => {
      sent++;
    });
    for (let ms = 0; ms < 1000; ms += 5) {
      queue.push("k", ms);
      await vi.advanceTimersByTimeAsync(5);
    }
    expect(sent).toBeLessThanOrEqual(31);
    expect(sent).toBeGreaterThanOrEqual(25);
  });

  it("filtri diversi non si sovrascrivono", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    live.setParameters("a", { freq: 1 });
    live.setParameters("b", { freq: 2 });
    live.setParameters("a", { freq: 3 });
    await ws.ok();
    await vi.advanceTimersByTimeAsync(40);
    await ws.ok();
    await vi.advanceTimersByTimeAsync(40);
    await ws.ok();
    expect(ws.sent.map(pointerOf)).toEqual([
      "/filters/a/parameters",
      "/filters/b/parameters",
      "/filters/a/parameters",
    ]);
    expect(valueOf(ws.sent[2])).toEqual({ freq: 3 });
  });

  it("riprova su RateLimitExceededError, con il valore più recente", async () => {
    const ws = new FakeWs();
    const errors: unknown[] = [];
    const live = new LiveUpdater(ws, { getConfig: () => null, onError: (e) => errors.push(e) });
    live.setParameters("a", { freq: 1 });
    await ws.fail(rateLimit());
    expect(ws.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(70);
    expect(ws.sent).toHaveLength(2);
    expect(valueOf(ws.sent[1])).toEqual({ freq: 1 });

    live.setParameters("a", { freq: 5 });
    await ws.fail(rateLimit());
    await vi.advanceTimersByTimeAsync(70);
    expect(valueOf(ws.sent[2])).toEqual({ freq: 5 });
    await ws.ok();
    expect(errors).toEqual([]);
    expect(live.busy).toBe(false);
  });

  it("un errore di validazione viene segnalato e la coda prosegue", async () => {
    const ws = new FakeWs();
    const errors: Array<[unknown, string]> = [];
    const live = new LiveUpdater(ws, { getConfig: () => null, onError: (e, key) => errors.push([e, key]) });
    live.setParameters("a", { freq: -1 });
    live.setParameters("b", { freq: 2 });
    await ws.fail(new CamillaError("SetConfigValue", { ConfigValidationError: "freq must be > 0" }));
    expect(errors).toHaveLength(1);
    expect(errors[0][1]).toBe("a");
    await vi.advanceTimersByTimeAsync(40);
    expect(ws.sent.map(pointerOf)).toEqual(["/filters/a/parameters", "/filters/b/parameters"]);
  });

  it("idle() e onIdle scattano quando non resta nulla", async () => {
    const ws = new FakeWs();
    const onIdle = vi.fn();
    const live = new LiveUpdater(ws, { getConfig: () => null, onIdle });
    live.setParameters("a", { freq: 1 });
    let done = false;
    void live.idle().then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    await ws.ok();
    expect(done).toBe(true);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});

describe("ripiego su SetConfigJson", () => {
  it("riconosce gli errori che richiedono il ripiego", () => {
    expect(isRateLimitError(rateLimit())).toBe(true);
    expect(needsFullConfigFallback(rateLimit())).toBe(false);
    expect(
      needsFullConfigFallback(new CamillaError("SetConfigValue", "x", "SetConfigValue: comando non valido (x)")),
    ).toBe(true);
    expect(needsFullConfigFallback(new CamillaError("SetConfigValue", { InvalidRequestError: "no path" }))).toBe(true);
    expect(needsFullConfigFallback(new CamillaError("SetConfigValue", { ConfigValidationError: "x" }))).toBe(false);
  });

  it("se SetConfigValue non esiste manda la config intera con i nuovi parametri", async () => {
    const ws = new FakeWs();
    const config = sampleConfig();
    const live = new LiveUpdater(ws, { getConfig: () => config });
    const parameters = { type: "Lowshelf", freq: 95, slope: 8, gain: 9 };
    live.setParameters("low_Boost", parameters);
    await ws.fail(new CamillaError("SetConfigValue", "unknown variant", "SetConfigValue: comando non valido (unknown variant)"));
    expect(ws.names()).toEqual(["SetConfigValue", "SetConfigJson"]);
    const sent = JSON.parse(ws.sent[1].SetConfigJson as string);
    expect(sent.filters.low_Boost.parameters).toEqual(parameters);
    expect(sent.pipeline).toEqual(config.pipeline);
    await ws.ok();

    // da qui in poi direttamente SetConfigJson
    await vi.advanceTimersByTimeAsync(40);
    live.setParameters("low_Boost", { ...parameters, freq: 96 });
    expect(ws.names()).toEqual(["SetConfigValue", "SetConfigJson", "SetConfigJson"]);
  });
});

describe("cambi strutturali", () => {
  it("aggiunta di un nodo: un solo SetConfigJson con la config intera", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    const { config, name } = addStudioNode(sampleConfig(), [0], { type: "Peaking", freq: 1000, gain: 3, q: 1.41 });
    const done = live.applyConfig(config);
    await flush();
    expect(ws.names()).toEqual(["SetConfigJson"]);
    const sent = JSON.parse(ws.sent[0].SetConfigJson as string);
    expect(sent.filters[name].parameters.freq).toBe(1000);
    expect(sent.pipeline.at(-1).names).toEqual([name]);
    expect(live.busy).toBe(true);
    await ws.ok();
    await done;
    expect(live.busy).toBe(false);
    expect(ws.sent).toHaveLength(1);
  });

  it("aspetta l'aggiornamento in volo e scarta quelli in coda", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    live.setParameters("low_Boost", { freq: 91 });
    live.setParameters("low_Boost", { freq: 92 });
    const done = live.applyConfig(sampleConfig());
    await flush();
    expect(ws.names()).toEqual(["SetConfigValue"]); // non parte finché il primo non risponde
    await ws.ok();
    expect(ws.names()).toEqual(["SetConfigValue", "SetConfigJson"]); // il 92 non è mai partito
    await ws.ok();
    await done;
    await vi.advanceTimersByTimeAsync(200);
    expect(ws.sent).toHaveLength(2);
  });

  it("riprova su RateLimitExceededError e propaga gli altri errori", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    const done = live.applyConfig(sampleConfig());
    await flush();
    await ws.fail(new CamillaError("SetConfigJson", "RateLimitExceededError"));
    await vi.advanceTimersByTimeAsync(70);
    expect(ws.names()).toEqual(["SetConfigJson", "SetConfigJson"]);
    await ws.ok();
    await done;

    const failing = live.applyConfig(sampleConfig());
    const caught = failing.catch((e) => e);
    await flush();
    await ws.fail(new CamillaError("SetConfigJson", { ConfigValidationError: "bad" }));
    expect(await caught).toBeInstanceOf(CamillaError);
    expect(live.busy).toBe(false);
  });

  it("due cambi strutturali partono uno dopo l'altro", async () => {
    const ws = new FakeWs();
    const live = new LiveUpdater(ws, { getConfig: () => null });
    void live.applyConfig(sampleConfig());
    void live.applyConfig(sampleConfig());
    await flush();
    expect(ws.sent).toHaveLength(1);
    await ws.ok();
    expect(ws.sent).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Attraverso il vero client websocket: formato dei messaggi e comandi consentiti
// ---------------------------------------------------------------------------

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  reply(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

function openClient() {
  const socket = new FakeSocket();
  const client = new CamillaWs({
    url: "ws://test/ws",
    allowWrites: true,
    allowedWrites: ALLOWED_WRITE_COMMANDS,
    createSocket: () => socket,
  });
  client.connect();
  socket.accept();
  return { client, socket };
}

describe("con il client websocket vero", () => {
  it("SetConfigValue parte nel formato della v4.1.3", async () => {
    const { client, socket } = openClient();
    const live = new LiveUpdater(client, { getConfig: () => null });
    live.setParameters("low_Boost", { type: "Lowshelf", freq: 90.5, slope: 8, gain: 9 });
    expect(socket.sent).toEqual([
      '{"SetConfigValue":["/filters/low_Boost/parameters",{"type":"Lowshelf","freq":90.5,"slope":8,"gain":9}]}',
    ]);
    socket.reply({ SetConfigValue: { result: "Ok" } });
    await flush();
    expect(live.busy).toBe(false);
  });

  it("RateLimitExceededError dal server porta a un nuovo tentativo", async () => {
    const { client, socket } = openClient();
    const live = new LiveUpdater(client, { getConfig: () => null });
    live.setParameters("low_Boost", { freq: 91 });
    socket.reply({ SetConfigValue: { result: "RateLimitExceededError" } });
    await flush();
    await vi.advanceTimersByTimeAsync(70);
    expect(socket.sent).toHaveLength(2);
    expect(socket.sent[1]).toBe(socket.sent[0]);
  });

  it("un errore di validazione arriva a onError con il messaggio di CamillaDSP", async () => {
    const { client, socket } = openClient();
    const errors: unknown[] = [];
    const live = new LiveUpdater(client, { getConfig: () => null, onError: (e) => errors.push(e) });
    live.setParameters("low_Boost", { freq: -5 });
    socket.reply({ SetConfigValue: { result: { ConfigValidationError: "Invalid filter" } } });
    await flush();
    expect(errors).toHaveLength(1);
    expect((errors[0] as CamillaError).value).toEqual({ ConfigValidationError: "Invalid filter" });
  });

  it("fader: SetFaderVolume e SetFaderMute passano, nel formato giusto", async () => {
    const { client, socket } = openClient();
    void client.setFaderVolume(1, -12.5);
    void client.setFaderMute(0, true);
    expect(socket.sent).toEqual(['{"SetFaderVolume":[1,-12.5]}', '{"SetFaderMute":[0,true]}']);
  });

  it("i comandi fuori elenco restano bloccati", async () => {
    const { client, socket } = openClient();
    for (const command of ["Reload", "Stop", "Exit"]) {
      await expect(client.request(command)).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    }
    await expect(client.request({ SetConfigFilePath: "C:/x.yml" })).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    await expect(client.request({ SetConfig: "devices: {}" })).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    expect(socket.sent).toEqual([]);
  });
});
