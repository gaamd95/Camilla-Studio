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

  it("ignora il vecchio campo locked: il blocco è globale", async () => {
    const nodes = { a: { x: 1, y: 2 } };
    let res = await app.inject({ method: "PUT", url: "/api/layout/l.yml", headers: host, payload: { nodes, locked: true } });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "GET", url: "/api/layout/l.yml" });
    expect(res.json()).toEqual({ nodes });
  });

  it("parseLayout controlla i numeri", () => {
    expect(parseLayout({ nodes: { a: { x: 1.26, y: 2 } } })).toEqual({ a: { x: 1.3, y: 2 } });
    expect(() => parseLayout({ nodes: { a: { x: Infinity, y: 2 } } })).toThrow();
    expect(() => parseLayout({ nodes: [] })).toThrow();
  });
});

describe("filtri separati dai blocchi", () => {
  it("si salvano accanto alle posizioni senza toccarle, e viceversa", async () => {
    const nodes = { "in:0": { x: 1, y: 2 } };
    await app.inject({ method: "PUT", url: "/api/layout/main.yml", headers: host, payload: { nodes } });
    let res = await app.inject({ method: "PUT", url: "/api/layout/main.yml/groups", headers: host, payload: { separated: ["b3", "a1", "b3"] } });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "GET", url: "/api/layout/main.yml" });
    expect(res.json()).toEqual({ nodes, separated: ["a1", "b3"] });

    // salvare le posizioni non perde i filtri separati
    await app.inject({ method: "PUT", url: "/api/layout/main.yml", headers: host, payload: { nodes: { "in:0": { x: 5, y: 5 } } } });
    res = await app.inject({ method: "GET", url: "/api/layout/main.yml" });
    expect(res.json()).toEqual({ nodes: { "in:0": { x: 5, y: 5 } }, separated: ["a1", "b3"] });

    // elenco vuoto: il campo sparisce
    await app.inject({ method: "PUT", url: "/api/layout/main.yml/groups", headers: host, payload: { separated: [] } });
    res = await app.inject({ method: "GET", url: "/api/layout/main.yml" });
    expect(res.json()).toEqual({ nodes: { "in:0": { x: 5, y: 5 } } });
  });

  it("senza posizioni salvate restituisce nodes: null", async () => {
    await app.inject({ method: "PUT", url: "/api/layout/new.yml/groups", headers: host, payload: { separated: ["x"] } });
    const res = await app.inject({ method: "GET", url: "/api/layout/new.yml" });
    expect(res.json()).toEqual({ nodes: {}, separated: ["x"] });
  });

  it("rifiuta elenchi non validi e origini estranee", async () => {
    let res = await app.inject({ method: "PUT", url: "/api/layout/a.yml/groups", headers: host, payload: { separated: [1] } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "PUT", url: "/api/layout/a.yml/groups", headers: host, payload: {} });
    expect(res.statusCode).toBe(400);
    res = await app.inject({
      method: "PUT",
      url: "/api/layout/a.yml/groups",
      headers: { ...host, origin: "http://evil.example" },
      payload: { separated: [] },
    });
    expect(res.statusCode).toBe(403);
  });
});
