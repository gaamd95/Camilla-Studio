import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import {
  DEFAULT_CAMILLA_PROCESS,
  DEFAULT_VOLUME_SYNC,
  parseCamillaProcess,
  parseVolumeSync,
} from "./services/systemSettings.ts";
import type { CamillaProcessSettings, VolumeSyncSettings } from "./services/systemSettings.ts";
import { defaultCamillaDir } from "./services/platformDefaults.ts";

export interface StudioSettings {
  camilla_host: string;
  camilla_port: number;
  bind_address: string;
  port: number;
  config_dir: string;
  coeff_dir: string;
  statefile_path: string;
  log_file: string;
  volume_sync: VolumeSyncSettings;
  camilladsp: CamillaProcessSettings;
}

export type SettingsSource = "studio.yml" | "studio.example.yml" | "defaults";

export interface LoadedSettings {
  settings: StudioSettings;
  source: SettingsSource;
  /** Percorso del file letto, null se si usano i valori predefiniti. */
  file: string | null;
}

const CAMILLA_DIR = defaultCamillaDir();

/** Valori predefiniti; le cartelle dipendono dal sistema (vedi defaultCamillaDir). */
export const DEFAULT_SETTINGS: StudioSettings = {
  camilla_host: "127.0.0.1",
  camilla_port: 1234,
  bind_address: "127.0.0.1",
  port: 5010,
  config_dir: `${CAMILLA_DIR}/configs`,
  coeff_dir: `${CAMILLA_DIR}/coeffs`,
  statefile_path: `${CAMILLA_DIR}/statefile.yml`,
  log_file: `${CAMILLA_DIR}/camilladsp.log`,
  volume_sync: DEFAULT_VOLUME_SYNC,
  camilladsp: DEFAULT_CAMILLA_PROCESS,
};

const STRING_KEYS = [
  "camilla_host",
  "bind_address",
  "config_dir",
  "coeff_dir",
  "statefile_path",
  "log_file",
] as const;
const PORT_KEYS = ["camilla_port", "port"] as const;

export class SettingsError extends Error {}

/** Convalida il contenuto di studio.yml e lo completa con i valori predefiniti. */
export function parseSettings(text: string, fileLabel = "studio.yml"): StudioSettings {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new SettingsError(`${fileLabel}: YAML non valido: ${(err as Error).message}`);
  }
  if (raw === null || raw === undefined) return { ...DEFAULT_SETTINGS };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new SettingsError(`${fileLabel}: deve contenere una mappa chiave: valore`);
  }
  const input = raw as Record<string, unknown>;
  const settings: StudioSettings = { ...DEFAULT_SETTINGS };

  for (const key of STRING_KEYS) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw new SettingsError(`${fileLabel}: "${key}" deve essere una stringa non vuota`);
    }
    settings[key] = value;
  }
  for (const key of PORT_KEYS) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) {
      throw new SettingsError(`${fileLabel}: "${key}" deve essere una porta tra 1 e 65535`);
    }
    settings[key] = value;
  }
  const fail = (message: string): never => {
    throw new SettingsError(`${fileLabel}: ${message}`);
  };
  settings.volume_sync = parseVolumeSync(input.volume_sync, fail);
  settings.camilladsp = parseCamillaProcess(input.camilladsp, fail);
  return settings;
}

/**
 * Carica studio.yml dalla cartella indicata. Se manca usa studio.example.yml
 * (con un avviso), e se manca anche quello i valori predefiniti.
 */
const EXAMPLE_DIR = "C:/camilladsp";

/**
 * studio.example.yml ha i percorsi di Windows (C:/camilladsp). Quando lo si usa al posto di
 * studio.yml su Linux o macOS, li si porta nella cartella predefinita del sistema (~/camilladsp).
 */
export function localizeExamplePaths(
  settings: StudioSettings,
  platform: NodeJS.Platform = process.platform,
  home?: string,
): StudioSettings {
  if (platform === "win32") return settings;
  const dir = defaultCamillaDir(platform, home);
  const fix = (value: string) => {
    if (value !== EXAMPLE_DIR && !value.startsWith(`${EXAMPLE_DIR}/`)) return value;
    return (dir + value.slice(EXAMPLE_DIR.length)).replace(/\/camilladsp\.exe$/, "/camilladsp");
  };
  return {
    ...settings,
    config_dir: fix(settings.config_dir),
    coeff_dir: fix(settings.coeff_dir),
    statefile_path: fix(settings.statefile_path),
    log_file: fix(settings.log_file),
    camilladsp: { ...settings.camilladsp, exe: fix(settings.camilladsp.exe), args: settings.camilladsp.args.map(fix) },
  };
}

export function loadSettings(
  rootDir: string,
  warn: (message: string) => void = console.warn,
): LoadedSettings {
  const own = path.join(rootDir, "studio.yml");
  if (existsSync(own)) {
    return {
      settings: parseSettings(readFileSync(own, "utf8"), "studio.yml"),
      source: "studio.yml",
      file: own,
    };
  }
  const example = path.join(rootDir, "studio.example.yml");
  if (existsSync(example)) {
    warn(
      "studio.yml non trovato: uso studio.example.yml. " +
        "Copia studio.example.yml in studio.yml e adatta i percorsi alla tua macchina.",
    );
    return {
      settings: localizeExamplePaths(parseSettings(readFileSync(example, "utf8"), "studio.example.yml")),
      source: "studio.example.yml",
      file: example,
    };
  }
  warn("studio.yml e studio.example.yml non trovati: uso i valori predefiniti.");
  return { settings: { ...DEFAULT_SETTINGS }, source: "defaults", file: null };
}

/** Sottoinsieme delle impostazioni che il browser può conoscere (niente percorsi su disco). */
export function publicSettings(loaded: LoadedSettings) {
  const { camilla_host, camilla_port, bind_address, port } = loaded.settings;
  return { camilla_host, camilla_port, bind_address, port, source: loaded.source };
}

export function camillaUrl(settings: StudioSettings): string {
  const host = settings.camilla_host.includes(":")
    ? `[${settings.camilla_host}]`
    : settings.camilla_host;
  return `ws://${host}:${settings.camilla_port}`;
}
