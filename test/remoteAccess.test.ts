import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import {
  PinThrottle,
  RemoteAccessError,
  checkPinRecord,
  isLoopback,
  lanIPv4,
  makePinRecord,
  matchesEntry,
  normalizeIp,
  parseAllowEntry,
  validateRemoteInput,
} from "../server/services/remoteAccess.ts";
import { relisten } from "../server/services/relisten.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import { freePort } from "./system/helpers.ts";

describe("lanIPv4", () => {
  const nic = (address: string, internal = false) =>
    ({ address, family: "IPv4", internal, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null }) as never;
  it("esclude link-local e loopback e mette prima la rete di casa, in fondo le schede virtuali", () => {
    const ifaces = () =>
      ({
        "vEthernet (WSL)": [nic("172.20.48.1")],
        Ethernet: [nic("169.254.12.34")],
        "Wi-Fi": [nic("192.168.1.20")],
        tailscale0: [nic("100.101.102.103")],
        Office: [nic("10.0.0.7")],
        Loopback: [nic("127.0.0.1", true)],
      }) as never;
    expect(lanIPv4(ifaces)).toEqual(["192.168.1.20", "10.0.0.7", "172.20.48.1", "100.101.102.103"]);
  });
  it("senza rete locale restituisce un elenco vuoto", () => {
    expect(lanIPv4(() => ({ Ethernet: [nic("169.254.1.1")] }) as never)).toEqual([]);
  });
});

