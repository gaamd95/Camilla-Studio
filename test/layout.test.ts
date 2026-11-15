import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import { parseLayout } from "../server/services/layoutRoutes.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";

let root: string;
let app: FastifyInstance;
const host = { host: "127.0.0.1:5010" };

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "studio-layout-"));
  const settings = {
    ...DEFAULT_SETTINGS,
    config_dir: path.join(root, "configs"),
    coeff_dir: path.join(root, "coeffs"),
    statefile_path: path.join(root, "statefile.yml"),
  };
  app = await buildApp({ loaded: { settings, source: "defaults", file: null }, rootDir: root, logger: false });
  const rawInject = app.inject.bind(app) as (o: any) => any;
  (app as any).inject = (o: any) => rawInject({ ...(typeof o === "string" ? { url: o } : o), headers: { host: "127.0.0.1:5010", ...(o?.headers ?? {}) } });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe("layout della Pipeline", () => {
  it("risponde null se il file manca, poi restituisce quello salvato", async () => {
    let res = await app.inject({ method: "GET", url: "/api/layout/main.yml" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ nodes: null });

    const nodes = { "in:0": { x: 10, y: 20.123 }, "f:Gain": { x: -5, y: 7 } };
    res = await app.inject({ method: "PUT", url: "/api/layout/main.yml", headers: host, payload: { nodes } });
    expect(res.statusCode).toBe(200);
    expect(existsSync(path.join(root, "data", "layout", "main.yml.json"))).toBe(true);
    expect(readdirSync(path.join(root, "data", "layout"))).toEqual(["main.yml.json"]);

    res = await app.inject({ method: "GET", url: "/api/layout/main.yml" });
    expect(res.json()).toEqual({ nodes: { "in:0": { x: 10, y: 20.1 }, "f:Gain": { x: -5, y: 7 } } });
  });

  it("rifiuta nomi pericolosi, corpi non validi e origini estranee", async () => {
    const nodes = { a: { x: 1, y: 2 } };
    let res = await app.inject({ method: "PUT", url: "/api/layout/..%2Fevil.yml", headers: host, payload: { nodes } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "PUT", url: "/api/layout/a.txt", headers: host, payload: { nodes } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "PUT", url: "/api/layout/a.yml", headers: host, payload: { nodes: { a: { x: "1", y: 2 } } } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "PUT", url: "/api/layout/a.yml", headers: host, payload: {} });
    expect(res.statusCode).toBe(400);
    res = await app.inject({
      method: "PUT",
      url: "/api/layout/a.yml",
      headers: { host: "127.0.0.1:5010", origin: "http://evil.example" },
      payload: { nodes },
    });
    expect(res.statusCode).toBe(403);
    expect(existsSync(path.join(root, "data", "layout"))).toBe(false);
  });

  it("ricorda il lucchetto e lo conserva se la richiesta non lo cita", async () => {
    const nodes = { a: { x: 1, y: 2 } };
    let res = await app.inject({ method: "PUT", url: "/api/layout/l.yml", headers: host, payload: { nodes, locked: true } });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "GET", url: "/api/layout/l.yml" });
    expect(res.json()).toEqual({ nodes, locked: true });
    res = await app.inject({ method: "PUT", url: "/api/layout/l.yml", headers: host, payload: { nodes: { a: { x: 3, y: 4 } } } });
    res = await app.inject({ method: "GET", url: "/api/layout/l.yml" });
    expect(res.json()).toEqual({ nodes: { a: { x: 3, y: 4 } }, locked: true });
    res = await app.inject({ method: "PUT", url: "/api/layout/l.yml", headers: host, payload: { nodes, locked: false } });
    res = await app.inject({ method: "GET", url: "/api/layout/l.yml" });
    expect(res.json()).toEqual({ nodes });
    res = await app.inject({ method: "PUT", url: "/api/layout/l.yml", headers: host, payload: { nodes, locked: "si" } });
    expect(res.statusCode).toBe(400);
  });

  it("parseLayout controlla i numeri", () => {
    expect(parseLayout({ nodes: { a: { x: 1.26, y: 2 } } })).toEqual({ a: { x: 1.3, y: 2 } });
    expect(() => parseLayout({ nodes: { a: { x: Infinity, y: 2 } } })).toThrow();
    expect(() => parseLayout({ nodes: [] })).toThrow();
  });
});
