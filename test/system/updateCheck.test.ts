import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerSystem } from "../../server/services/system.ts";
import { StateStore } from "../../server/services/stateStore.ts";
import { CHECK_INTERVAL_MS, RELEASES_URL, UpdateCheck, compareVersions } from "../../server/services/updateCheck.ts";
import type { UpdateCheckOptions } from "../../server/services/updateCheck.ts";
import { DEFAULT_SETTINGS } from "../../server/settings.ts";
import { startFakeCamilla } from "./helpers.ts";
import type { FakeCamilla } from "./helpers.ts";

describe("compareVersions (SemVer)", () => {
  it("major, minor, patch", () => {
    expect(compareVersions("1.0.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.8.0", "0.8.1")).toBe(-1);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("2.0.0", "10.0.0")).toBe(-1);
    expect(compareVersions("0.8.0", "0.8.0")).toBe(0);
    expect(compareVersions("v0.8.0", "0.8.0")).toBe(0);
  });

  it("una stabile è più nuova di una prerelease della stessa versione", () => {
    expect(compareVersions("1.0.0", "1.0.0-beta.1")).toBe(1);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0-rc.1", "0.9.0")).toBe(1);
  });

  it("ordine delle prerelease come da SemVer", () => {
    const order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
    for (let i = 0; i < order.length - 1; i++) {
      expect(compareVersions(order[i], order[i + 1])).toBe(-1);
      expect(compareVersions(order[i + 1], order[i])).toBe(1);
    }
    expect(compareVersions("1.0.0+build.5", "1.0.0")).toBe(0);
  });

  it("versioni non valide: null", () => {
    expect(compareVersions("latest", "1.0.0")).toBeNull();
    expect(compareVersions("1.0", "1.0.0")).toBeNull();
  });
});

interface FakeFetch {
  fn: typeof fetch;
  calls: Array<{ url: string; init?: RequestInit }>;
}

function fakeFetch(respond: () => Response | Promise<Response>): FakeFetch {
  const calls: FakeFetch["calls"] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
  return { fn, calls };
}