describe("helper degli indirizzi", () => {
  it("normalizza ::ffff: e riconosce il loopback", () => {
    expect(normalizeIp("::ffff:192.168.1.5")).toBe("192.168.1.5");
    expect(isLoopback("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopback("::1")).toBe(true);
    expect(isLoopback("127.5.5.5")).toBe(true);
    expect(isLoopback("192.168.1.5")).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });

  it("IP singoli e CIDR", () => {
    expect(matchesEntry("192.168.1.50", "192.168.1.50")).toBe(true);
    expect(matchesEntry("::ffff:192.168.1.50", "192.168.1.50")).toBe(true);
    expect(matchesEntry("192.168.1.51", "192.168.1.50")).toBe(false);
    expect(matchesEntry("192.168.1.200", "192.168.1.0/24")).toBe(true);
    expect(matchesEntry("192.168.2.1", "192.168.1.0/24")).toBe(false);
    expect(matchesEntry("10.1.2.3", "10.0.0.0/8")).toBe(true);
  });

  it("convalida le voci", () => {
    expect(parseAllowEntry(" 192.168.1.0/24 ")).toBe("192.168.1.0/24");
    expect(() => parseAllowEntry("pippo")).toThrow(RemoteAccessError);
    expect(() => parseAllowEntry("192.168.1.0/40")).toThrow(RemoteAccessError);
    expect(() => parseAllowEntry("300.1.1.1")).toThrow(RemoteAccessError);
    expect(() => validateRemoteInput({ mode: "allowlist", allowed_ips: [] })).toThrow(/almeno/);
    expect(() => validateRemoteInput({ mode: "x" })).toThrow(/modalità/);
    expect(() => validateRemoteInput({ mode: "lan", pin: "12" })).toThrow(/PIN/);
  });

  it("PIN con sale e limite di tentativi", () => {
    const record = makePinRecord("1234");
    // Solo sale e hash in esadecimale, mai il PIN in chiaro (non si usa not.toContain("1234"):
    // le cifre possono comparire per caso nell'esadecimale casuale).
    expect(record).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(makePinRecord("1234")).not.toBe(record);
    expect(checkPinRecord("1234", record)).toBe(true);
    expect(checkPinRecord("1235", record)).toBe(false);
    let t = 0;
    const throttle = new PinThrottle(() => t);
    for (let i = 0; i < 5; i++) throttle.fail("a");
    expect(throttle.blocked("a")).toBe(true);
    expect(throttle.blocked("b")).toBe(false);
    t = 61_000;
    expect(throttle.blocked("a")).toBe(false);
  });
});

let root: string;
let app: FastifyInstance;
const host = { host: "127.0.0.1:5010" };
const LAN = "192.168.1.50";

async function start(extra: Parameters<typeof buildApp>[0] extends infer O ? Partial<O> : never = {}) {
  app = await buildApp({
    loaded: {
      settings: { ...DEFAULT_SETTINGS, config_dir: path.join(root, "configs") },
      source: "defaults",
      file: null,
    },
    rootDir: root,
    logger: false,
    hostPort: () => 5010,
    hostSource: { hostname: () => "pc", interfaces: () => ({ eth: [{ address: LAN, family: "IPv4", internal: false } as never] }) },
    ...extra,
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "camilla-remote-"));
  mkdirSync(path.join(root, "configs"));
});
afterEach(async () => {
  await app?.close();
  rmSync(root, { recursive: true, force: true });
});

const post = (url: string, payload: object, remoteAddress = "127.0.0.1", headers: Record<string, string> = host) =>
  app.inject({ method: "POST", url, headers, payload, remoteAddress });

describe("accesso remoto: modalità e lista IP", () => {
  it("di default solo questo PC: i remoti ricevono 403 su API e pagine", async () => {
    await start();
    expect((await app.inject({ url: "/api/health", headers: host, remoteAddress: LAN })).statusCode).toBe(403);
    expect((await app.inject({ url: "/", headers: host, remoteAddress: LAN })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/health", headers: host })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/health", headers: host, remoteAddress: "::ffff:127.0.0.1" })).statusCode).toBe(200);
  });

  it("senza stato salvato vale bind_address di studio.yml", async () => {
    await start({ loaded: { settings: { ...DEFAULT_SETTINGS, bind_address: "0.0.0.0" }, source: "defaults", file: null } });
    const lanHost = { host: `${LAN}:5010` };
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: LAN })).statusCode).toBe(200);
    const res = await app.inject({ url: "/api/system/remote-access", headers: host });
    expect(res.json()).toMatchObject({ mode: "lan", bind_address: "0.0.0.0", exposed: true });
  });

  it("modalità rete e lista consentiti, persistite in state.json", async () => {
    await start();
    const lanHost = { host: `${LAN}:5010` };
    let res = await post("/api/system/remote-access", { mode: "allowlist", allowed_ips: ["192.168.1.0/24", "10.0.0.7"] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      mode: "allowlist",
      bind_address: "0.0.0.0",
      allowed_ips: ["192.168.1.0/24", "10.0.0.7"],
      lan_urls: [`http://${LAN}:5010`],
    });
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: "::ffff:192.168.1.77" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: "10.0.0.7" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: "172.16.0.1" })).statusCode).toBe(403);

    const saved = JSON.parse(readFileSync(path.join(root, "data", "state.json"), "utf8")).remote_access;
    expect(saved).toEqual({ mode: "allowlist", allowed_ips: ["192.168.1.0/24", "10.0.0.7"] });
    await app.close();

    await start();
    res = await app.inject({ url: "/api/system/remote-access", headers: host });
    expect(res.json()).toMatchObject({ mode: "allowlist", bind_address: "0.0.0.0" });
    expect(app.bindAddress()).toBe("0.0.0.0");

    res = await post("/api/system/remote-access", { mode: "local" });
    expect(app.bindAddress()).toBe("127.0.0.1");
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: LAN })).statusCode).toBe(403);
  });

  it("solo il PC può cambiare l'accesso remoto; richieste non valide sono 400", async () => {
    await start();
    await post("/api/system/remote-access", { mode: "lan" });
    const lanHost = { host: `${LAN}:5010` };
    expect((await post("/api/system/remote-access", { mode: "local" }, LAN, lanHost)).statusCode).toBe(403);
    expect((await post("/api/system/remote-access", { mode: "allowlist", allowed_ips: ["x"] })).statusCode).toBe(400);
    const evil = await post("/api/system/remote-access", { mode: "lan" }, "127.0.0.1", { ...host, origin: "http://evil.example" });
    expect(evil.statusCode).toBe(403);
  });

  it("l'header Host con l'IP della LAN è accettato solo quando l'accesso remoto è attivo", async () => {
    await start();
    const lanHost = { host: `${LAN}:5010` };
    expect((await app.inject({ url: "/api/health", headers: lanHost })).statusCode).toBe(403);
    await post("/api/system/remote-access", { mode: "lan" });
    expect((await app.inject({ url: "/api/health", headers: lanHost })).statusCode).toBe(200);
  });
});

