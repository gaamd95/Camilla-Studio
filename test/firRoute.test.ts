import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInside, registerFirRoute } from "../server/firRoute.ts";

/** WAV PCM a 16 bit, mono. */
function wav16(samples: number[], sampleRate = 48000): Uint8Array {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(s * 32767), i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

let root: string;
let configDir: string;
let coeffDir: string;
let app: FastifyInstance;

const get = (query: string) => app.inject({ method: "GET", url: `/api/fir?${query}` });
const q = (filename: string, extra = "") => `filename=${encodeURIComponent(filename)}${extra}`;

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "camilla-studio-fir-"));
  configDir = path.join(root, "configs");
  coeffDir = path.join(root, "coeffs");
  mkdirSync(configDir);
  mkdirSync(coeffDir);
  app = Fastify({ logger: false });
  registerFirRoute(app, { config_dir: configDir, coeff_dir: coeffDir });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe("GET /api/fir", () => {
  it("restituisce la risposta di un impulso (piatta a -6 dB)", async () => {
    const file = path.join(coeffDir, "half.wav");
    writeFileSync(file, wav16([0, 0, 0.5, 0]));
    const response = await get(q(file));
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.samplerate).toBe(48000);
    expect(body.taps).toBe(4);
    expect(body.delaySamples).toBe(2);
    expect(body.f.length).toBe(body.magnitude.length);
    expect(body.f.length).toBeGreaterThan(100);
    for (const db of body.magnitude) expect(db).toBeCloseTo(-6.02, 1);
    for (const deg of body.phase) expect(Math.abs(deg)).toBeLessThan(1e-6);
  });

  it("toglie il prefisso di percorso esteso di Windows", async () => {
    if (process.platform !== "win32") return;
    const file = path.join(coeffDir, "a.wav");
    writeFileSync(file, wav16([1, 0]));
    const response = await get(q(String.raw`\\?` + "\\" + file));
    expect(response.statusCode).toBe(200);
    expect(response.json().path).toBe(file);
  });

  it("risolve i percorsi relativi rispetto a config_dir", async () => {
    writeFileSync(path.join(coeffDir, "rel.wav"), wav16([1, 0]));
    const response = await get(q("../coeffs/rel.wav"));
    expect(response.statusCode).toBe(200);
    expect(response.json().path).toBe(path.join(coeffDir, "rel.wav"));
  });

  it("file mancante: 404 con un avviso, non un errore", async () => {
    const response = await get(q(path.join(coeffDir, "manca.wav")));
    expect(response.statusCode).toBe(404);
    const body = response.json();
    expect(body.code).toBe("not_found");
    expect(body.warning).toContain("manca.wav");
  });

  it("rifiuta i file fuori da config_dir e coeff_dir", async () => {
    const outside = path.join(root, "segreto.wav");
    writeFileSync(outside, wav16([1]));
    expect((await get(q(outside))).statusCode).toBe(403);
    expect((await get(q("../segreto.wav"))).statusCode).toBe(403);
  });

  it("file non valido: 422", async () => {
    const file = path.join(coeffDir, "rotto.wav");
    writeFileSync(file, "non sono un wav");
    const response = await get(q(file));
    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe("invalid");
  });

  it("parametri mancanti o sbagliati: 400", async () => {
    expect((await get("")).statusCode).toBe(400);
    expect((await get(q("x.wav", "&channel=-1"))).statusCode).toBe(400);
    expect((await get(q("x.wav", "&channel=abc"))).statusCode).toBe(400);
  });

  it("usa la cache finché il file non cambia", async () => {
    const file = path.join(coeffDir, "c.wav");
    writeFileSync(file, wav16([0.5, 0]));
    const first = (await get(q(file))).json();
    expect(first.magnitude[0]).toBeCloseTo(-6.02, 1);

    // stesso contenuto apparente (stessa dimensione e data): resta la risposta in cache
    const past = new Date(Date.now() - 60_000);
    utimesSync(file, past, past);
    const primed = (await get(q(file))).json();
    writeFileSync(file, wav16([1, 0]));
    utimesSync(file, past, past);
    const cached = (await get(q(file))).json();
    expect(cached.magnitude[0]).toBeCloseTo(primed.magnitude[0], 9);

    // data di modifica diversa: si ricalcola
    const later = new Date(Date.now() - 30_000);
    utimesSync(file, later, later);
    const fresh = (await get(q(file))).json();
    expect(fresh.magnitude[0]).toBeCloseTo(0, 1);
  });
});

describe("isInside", () => {
  it("riconosce i file dentro la cartella", () => {
    expect(isInside(path.join(root ?? "/x", "a", "b.wav"), path.join(root ?? "/x", "a"))).toBe(true);
    expect(isInside(path.join("/x", "b.wav"), path.join("/x", "a"))).toBe(false);
    expect(isInside(path.join("/x", "a"), path.join("/x", "a"))).toBe(false);
    expect(isInside(path.join("/x", "ab", "c.wav"), path.join("/x", "a"))).toBe(false);
  });
});
