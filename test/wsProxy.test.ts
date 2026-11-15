import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { buildApp } from "../server/app.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import {
  CLOSE_UPSTREAM_CLOSED,
  CLOSE_UPSTREAM_UNAVAILABLE,
  allowedHosts,
  isAllowedHost,
  isLanExposed,
  isSameOrigin,
} from "../server/wsProxy.ts";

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
    hostPort: () => port(app.server),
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
    const headers = { host: `127.0.0.1:${port(app.server)}` };
    const health = await app.inject({ method: "GET", url: "/api/health", headers });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok", name: "camilla-studio" });

    const settings = await app.inject({ method: "GET", url: "/api/settings", headers });
    expect(settings.json()).toMatchObject({ camilla_host: "127.0.0.1", source: "defaults" });
    expect(settings.json()).not.toHaveProperty("config_dir");

    const missing = await app.inject({ method: "GET", url: "/api/nope", headers });
    expect(missing.statusCode).toBe(404);
  });
});

describe("Host allow-list (DNS rebinding)", () => {
  const fakeOs = {
    hostname: () => "STUDIO-PC",
    interfaces: () =>
      ({
        eth0: [
          { address: "192.168.1.20", family: "IPv4", internal: false },
          { address: "fe80::1", family: "IPv6", internal: false },
        ],
      }) as never,
  };

  it("allowedHosts: loopback sempre; con bind 0.0.0.0 anche nome PC e IPv4 LAN; altrimenti il bind", () => {
    expect(allowedHosts({ bind_address: "127.0.0.1", port: 5010 }, fakeOs)).toEqual(
      new Set(["localhost:5010", "127.0.0.1:5010", "[::1]:5010"]),
    );
    const all = allowedHosts({ bind_address: "0.0.0.0", port: 5010 }, fakeOs);
    expect(all.has("studio-pc:5010")).toBe(true);
    expect(all.has("192.168.1.20:5010")).toBe(true);
    expect(all.has("fe80::1:5010")).toBe(false);
    expect(allowedHosts({ bind_address: "192.168.1.9", port: 80 }, fakeOs).has("192.168.1.9:80")).toBe(true);
    expect(isAllowedHost("LOCALHOST:5010", all)).toBe(true);
    expect(isAllowedHost("evil.example:5010", all)).toBe(false);
    expect(isAllowedHost("localhost", all)).toBe(false);
    expect(isAllowedHost(undefined, all)).toBe(false);
    expect(isLanExposed("0.0.0.0")).toBe(true);
    expect(isLanExposed("127.0.0.1")).toBe(false);
  });

  it("rifiuta con 403 /api (anche GET) e /ws con un Host sconosciuto", async () => {
    const good = { host: `localhost:${port(app.server)}` };
    const evil = { host: `evil.example:${port(app.server)}` };
    expect((await app.inject({ url: "/api/health", headers: good })).statusCode).toBe(200);
    for (const url of ["/api/health", "/api/configs", "/api/configs/x.yml/download", "/api/fir?filename=a.wav"]) {
      expect((await app.inject({ url, headers: evil })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: "POST", url: "/api/system/shutdown", headers: evil, payload: {} })).statusCode).toBe(403);
    await expect(open(url, { headers: evil })).rejects.toThrow(/403/);
  });
});