describe("accesso remoto: PIN", () => {
  it("i remoti devono inserire il PIN una volta, il locale mai", async () => {
    await start();
    const lanHost = { host: `${LAN}:5010` };
    await post("/api/system/remote-access", { mode: "lan", pin: "4321" });
    const saved = readFileSync(path.join(root, "data", "state.json"), "utf8");
    expect(saved).not.toContain("4321");

    // locale: nessun PIN
    expect((await app.inject({ url: "/api/configs", headers: host })).statusCode).toBe(200);
    expect(((await app.inject({ url: "/api/auth/status", headers: host })).json() as { pin_required: boolean }).pin_required).toBe(false);

    // remoto senza cookie
    const status = await app.inject({ url: "/api/auth/status", headers: lanHost, remoteAddress: LAN });
    expect(status.json()).toEqual({ pin_required: true, authenticated: false });
    expect((await app.inject({ url: "/api/configs", headers: lanHost, remoteAddress: LAN })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/health", headers: lanHost, remoteAddress: LAN })).statusCode).toBe(200);

    // PIN errato, poi giusto
    expect((await post("/api/auth/login", { pin: "0000" }, LAN, lanHost)).statusCode).toBe(401);
    const ok = await post("/api/auth/login", { pin: "4321" }, LAN, lanHost);
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers["set-cookie"]);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const pair = cookie.split(";")[0];

    const authed = await app.inject({ url: "/api/configs", headers: { ...lanHost, cookie: pair }, remoteAddress: LAN });
    expect(authed.statusCode).toBe(200);

    // cambiando PIN il cookie non vale più
    await post("/api/system/remote-access", { mode: "lan", pin: "9999" });
    expect((await app.inject({ url: "/api/configs", headers: { ...lanHost, cookie: pair }, remoteAddress: LAN })).statusCode).toBe(401);

    // rimuovendo il PIN si entra liberi
    await post("/api/system/remote-access", { mode: "lan", pin: null });
    expect((await app.inject({ url: "/api/configs", headers: lanHost, remoteAddress: LAN })).statusCode).toBe(200);
  });

  it("dopo 5 PIN errati il login risponde 429", async () => {
    await start();
    const lanHost = { host: `${LAN}:5010` };
    await post("/api/system/remote-access", { mode: "lan", pin: "4321" });
    for (let i = 0; i < 5; i++) await post("/api/auth/login", { pin: "0000" }, LAN, lanHost);
    expect((await post("/api/auth/login", { pin: "4321" }, LAN, lanHost)).statusCode).toBe(429);
  });
});

describe("relisten", () => {
  it("riapre il listener su un altro indirizzo mantenendo la porta", async () => {
    const server = createServer();
    await new Promise<void>((r) => server.listen({ host: "127.0.0.1", port: 0 }, r));
    const port = (server.address() as AddressInfo).port;
    await relisten(server, "0.0.0.0");
    expect(server.address()).toMatchObject({ address: "0.0.0.0", port });
    await relisten(server, "127.0.0.1");
    expect(server.address()).toMatchObject({ address: "127.0.0.1", port });
    server.close();
  });

  it("se il nuovo indirizzo non si apre torna a quello precedente", async () => {
    const server = createServer();
    await new Promise<void>((r) => server.listen({ host: "127.0.0.1", port: 0 }, r));
    const port = (server.address() as AddressInfo).port;
    await expect(relisten(server, "203.0.113.77")).rejects.toThrow();
    expect(server.address()).toMatchObject({ address: "127.0.0.1", port });
    server.close();
  });

  it("senza server in ascolto non fa nulla", async () => {
    await relisten(createServer(), "0.0.0.0");
  });

  it("l'API riporta lo stato precedente se il re-bind fallisce", async () => {
    await start({ relisten: () => Promise.reject(new Error("porta occupata")) });
    const res = await post("/api/system/remote-access", { mode: "lan" });
    expect(res.statusCode).toBe(409);
    expect(app.bindAddress()).toBe("127.0.0.1");
    expect((await app.inject({ url: "/api/system/remote-access", headers: host })).json()).toMatchObject({ mode: "local" });
  });

  it("un app in ascolto cambia davvero indirizzo e risponde ancora sulla stessa porta", async () => {
    await start({ hostPort: () => (app.server.address() as AddressInfo | null)?.port ?? 5010 });
    await app.listen({ host: "127.0.0.1", port: await freePort() });
    const port = (app.server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/system/remote-access`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "lan" }),
    });
    expect(res.status).toBe(200);
    expect(app.server.address()).toMatchObject({ address: "0.0.0.0", port });
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
  });
});
