import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CamillaDisconnectedError,
  CamillaError,
  CamillaWriteBlockedError,
  CamillaWs,
  commandName,
  isReadOnlyCommand,
} from "../src/api/camillaWs.ts";
import type { WebSocketLike } from "../src/api/camillaWs.ts";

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
  // --- comandi del test ---
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  reply(name: string, value: unknown, result = "Ok") {
    this.onmessage?.({ data: JSON.stringify({ [name]: { result, value } }) });
  }
  raw(data: string) {
    this.onmessage?.({ data });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

function setup(options: { allowWrites?: boolean; isLocked?: () => boolean } = {}) {
  const sockets: FakeSocket[] = [];
  const client = new CamillaWs({
    url: "ws://test/ws",
    requestTimeoutMs: 1000,
    reconnectMinMs: 100,
    reconnectMaxMs: 400,
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    ...options,
  });
  client.connect();
  sockets[0].accept();
  return { client, sockets, socket: sockets[0] };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("abbinamento FIFO delle risposte", () => {
  it("invia i comandi senza argomenti come stringa JSON", async () => {
    const { client, socket } = setup();
    const version = client.getVersion();
    expect(socket.sent).toEqual(['"GetVersion"']);
    socket.reply("GetVersion", "4.1.3");
    await expect(version).resolves.toBe("4.1.3");
  });

  it("abbina le risposte alle richieste in ordine di invio", async () => {
    const { client, socket } = setup();
    const state = client.getState();
    const rate = client.getCaptureRate();
    const load = client.getProcessingLoad();
    expect(client.pendingCount).toBe(3);

    socket.reply("GetState", "Running");
    socket.reply("GetCaptureRate", 191998);
    socket.reply("GetProcessingLoad", 8.5);

    await expect(state).resolves.toBe("Running");
    await expect(rate).resolves.toBe(191998);
    await expect(load).resolves.toBe(8.5);
    expect(client.pendingCount).toBe(0);
  });

  it("distingue due richieste uguali grazie all'ordine", async () => {
    const { client, socket } = setup();
    const first = client.getClippedSamples();
    const second = client.getClippedSamples();
    socket.reply("GetClippedSamples", 1);
    socket.reply("GetClippedSamples", 2);
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
  });

  it("rifiuta con CamillaError quando result è Error, senza perdere la sincronia", async () => {
    const { client, socket } = setup();
    const bad = client.request("GetConfigJson");
    const good = client.getVersion();
    socket.reply("GetConfigJson", "nessuna config", "Error");
    socket.reply("GetVersion", "4.1.3");
    await expect(bad).rejects.toBeInstanceOf(CamillaError);
    await expect(good).resolves.toBe("4.1.3");
  });

  it("attribuisce la risposta Invalid alla richiesta in testa alla coda", async () => {
    const { client, socket } = setup();
    const bad = client.request("GetQualcosaCheNonEsiste");
    const good = client.getVersion();
    socket.raw(JSON.stringify({ Invalid: { error: "unknown variant" } }));
    socket.reply("GetVersion", "4.1.3");
    await expect(bad).rejects.toThrow(/comando non valido/);
    await expect(good).resolves.toBe("4.1.3");
  });

  it("decodifica la config restituita come stringa JSON", async () => {
    const { client, socket } = setup();
    const config = client.getConfig();
    socket.reply("GetConfigJson", JSON.stringify({ devices: { samplerate: 192000 } }));
    await expect(config).resolves.toEqual({ devices: { samplerate: 192000 } });
  });

  it("se arriva la risposta di un altro comando rifiuta tutto e si riconnette", async () => {
    const { client, sockets, socket } = setup();
    const state = client.getState();
    const rate = client.getCaptureRate();
    socket.reply("GetVersion", "4.1.3");
    await expect(state).rejects.toBeInstanceOf(CamillaError);
    await expect(rate).rejects.toBeInstanceOf(CamillaDisconnectedError);
    expect(client.connectionStatus).toBe("closed");
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);
  });
});

describe("connessione", () => {
  it("rifiuta subito le richieste se non è connesso", async () => {
    const { client, socket } = setup();
    socket.drop();
    await expect(client.getVersion()).rejects.toBeInstanceOf(CamillaDisconnectedError);
  });

  it("alla caduta rifiuta le richieste in attesa e si riconnette con attese crescenti", async () => {
    const { client, sockets, socket } = setup();
    const statuses: string[] = [];
    client.onStatus((status) => statuses.push(status));

    const pending = client.getVersion();
    socket.drop();
    await expect(pending).rejects.toBeInstanceOf(CamillaDisconnectedError);
    expect(statuses).toEqual(["closed"]);

    vi.advanceTimersByTime(99);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    // secondo tentativo fallito: l'attesa raddoppia
    sockets[1].drop();
    vi.advanceTimersByTime(199);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    sockets[2].accept();
    expect(client.connectionStatus).toBe("open");
    const version = client.getVersion();
    sockets[2].reply("GetVersion", "4.1.3");
    await expect(version).resolves.toBe("4.1.3");
  });

  it("una richiesta senza risposta fa ripartire la connessione", async () => {
    const { client, sockets } = setup();
    const lost = client.getVersion();
    vi.advanceTimersByTime(1000);
    await expect(lost).rejects.toBeInstanceOf(CamillaDisconnectedError);
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);
  });

  it("dopo close() non si riconnette più", () => {
    const { client, sockets } = setup();
    client.close();
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(1);
    expect(client.connectionStatus).toBe("closed");
  });
});

