import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import { msg } from "../server/i18n.ts";
import { EN } from "../server/i18n-en.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import { startFakeCamilla } from "./system/helpers.ts";
import type { FakeCamilla } from "./system/helpers.ts";

const en = { headers: { "x-studio-lang": "en" } };
const it_ = { headers: { "x-studio-lang": "it" } };

describe("server/i18n: msg()", () => {
  it("inglese con l'header en, italiano senza header o con it", () => {
    expect(msg(en, "PIN errato")).toBe("Wrong PIN");
    expect(msg({ headers: {} }, "PIN errato")).toBe("PIN errato");
    expect(msg(undefined, "PIN errato")).toBe("PIN errato");
    expect(msg(it_, "PIN errato")).toBe("PIN errato");
  });

  it("segnaposto e messaggi già interpolati", () => {
    expect(msg(en, "Non è un file: {file}", { file: "a.wav" })).toBe("Not a file: a.wav");
    expect(msg({ headers: {} }, "Non è un file: {file}", { file: "a.wav" })).toBe("Non è un file: a.wav");
    expect(msg(en, '"x" non è un indirizzo valido')).toBe('"x" is not a valid address');
    expect(msg(en, "Avvio di CamillaDSP non riuscito: boom")).toBe("Could not start CamillaDSP: boom");
    expect(msg(en, "testo sconosciuto")).toBe("testo sconosciuto");
  });

  it("la lingua può arrivare anche da ?lang=", () => {
    expect(msg({ raw: { url: "/ws?lang=en" } }, "client chiuso")).toBe("client closed");
  });
});

describe("server/i18n: risposte REST", () => {
  let root: string;
  let fake: FakeCamilla;
  let app: FastifyInstance;
  const host = { host: "127.0.0.1:5010" };

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "camilla-i18n-"));
    mkdirSync(path.join(root, "configs"));
    fake = await startFakeCamilla();
    app = await buildApp({
      loaded: {
        settings: {
          ...DEFAULT_SETTINGS,
          camilla_port: fake.port,
          config_dir: path.join(root, "configs"),
          coeff_dir: path.join(root, "coeffs"),
          statefile_path: path.join(root, "statefile.yml"),
        },
        source: "defaults",
        file: null,
      },
      rootDir: root,
      logger: false,
      hostPort: () => (app?.server.address() as AddressInfo | null)?.port ?? 5010,
    });
  });
  afterEach(async () => {
    await app?.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("config inesistente: 404 in italiano senza header, in inglese con X-Studio-Lang: en", async () => {
    const plain = await app.inject({ url: "/api/configs/nope.yml", headers: host });
    expect(plain.statusCode).toBe(404);
    expect(plain.json()).toEqual({ error: "config non trovata" });
    const english = await app.inject({ url: "/api/configs/nope.yml", headers: { ...host, "x-studio-lang": "en" } });
    expect(english.statusCode).toBe(404);
    expect(english.json()).toEqual({ error: "config not found" });
  });
});

function serverFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) return serverFiles(p);
    return /\.ts$/.test(f) && f !== "i18n-en.ts" ? [p] : [];
  });
}

/** Normalizza i segnaposto: `${x}` e `{x}` diventano `{}`. */
const norm = (s: string) => s.replace(/\$\{[^}]*\}/g, "{}").replace(/\{\w+\}/g, "{}");

describe("server/i18n: copertura del dizionario", () => {
  it("ogni msg(req, \"...\") e ogni errore lanciato ha la traduzione inglese", () => {
    const known = new Set(Object.keys(EN).map(norm));
    const missing = new Set<string>();
    const root = path.join(import.meta.dirname, "..", "server");
    for (const f of serverFiles(root)) {
      const src = readFileSync(f, "utf8");
      const literals: string[] = [];
      for (const m of src.matchAll(/\bmsg\(\s*[\w.]+\s*,\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g)) literals.push(m[1]);
      for (const m of src.matchAll(/new (?:FileError|RemoteAccessError|VolumeSyncError|CamillaProcessError)\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g)) literals.push(m[1]);
      for (const raw of literals) {
        const text = raw.startsWith("`") ? raw.slice(1, -1) : (JSON.parse(raw.startsWith("'") ? `"${raw.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"` : raw) as string);
        if (!known.has(norm(text))) missing.add(`${text}  (${path.relative(root, f)})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
