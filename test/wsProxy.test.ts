import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { buildApp } from "../server/app.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import { CLOSE_UPSTREAM_CLOSED, CLOSE_UPSTREAM_UNAVAILABLE, isSameOrigin } from "../server/wsProxy.ts";

/** Finto CamillaDSP: risponde a GetVersion e ripete tutto il resto. */
function startFakeCamilla(): Promise<WebSocketServer> {
  return new Promise((resolve) => {
    const server: WebSocketServer = new WebSocketServer({ host: "127.0.0.1", port: 0 }, () => resolve(server));
    server.on("connection", (socket) => {
      socket.on("message", (data, isBinary) => {
        const text = data.toString();
        if (text === '"GetVersion"') {
          socket.send(JSON.stringify({ GetVersion: { result: "Ok", value: "4.1.3" } }));
        } else {
          socket.send(data, { binary: isBinary });
        }
      });
    });
  });
}

const port = (server: { address(): AddressInfo | string | null }) =>
  (server.address() as AddressInfo).port;

function open(url: string, options?: WebSocket.ClientOptions): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

const nextMessage = (socket: WebSocket) =>
  new Promise<string>((resolve) => socket.once("message", (data) => resolve(data.toString())));
const closed = (socket: WebSocket) =>
  new Promise<number>((resolve) => socket.once("close", (code) => resolve(code)));

let rootDir: string;
let camilla: WebSocketServer;
let app: FastifyInstance;
let url: string;

async function startApp(camillaPort: number) {
  app = await buildApp({
    loaded: {
      settings: { ...DEFAULT_SETTINGS, camilla_port: camillaPort, port: 0 },
      source: "defaults",
      file: null,
    },
    rootDir,
    logger: false,
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  url = `ws://127.0.0.1:${port(app.server)}/ws`;
}

beforeEach(async () => {
  rootDir = mkdtempSync(path.join(tmpdir(), "camilla-studio-"));
  camilla = await startFakeCamilla();
  await startApp(port(camilla));
});
afterEach(async () => {
  await app.close();
  await new Promise((resolve) => camilla.close(resolve));
  rmSync(rootDir, { recursive: true, force: true });
});

describe("proxy /ws", () => {
  it("inoltra richiesta e risposta senza modificarle", async () => {
    const client = await open(url);
    // inviato subito, prima che la connessione a monte sia aperta: va in coda
    client.send('"GetVersion"');
    expect(await nextMessage(client)).toBe('{"GetVersion":{"result":"Ok","value":"4.1.3"}}');
    client.send('{"SetConfigValue":["/a/b",{"x":1.5}]}');
    expect(await nextMessage(client)).toBe('{"SetConfigValue":["/a/b",{"x":1.5}]}');
    client.close();
  });

  it("apre una connessione a monte distinta per ogni client", async () => {
    const a = await open(url);
    const b = await open(url);
    a.send('"GetVersion"');
    b.send('"GetVersion"');
    await Promise.all([nextMessage(a), nextMessage(b)]);
    expect(camilla.clients.size).toBe(2);

    a.close();
    await closed(a);
    await expect.poll(() => camilla.clients.size).toBe(1);
    b.close();
  });

  it("chiude il client quando CamillaDSP chiude la connessione", async () => {
    const client = await open(url);
    client.send('"GetVersion"');
    await nextMessage(client);
    for (const upstream of camilla.clients) upstream.close();
    expect(await closed(client)).toBe(CLOSE_UPSTREAM_CLOSED);
  });

  it("chiude il client con un codice dedicato se CamillaDSP non risponde", async () => {
    await app.close();
    const unused = await startFakeCamilla();
    const deadPort = port(unused);
    await new Promise((resolve) => unused.close(resolve));
    await startApp(deadPort);

    const client = await open(url);
    expect(await closed(client)).toBe(CLOSE_UPSTREAM_UNAVAILABLE);
  });

  it("rifiuta le connessioni che arrivano da un altro sito", async () => {
    await expect(open(url, { origin: "http://sito-estraneo.example" })).rejects.toThrow(/403/);
    const same = await open(url, { origin: `http://127.0.0.1:${port(app.server)}` });
    same.close();
  });
});

describe("isSameOrigin", () => {
  it("accetta l'assenza di Origin e l'Origin uguale all'host", () => {
    expect(isSameOrigin(undefined, "localhost:5010")).toBe(true);
    expect(isSameOrigin("http://localhost:5010", "localhost:5010")).toBe(true);
    expect(isSameOrigin("http://192.168.1.20:5010", "192.168.1.20:5010")).toBe(true);
  });

  it("rifiuta host o porta diversi e valori non validi", () => {
    expect(isSameOrigin("http://localhost:5173", "localhost:5010")).toBe(false);
    expect(isSameOrigin("https://evil.example", "localhost:5010")).toBe(false);
    expect(isSameOrigin("null", "localhost:5010")).toBe(false);
    expect(isSameOrigin("http://localhost:5010", undefined)).toBe(false);
  });
});

describe("API REST", () => {
  it("/api/health e /api/settings rispondono", async () => {
    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok", name: "camilla-studio" });

    const settings = await app.inject({ method: "GET", url: "/api/settings" });
    expect(settings.json()).toMatchObject({ camilla_host: "127.0.0.1", source: "defaults" });
    expect(settings.json()).not.toHaveProperty("config_dir");

    const missing = await app.inject({ method: "GET", url: "/api/nope" });
    expect(missing.statusCode).toBe(404);
  });
});