describe("blocco delle scritture", () => {
  it("riconosce i comandi di sola lettura", () => {
    expect(isReadOnlyCommand("GetSignalLevelsSinceLast")).toBe(true);
    expect(isReadOnlyCommand("ReadConfigFile")).toBe(true);
    expect(isReadOnlyCommand("ValidateConfigJson")).toBe(true);
    for (const name of [
      "SetFaderVolume",
      "SetConfigJson",
      "PatchConfig",
      "Reload",
      "Stop",
      "Exit",
      "ResetClippedSamples",
      "ToggleMute",
      "AdjustVolume",
    ]) {
      expect(isReadOnlyCommand(name), name).toBe(false);
    }
  });

  it("ricava il nome del comando", () => {
    expect(commandName("GetVersion")).toBe("GetVersion");
    expect(commandName({ SetFaderVolume: [0, -20] })).toBe("SetFaderVolume");
  });

  it("per impostazione predefinita non invia nessun comando di scrittura", async () => {
    const { client, socket } = setup();
    await expect(client.setFaderVolume(0, -20)).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    await expect(client.request("Stop")).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    expect(socket.sent).toEqual([]);
  });

  it("con il lucchetto globale passano solo letture e volume/mute", async () => {
    const { client, socket } = setup({ allowWrites: true, isLocked: () => true });
    await expect(client.request({ SetConfigJson: "{}" })).rejects.toMatchObject({ locked: true, message: "Modifiche bloccate" });
    await expect(client.request("Reload")).rejects.toBeInstanceOf(CamillaWriteBlockedError);
    expect(socket.sent).toEqual([]);
    const done = client.setFaderVolume(0, -10);
    expect(socket.sent).toEqual(['{"SetFaderVolume":[0,-10]}']);
    socket.reply("SetFaderVolume", undefined);
    await expect(done).resolves.toBeNull();
    const read = client.getVersion();
    expect(socket.sent).toHaveLength(2);
    socket.reply("GetVersion", "4.1.3");
    await expect(read).resolves.toBe("4.1.3");
  });

  it("con allowWrites invia il comando con i suoi argomenti", async () => {
    const { client, socket } = setup({ allowWrites: true });
    const done = client.setFaderVolume(1, -12.5);
    expect(socket.sent).toEqual(['{"SetFaderVolume":[1,-12.5]}']);
    socket.reply("SetFaderVolume", undefined);
    await expect(done).resolves.toBeNull();
  });
});
