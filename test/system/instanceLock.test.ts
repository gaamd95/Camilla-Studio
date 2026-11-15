import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InstanceLockError, acquireInstanceLock } from "../../server/services/instanceLock.ts";
import { registerSystem } from "../../server/services/system.ts";
import { DEFAULT_SETTINGS } from "../../server/settings.ts";
import { freePort } from "./helpers.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "studio-lock-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("lock di istanza", () => {
  it("la seconda istanza viene rifiutata finché la prima è viva", () => {
    const file = path.join(dir, "data", "studio.lock");
    const first = acquireInstanceLock(file, () => true, 1111);
    expect(readFileSync(file, "utf8")).toBe("1111");
    expect(() => acquireInstanceLock(file, () => true, 2222)).toThrow(InstanceLockError);
    first.release();
    expect(existsSync(file)).toBe(false);
    acquireInstanceLock(file, () => true, 2222).release();
  });

  it("un lock con PID non più vivo è scaduto e viene ripreso", () => {
    const file = path.join(dir, "studio.lock");
    writeFileSync(file, "424242");
    const lock = acquireInstanceLock(file, () => false, 3333);
    expect(readFileSync(file, "utf8")).toBe("3333");
    lock.release();
  });

  it("con il rilevamento reale: un processo node vivo tiene il lock", () => {
    const file = path.join(dir, "studio.lock");
    writeFileSync(file, String(process.pid));
    expect(() => acquireInstanceLock(file, undefined, 1)).toThrow(InstanceLockError);
  });

  it("release non toglie il lock di un altro", () => {
    const file = path.join(dir, "studio.lock");
    const lock = acquireInstanceLock(file, () => true, 1);
    writeFileSync(file, "999");
    lock.release();
    expect(readFileSync(file, "utf8")).toBe("999");
  });
});

describe("avvio dei servizi", () => {
  it("con autoStart=false nulla parte finché non si chiama startServices", async () => {
    const app = Fastify({ logger: false });
    let spawns = 0;
    const port = await freePort();
    const services = registerSystem(app, {
      loaded: {
        settings: {
          ...DEFAULT_SETTINGS,
          camilla_port: port,
          statefile_path: path.join(dir, "statefile.yml"),
          camilladsp: { manage: true, exe: "finto", args: [] },
        },
        source: "defaults",
        file: null,
      },
      rootDir: dir,
      version: "0",
      autoStart: false,
      camillaProcess: {
        probe: async () => false,
        timings: { probeCacheMs: 0 },
        spawnChild: () => {
          spawns += 1;
          throw new Error("finto");
        },
      },
    });
    await app.ready();
    expect(spawns).toBe(0);
    await services.startServices();
    expect(spawns).toBe(1);
    await app.close();
  });
});
