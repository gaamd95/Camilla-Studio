import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import {
  BACKUPS_PER_FILE,
  ConfigFiles,
  FileError,
  configToYaml,
  relativizeCoeffPaths,
  resolveIn,
  sanitizeCoeffName,
  sanitizeConfigName,
} from "../server/services/configFiles.ts";
import { DEFAULT_SETTINGS } from "../server/settings.ts";
import { canonical } from "../src/eq/edit.ts";

const LONG = "\\\\?\\";
const sample = readFileSync(path.join(import.meta.dirname, "fixtures", "sample-config.yml"), "utf8");
const sampleConfig = parse(sample) as Record<string, unknown>;

let root: string;
let configDir: string;
let coeffDir: string;
let statefile: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "studio-cfg-"));
  configDir = path.join(root, "camilladsp", "configs");
  coeffDir = path.join(root, "camilladsp", "coeffs");
  statefile = path.join(root, "camilladsp", "statefile.yml");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(coeffDir, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const service = (now?: () => number) =>
  new ConfigFiles({
    configDir,
    coeffDir,
    statefilePath: statefile,
    backupDir: path.join(root, "data", "backups"),
    layoutDir: path.join(root, "data", "layout"),
    now,
  });

/** La config di esempio con i file FIR puntati dentro coeffDir (come li restituisce CamillaDSP). */
function withLocalCoeffs(): Record<string, any> {
  const config = structuredClone(sampleConfig) as Record<string, any>;
  for (const filter of Object.values<any>(config.filters)) {
    if (filter.type === "Conv") {
      const base = String(filter.parameters.filename).split(/[\\/]/).pop()!;
      filter.parameters.filename = LONG + path.join(coeffDir, base);
    }
  }
  return config;
}

describe("nomi e percorsi", () => {
  it("accetta solo .yml/.yaml senza separatori né ..", () => {
    expect(sanitizeConfigName("  Linear Phase.yml ")).toBe("Linear Phase.yml");
    expect(sanitizeConfigName("a.YAML")).toBe("a.YAML");
    const bad = ["a.txt", "../a.yml", "a/b.yml", "a\\b.yml", "..", "a..b.yml", "C:\\a.yml", "", "nul.yml", "a.yml.", "a?.yml", 5, null];
    for (const name of bad) {
      expect(() => sanitizeConfigName(name), String(name)).toThrow(FileError);
    }
  });

  it("i coefficienti hanno un elenco di estensioni ammesse", () => {
    expect(sanitizeCoeffName("L.wav")).toBe("L.wav");
    expect(() => sanitizeCoeffName("evil.exe")).toThrow(FileError);
    expect(() => sanitizeCoeffName("../L.wav")).toThrow(FileError);
  });

  it("resolveIn resta dentro la cartella", () => {
    expect(resolveIn(configDir, "a.yml")).toBe(path.join(configDir, "a.yml"));
    expect(() => resolveIn(configDir, "../a.yml")).toThrow(FileError);
    expect(() => resolveIn(configDir, path.join(root, "x.yml"))).toThrow(FileError);
    expect(() => resolveIn(configDir, "sub/a.yml")).toThrow(FileError);
  });
});

describe("percorsi dei coefficienti", () => {
  it("rende relativi i file in coeff_dir e toglie il prefisso lungo", () => {
    const out = relativizeCoeffPaths(withLocalCoeffs(), configDir, coeffDir);
    expect(out.filters.Left_fir.parameters.filename).toBe("../coeffs/left.wav");
  });

  it("fuori da coeff_dir toglie solo il prefisso; i relativi restano", () => {
    const outside = path.join(root, "altro", "x.wav");
    const config = {
      devices: {},
      filters: {
        a: { type: "Conv", parameters: { type: "Wav", filename: LONG + outside } },
        b: { type: "Conv", parameters: { type: "Wav", filename: "../coeffs/y.wav" } },
        c: { type: "Conv", parameters: { type: "Values", values: [1] } },
      },
    };
    const out = relativizeCoeffPaths(config, configDir, coeffDir);
    expect(out.filters.a.parameters.filename).toBe(outside);
    expect(out.filters.b.parameters.filename).toBe("../coeffs/y.wav");
    expect(config.filters.a.parameters.filename.startsWith(LONG)).toBe(true); // l'originale non cambia
  });
});

describe("YAML", () => {
  it("round-trip della config di esempio: stessa forma canonica, nessun null negli oggetti", () => {
    const config = withLocalCoeffs();
    const yaml = configToYaml(config, configDir, coeffDir);
    const back = parse(yaml);
    // canonical ignora i null: uguale all'originale tranne i percorsi, resi relativi
    expect(canonical(back)).toBe(canonical(relativizeCoeffPaths(config, configDir, coeffDir)));
    expect(yaml).not.toMatch(/: null/);
    expect(Object.keys(back).slice(0, 2)).toEqual(["devices", "filters"]);
    expect(Object.keys(back).at(-1)).toBe("pipeline");
    expect(yaml.indexOf("samplerate")).toBeLessThan(yaml.indexOf("capture:"));
  });

  it("tiene i null negli array (etichette dei canali) e mette type per primo", () => {
    const yaml = configToYaml(
      {
        title: "t",
        devices: { samplerate: 48000, capture: { type: "Wasapi", channels: 2, labels: ["L", null] } },
        filters: { g: { parameters: { gain: 1 }, type: "Gain" } },
      },
      configDir,
      coeffDir,
    );
    expect(parse(yaml).devices.capture.labels).toEqual(["L", null]);
    expect(yaml.indexOf("type: Gain")).toBeLessThan(yaml.indexOf("parameters"));
    expect(yaml.startsWith("title: t")).toBe(true);
  });

  it("rifiuta config senza devices", () => {
    expect(() => configToYaml({}, configDir, coeffDir)).toThrow(FileError);
    expect(() => configToYaml([], configDir, coeffDir)).toThrow(FileError);
  });
});

describe("backup", () => {
  it("ogni sovrascrittura salva una copia e ne restano al massimo 20", () => {
    const files = service(() => 1_700_000_000_000); // stesso istante: i nomi non devono collidere
    files.saveConfig("a.yml", { devices: { samplerate: 1 } }, false);
    for (let i = 0; i < BACKUPS_PER_FILE + 7; i++) {
      files.saveConfig("a.yml", { devices: { samplerate: 100 + i } }, true);
    }
    const backups = files.listBackups("a.yml");
    expect(backups).toHaveLength(BACKUPS_PER_FILE);
    // il più recente è la versione scritta subito prima dell'ultima
    const latest = readFileSync(path.join(root, "data", "backups", backups[0].file), "utf8");
    expect(parse(latest).devices.samplerate).toBe(100 + BACKUPS_PER_FILE + 5);
    expect(files.listBackups("b.yml")).toHaveLength(0);
  });

  it("rinomina ed elimina fanno il backup; il ripristino copia sopra il file", () => {
    const files = service();
    files.saveConfig("a.yml", { devices: { samplerate: 1 } }, false);
    files.renameConfig("a.yml", "b.yml");
    expect(existsSync(path.join(configDir, "a.yml"))).toBe(false);
    files.deleteConfig("b.yml");
    expect(existsSync(path.join(configDir, "b.yml"))).toBe(false);
    const [bk] = files.listBackups("b.yml");
    expect(bk).toBeDefined();
    files.restoreBackup(bk.file);
    expect(parse(readFileSync(path.join(configDir, "b.yml"), "utf8")).devices.samplerate).toBe(1);
    expect(() => files.restoreBackup("../x.yml")).toThrow(FileError);
    expect(() => files.restoreBackup("x.yml.20260101-000000-000.yml")).toThrow(/non trovato/);
  });
});

describe("layout della Pipeline", () => {
  it("rinomina, duplica ed elimina seguono la config", () => {
    const files = service();
    const layout = (n: string) => path.join(root, "data", "layout", `${n}.json`);
    mkdirSync(path.join(root, "data", "layout"), { recursive: true });
    files.saveConfig("a.yml", { devices: {} }, false);
    writeFileSync(layout("a.yml"), '{"nodes":{}}');
    files.duplicateConfig("a.yml", "c.yml");
    expect(existsSync(layout("c.yml"))).toBe(true);
    files.renameConfig("a.yml", "b.yml");
    expect(existsSync(layout("a.yml"))).toBe(false);
    expect(readFileSync(layout("b.yml"), "utf8")).toBe('{"nodes":{}}');
    files.deleteConfig("b.yml");
    expect(existsSync(layout("b.yml"))).toBe(false);
    expect(existsSync(layout("c.yml"))).toBe(true);
  });
});

describe("config attiva", () => {
  it("un file con lo stesso nome ma in un'altra cartella non è la config attiva", () => {
    const files = service();
    files.saveConfig("a.yml", { devices: {} }, false);
    const elsewhere = path.join(root, "altrove", "a.yml");
    writeFileSync(statefile, `config_path: ${elsewhere}
`);
    expect(files.listConfigs()[0].active).toBe(false);
    expect(files.listConfigs(elsewhere)[0].active).toBe(false);
    files.deleteConfig("a.yml");
  });

  it("si riconosce dallo statefile o dal percorso del client; non si elimina né rinomina", () => {
    const files = service();
    files.saveConfig("a.yml", { devices: {} }, false);
    files.saveConfig("b.yml", { devices: {} }, false);
    writeFileSync(statefile, `config_path: ${LONG}${path.join(configDir, "a.yml")}\n`);
    expect(files.listConfigs().map((c) => [c.name, c.active])).toEqual([
      ["a.yml", true],
      ["b.yml", false],
    ]);
    expect(() => files.deleteConfig("a.yml")).toThrow(/attiva/);
    expect(() => files.renameConfig("a.yml", "z.yml")).toThrow(/attiva/);
    const fromClient = LONG + path.join(configDir, "b.yml");
    expect(files.listConfigs(fromClient).find((c) => c.name === "b.yml")?.active).toBe(true);
    expect(() => files.deleteConfig("b.yml", fromClient)).toThrow(/attiva/);
    files.deleteConfig("b.yml");
    expect(existsSync(path.join(configDir, "b.yml"))).toBe(false);
  });
});

describe("rotte REST", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    const settings = { ...DEFAULT_SETTINGS, config_dir: configDir, coeff_dir: coeffDir, statefile_path: statefile };
    app = await buildApp({ loaded: { settings, source: "defaults", file: null }, rootDir: root, logger: false });
  const rawInject = app.inject.bind(app) as (o: any) => any;
  (app as any).inject = (o: any) => rawInject({ ...(typeof o === "string" ? { url: o } : o), headers: { host: "127.0.0.1:5010", ...(o?.headers ?? {}) } });
    await app.ready();
  });
  afterEach(() => app.close());

  const host = { host: "127.0.0.1:5010" };

  it("salva, elenca, legge, duplica, rinomina, scarica ed elimina", async () => {
    const config = { ...withLocalCoeffs(), title: "Prova", description: "d" };
    let res = await app.inject({ method: "PUT", url: "/api/configs/x.yml", headers: host, payload: { config } });
    expect(res.statusCode).toBe(200);
    expect(readFileSync(path.join(configDir, "x.yml"), "utf8")).toContain("../coeffs/left.wav");

    res = await app.inject({ method: "PUT", url: "/api/configs/x.yml", headers: host, payload: { config } });
    expect(res.statusCode).toBe(409);
    res = await app.inject({ method: "PUT", url: "/api/configs/x.yml", headers: host, payload: { config, overwrite: true } });
    expect(res.statusCode).toBe(200);
    expect(readdirSync(path.join(root, "data", "backups"))).toHaveLength(1);

    res = await app.inject({ method: "GET", url: "/api/configs" });
    expect(res.json().configs).toMatchObject([
      { name: "x.yml", title: "Prova", description: "d", active: false, valid: true },
    ]);

    res = await app.inject({ method: "GET", url: "/api/configs/x.yml" });
    expect(res.json().config.title).toBe("Prova");
    expect(res.json().yaml).toContain("title: Prova");

    res = await app.inject({ method: "POST", url: "/api/configs/x.yml/duplicate", headers: host, payload: { to: "y.yml" } });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "POST", url: "/api/configs/x.yml/duplicate", headers: host, payload: { to: "y.yml" } });
    expect(res.statusCode).toBe(409);
    res = await app.inject({ method: "POST", url: "/api/configs/y.yml/rename", headers: host, payload: { to: "z.yml" } });
    expect(res.json().name).toBe("z.yml");

    res = await app.inject({ method: "GET", url: "/api/configs/z.yml/download" });
    expect(res.headers["content-disposition"]).toContain('attachment; filename="z.yml"');

    res = await app.inject({ method: "DELETE", url: "/api/configs/z.yml", headers: host });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "GET", url: "/api/backups?name=z.yml" });
    expect(res.json().backups).toHaveLength(1);
    res = await app.inject({ method: "POST", url: `/api/backups/${res.json().backups[0].file}/restore`, headers: host });
    expect(res.json().name).toBe("z.yml");
  });

  it("rifiuta nomi pericolosi, la config attiva e le origin esterne", async () => {
    const config = { devices: {} };
    let res = await app.inject({ method: "PUT", url: "/api/configs/..%2Fevil.yml", headers: host, payload: { config } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "PUT", url: "/api/configs/evil.txt", headers: host, payload: { config } });
    expect(res.statusCode).toBe(400);
    expect(existsSync(path.join(root, "evil.yml"))).toBe(false);

    await app.inject({ method: "PUT", url: "/api/configs/a.yml", headers: host, payload: { config } });
    writeFileSync(statefile, `config_path: ${path.join(configDir, "a.yml")}\n`);
    res = await app.inject({ method: "DELETE", url: "/api/configs/a.yml", headers: host });
    expect(res.statusCode).toBe(409);

    res = await app.inject({
      method: "DELETE",
      url: "/api/configs/a.yml",
      headers: { host: "127.0.0.1:5010", origin: "http://evil.example" },
    });
    expect(res.statusCode).toBe(403);
    expect(existsSync(path.join(configDir, "a.yml"))).toBe(true);
    res = await app.inject({ method: "GET", url: "/api/configs/nonesiste.yml" });
    expect(res.statusCode).toBe(404);
  });

  it("carica ed elimina coefficienti (corpo grezzo)", async () => {
    const data = Buffer.from("RIFFxxxxWAVE");
    const headers = { ...host, "content-type": "application/octet-stream" };
    let res = await app.inject({ method: "POST", url: "/api/coeffs?name=f.wav", headers, payload: data });
    expect(res.statusCode).toBe(200);
    expect(readFileSync(path.join(coeffDir, "f.wav"))).toEqual(data);
    res = await app.inject({ method: "POST", url: "/api/coeffs?name=f.wav", headers, payload: data });
    expect(res.statusCode).toBe(409);
    res = await app.inject({ method: "POST", url: "/api/coeffs?name=f.wav&overwrite=1", headers, payload: data });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ method: "POST", url: "/api/coeffs?name=..%2Fx.wav", headers, payload: data });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: "GET", url: "/api/coeffs" });
    expect(res.json().files).toMatchObject([{ name: "f.wav", size: data.length }]);
    res = await app.inject({ method: "DELETE", url: "/api/coeffs/f.wav", headers: host });
    expect(res.statusCode).toBe(200);
    expect(existsSync(path.join(coeffDir, "f.wav"))).toBe(false);
  });
});