const release = (tag: string, extra: Record<string, unknown> = {}) => () =>
  new Response(
    JSON.stringify({
      tag_name: tag,
      html_url: `https://github.com/gaamd95/Camilla-Studio/releases/tag/${tag}`,
      published_at: "2026-11-01T10:00:00Z",
      draft: false,
      prerelease: false,
      ...extra,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

/** Timer finti: si fanno scattare a mano. */
function fakeTimers() {
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let next = 1;
  return {
    pending,
    setTimeout: (fn: () => void, ms: number) => {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id: unknown) => {
      pending.delete(id as number);
    },
    fireAll() {
      const all = [...pending.values()];
      pending.clear();
      for (const timer of all) timer.fn();
    },
  };
}

describe("UpdateCheck", () => {
  let dir: string;
  let now: number;
  let logs: string[];

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "studio-update-"));
    now = Date.parse("2026-11-18T12:00:00Z");
    logs = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const make = (fetchFn: FakeFetch, extra: Partial<UpdateCheckOptions> = {}) =>
    new UpdateCheck({
      currentVersion: "0.8.0",
      state: new StateStore(dir),
      env: {},
      fetch: fetchFn.fn,
      now: () => now,
      log: { info: (m) => logs.push(m) },
      schedule: false,
      ...extra,
    });

  it("versione più nuova: available, url e data; richiesta anonima a GitHub", async () => {
    const f = fakeFetch(release("v0.9.0"));
    const check = make(f);
    await check.checkNow();
    expect(check.status()).toMatchObject({
      enabled: true,
      forced_off: false,
      current: "0.8.0",
      latest: "0.9.0",
      available: true,
      url: "https://github.com/gaamd95/Camilla-Studio/releases/tag/v0.9.0",
      published_at: "2026-11-01T10:00:00Z",
      checked_at: now,
      checking: false,
      error: null,
    });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(RELEASES_URL);
    expect(f.calls[0].init?.headers).toEqual({ Accept: "application/vnd.github+json", "User-Agent": "camilla-studio" });
    expect(f.calls[0].init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("stessa versione o più vecchia: nessun aggiornamento", async () => {
    const same = make(fakeFetch(release("v0.8.0")));
    await same.checkNow();
    expect(same.status()).toMatchObject({ latest: "0.8.0", available: false, error: null });

    const older = make(fakeFetch(release("0.7.0")));
    await older.checkNow();
    expect(older.status()).toMatchObject({ latest: "0.7.0", available: false });
  });

  it("prerelease: la stabile installata è più nuova della sua prerelease; le prerelease segnalate si ignorano", async () => {
    const pre = make(fakeFetch(release("v0.8.0-rc.1")));
    await pre.checkNow();
    expect(pre.status().available).toBe(false);

    const flagged = make(fakeFetch(release("v0.9.0-beta.1", { prerelease: true })));
    await flagged.checkNow();
    // resta l'ultima versione nota (salvata dal controllo precedente), non la prerelease
    expect(flagged.status()).toMatchObject({ latest: "0.8.0-rc.1", available: false, error: null });

    const fromPre = make(fakeFetch(release("v0.8.0")), { currentVersion: "0.8.0-beta.2" });
    await fromPre.checkNow();
    expect(fromPre.status().available).toBe(true);
  });

  it("errore di rete: messaggio breve, log una sola volta, nessuna eccezione", async () => {
    const f = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const check = make(f);
    await check.checkNow();
    await check.checkNow();
    expect(check.status()).toMatchObject({ available: false, error: "GitHub non raggiungibile", checked_at: now });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/GitHub non raggiungibile/);
  });

  it("404 (repository privato o nessuna release) e limite di richieste", async () => {
    const notFound = make(fakeFetch(() => new Response("{}", { status: 404 })));
    await notFound.checkNow();
    expect(notFound.status().error).toBe("Nessuna release pubblicata trovata su GitHub");

    const limited = make(fakeFetch(() => new Response("{}", { status: 403 })));
    await limited.checkNow();
    expect(limited.status().error).toMatch(/Troppe richieste/);

    const broken = make(fakeFetch(() => new Response("{}", { status: 502 })));
    await broken.checkNow();
    expect(broken.status().error).toBe("GitHub ha risposto con un errore (502)");
  });

  it("dopo un errore resta l'ultima versione nota", async () => {
    let fail = false;
    const check = make(
      fakeFetch(() => {
        if (fail) throw new TypeError("offline");
        return release("v0.9.0")();
      }),
    );
    await check.checkNow();
    fail = true;
    await check.checkNow();
    expect(check.status()).toMatchObject({ latest: "0.9.0", available: true, error: "GitHub non raggiungibile" });
  });

  it("spento dall'interfaccia: nessuna richiesta, scelta salvata in data/state.json", async () => {
    const f = fakeFetch(release("v9.0.0"));
    const timers = fakeTimers();
    const check = make(f, { schedule: true, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
    check.setEnabled(false);
    check.start();
    expect(timers.pending.size).toBe(0);
    await check.checkNow();
    expect(f.calls).toHaveLength(0);
    expect(check.status()).toMatchObject({ enabled: false, available: false });
    expect(JSON.parse(readFileSync(path.join(dir, "state.json"), "utf8"))).toEqual({ update_check: { enabled: false } });

    // riavvio: resta spento
    const again = make(f, { schedule: true, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
    again.start();
    expect(again.status().enabled).toBe(false);
    expect(timers.pending.size).toBe(0);

    again.setEnabled(true);
    expect(timers.pending.size).toBe(1);
    again.stop();
  });

  it("STUDIO_NO_UPDATE_CHECK=1: spento e non riaccendibile, nessuna richiesta", async () => {
    const f = fakeFetch(release("v9.0.0"));
    const timers = fakeTimers();
    const check = make(f, {
      env: { STUDIO_NO_UPDATE_CHECK: "1" },
      schedule: true,
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
    });
    check.start();
    check.setEnabled(true);
    await check.checkNow();
    expect(timers.pending.size).toBe(0);
    expect(f.calls).toHaveLength(0);
    expect(check.status()).toMatchObject({ enabled: false, forced_off: true, available: false });
  });

  it("pianificazione: primo controllo dopo 30 s, poi ogni 24 h; dopo un riavvio non si richiede prima delle 24 h", async () => {
    const f = fakeFetch(release("v0.9.0"));
    const timers = fakeTimers();
    const opts = { schedule: true, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
    const check = make(f, opts);
    check.start();
    expect([...timers.pending.values()].map((tm) => tm.ms)).toEqual([30_000]);
    timers.fireAll();
    await new Promise((resolve) => setImmediate(resolve));
    await check.checkNow(); // si unisce al controllo già in corso o ne fa uno: in ogni caso nessun errore
    expect(f.calls.length).toBeGreaterThanOrEqual(1);
    expect([...timers.pending.values()].map((tm) => tm.ms)).toEqual([CHECK_INTERVAL_MS]);
    check.stop();
    expect(timers.pending.size).toBe(0);

    const saved = JSON.parse(readFileSync(path.join(dir, "state.json"), "utf8"));
    expect(saved.update_check).toMatchObject({ checked_at: now, latest: "0.9.0" });

    // riavvio 2 ore dopo: lo stato salvato basta, il prossimo controllo è tra 22 h
    now += 2 * 60 * 60 * 1000;
    const calls = f.calls.length;
    const restarted = make(f, opts);
    expect(restarted.status()).toMatchObject({ latest: "0.9.0", available: true, checked_at: now - 2 * 60 * 60 * 1000 });
    restarted.start();
    expect([...timers.pending.values()].map((tm) => tm.ms)).toEqual([22 * 60 * 60 * 1000]);
    expect(f.calls.length).toBe(calls);
    restarted.stop();

    // riavvio dopo più di 24 h: controllo dopo i soliti 30 s
    now += 23 * 60 * 60 * 1000;
    const late = make(f, opts);
    late.start();
    expect([...timers.pending.values()].map((tm) => tm.ms)).toEqual([30_000]);
    late.stop();
  });
});

describe("/api/system: controllo aggiornamenti", () => {
  let rootDir: string;
  let camilla: FakeCamilla;
  let app: FastifyInstance;

  const start = async (f: FakeFetch, env: NodeJS.ProcessEnv = {}) => {
    app = Fastify({ logger: false });
    registerSystem(app, {
      loaded: {
        settings: { ...DEFAULT_SETTINGS, statefile_path: path.join(rootDir, "statefile.yml"), camilla_port: camilla.port },
        source: "defaults",
        file: null,
      },
      rootDir,
      version: "0.8.0",
      platform: "win32",
      volumeSync: { spawnReader: () => ({}) as unknown as ChildProcess },
      camillaProcess: { timings: { probeCacheMs: 0 } },
      updateCheck: { fetch: f.fn, env },
    });
    await app.ready();
  };

  beforeEach(async () => {
    rootDir = mkdtempSync(path.join(tmpdir(), "studio-update-api-"));
    camilla = await startFakeCamilla();
  });
  afterEach(async () => {
    await app?.close();
    await camilla.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("lo stato compare in /api/system; all'avvio nei test nessuna richiesta", async () => {
    const f = fakeFetch(release("v0.9.0"));
    await start(f);
    const body = (await app.inject({ url: "/api/system" })).json();
    expect(body.update).toEqual({
      enabled: true,
      forced_off: false,
      current: "0.8.0",
      latest: null,
      available: false,
      url: null,
      published_at: null,
      checked_at: null,
      checking: false,
      error: null,
    });
    expect(f.calls).toHaveLength(0);
  });

  it("check_now e interruttore; solo dalla stessa origine; scelta salvata", async () => {
    const f = fakeFetch(release("v0.9.0"));
    await start(f);
    const same = { origin: "http://localhost:5010", host: "localhost:5010" };
    const evil = { origin: "https://evil.example", host: "localhost:5010" };
    const post = (payload: unknown, headers: Record<string, string> = same) =>
      app.inject({ method: "POST", url: "/api/system/update-check", headers, payload: payload as object });

    expect((await post({ check_now: true }, evil)).statusCode).toBe(403);
    expect((await post({ enabled: false }, evil)).statusCode).toBe(403);
    expect(f.calls).toHaveLength(0);

    const checked = await post({ check_now: true });
    expect(checked.statusCode).toBe(200);
    expect(checked.json().update).toMatchObject({ latest: "0.9.0", available: true });

    const off = await post({ enabled: false });
    expect(off.json().update).toMatchObject({ enabled: false, available: false });
    expect(JSON.parse(readFileSync(path.join(rootDir, "data", "state.json"), "utf8")).update_check.enabled).toBe(false);
    await post({ check_now: true });
    expect(f.calls).toHaveLength(1);

    expect((await post({ enabled: "no" })).statusCode).toBe(400);
    expect((await post([1])).statusCode).toBe(400);
  });

  it("errori tradotti in inglese con X-Studio-Lang: en", async () => {
    await start(fakeFetch(() => new Response("{}", { status: 404 })));
    const response = await app.inject({
      method: "POST",
      url: "/api/system/update-check",
      headers: { "x-studio-lang": "en" },
      payload: { check_now: true },
    });
    expect(response.json().update.error).toBe("No published release found on GitHub");
  });

  it("STUDIO_NO_UPDATE_CHECK=1: forced_off e nessuna richiesta", async () => {
    const f = fakeFetch(release("v0.9.0"));
    await start(f, { STUDIO_NO_UPDATE_CHECK: "1" });
    const response = await app.inject({ method: "POST", url: "/api/system/update-check", payload: { enabled: true, check_now: true } });
    expect(response.json().update).toMatchObject({ enabled: false, forced_off: true });
    expect(f.calls).toHaveLength(0);
  });
});
