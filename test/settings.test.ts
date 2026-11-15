import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  SettingsError,
  camillaUrl,
  loadSettings,
  parseSettings,
  publicSettings,
} from "../server/settings.ts";

let dir: string;
let warnings: string[];
const warn = (message: string) => warnings.push(message);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-"));
  warnings = [];
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("loadSettings", () => {
  it("legge studio.yml quando c'è", () => {
    writeFileSync(path.join(dir, "studio.yml"), 'camilla_port: 4321\nport: 6000\nconfig_dir: "D:/dsp"\n');
    writeFileSync(path.join(dir, "studio.example.yml"), "port: 5010\n");
    const loaded = loadSettings(dir, warn);
    expect(loaded.source).toBe("studio.yml");
    expect(loaded.settings.camilla_port).toBe(4321);
    expect(loaded.settings.port).toBe(6000);
    expect(loaded.settings.config_dir).toBe("D:/dsp");
    // le chiavi mancanti prendono il valore predefinito
    expect(loaded.settings.bind_address).toBe("127.0.0.1");
    expect(warnings).toEqual([]);
  });

  it("ripiega su studio.example.yml con un avviso", () => {
    writeFileSync(path.join(dir, "studio.example.yml"), "port: 5011\n");
    const loaded = loadSettings(dir, warn);
    expect(loaded.source).toBe("studio.example.yml");
    expect(loaded.settings.port).toBe(5011);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/studio\.yml non trovato/);
  });

  it("senza nessun file usa i valori predefiniti", () => {
    const loaded = loadSettings(dir, warn);
    expect(loaded.source).toBe("defaults");
    expect(loaded.file).toBeNull();
    expect(loaded.settings).toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
  });

  it("il file di esempio del repository è valido", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const loaded = loadSettings(root, () => {});
    expect(loaded.settings.camilla_port).toBeGreaterThan(0);
    expect(loaded.settings.port).toBeGreaterThan(0);
  });
});

describe("parseSettings", () => {
  it("un file vuoto equivale ai valori predefiniti", () => {
    expect(parseSettings("# solo commenti\n")).toEqual(DEFAULT_SETTINGS);
  });

  it("rifiuta porte non valide", () => {
    expect(() => parseSettings("port: 70000")).toThrow(SettingsError);
    expect(() => parseSettings('camilla_port: "1234"')).toThrow(/camilla_port/);
  });

  it("rifiuta stringhe vuote e YAML malformato", () => {
    expect(() => parseSettings('config_dir: ""')).toThrow(/config_dir/);
    expect(() => parseSettings("- a\n- b")).toThrow(SettingsError);
    expect(() => parseSettings("port: [1, 2")).toThrow(/YAML non valido/);
  });
});

describe("derivati", () => {
  it("publicSettings non espone i percorsi su disco", () => {
    const shown = publicSettings({ settings: DEFAULT_SETTINGS, source: "studio.yml", file: "x" });
    expect(shown).toEqual({
      camilla_host: "127.0.0.1",
      camilla_port: 1234,
      bind_address: "127.0.0.1",
      port: 5010,
      source: "studio.yml",
    });
  });

  it("camillaUrl gestisce anche gli indirizzi IPv6", () => {
    expect(camillaUrl(DEFAULT_SETTINGS)).toBe("ws://127.0.0.1:1234");
    expect(camillaUrl({ ...DEFAULT_SETTINGS, camilla_host: "::1" })).toBe("ws://[::1]:1234");
  });
});
