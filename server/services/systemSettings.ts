/**
 * Chiavi di studio.yml usate dalla sezione "Sistema": sincronizzazione del volume
 * di sistema e gestione del processo CamillaDSP. Tenute qui per non appesantire settings.ts.
 */
import { defaultCamillaDir, defaultCamillaExe } from "./platformDefaults.ts";

export const VOLUME_TARGETS = ["main", "aux1", "aux2", "aux3", "aux4"] as const;
export type VolumeTarget = (typeof VOLUME_TARGETS)[number];

/** Limiti del range: come i fader di CamillaDSP (-80…+10 dB). */
export const DB_FLOOR = -80;
export const DB_CEILING = 10;

export interface VolumeSyncSettings {
  enabled: boolean;
  /** dB inviati a CamillaDSP con il volume di Windows appena sopra lo 0%. */
  db_min: number;
  /** dB inviati con il volume di Windows al 100%. */
  db_max: number;
  target: VolumeTarget;
  /** Con il sync acceso, il fader resta muto finché il volume di Windows non è stato inviato. */
  mute_until_synced: boolean;
  /** Anche il verso opposto: muovere il fader di Studio cambia il volume/mute di Windows. */
  bidirectional: boolean;
}

export interface CamillaProcessSettings {
  /** true: è Studio ad avviare camilladsp.exe (nascosto) e a riavviarlo se cade. */
  manage: boolean;
  exe: string;
  args: string[];
}

export const DEFAULT_VOLUME_SYNC: VolumeSyncSettings = {
  enabled: false,
  db_min: -60,
  db_max: 0,
  target: "main",
  mute_until_synced: true,
  bidirectional: true,
};

/** Processo CamillaDSP predefinito per il sistema indicato (percorsi da platformDefaults.ts). */
export function camillaProcessDefaults(
  platform: NodeJS.Platform = process.platform,
  home?: string,
): CamillaProcessSettings {
  const dir = defaultCamillaDir(platform, home);
  return {
    manage: false,
    exe: defaultCamillaExe(platform, home),
    args: ["-p", "1234", "-a", "127.0.0.1", "-s", `${dir}/statefile.yml`, `${dir}/configs/config.yml`],
  };
}

export const DEFAULT_CAMILLA_PROCESS: CamillaProcessSettings = camillaProcessDefaults();

type Fail = (message: string) => never;

function asMap(value: unknown, key: string, fail: Fail): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    return fail(`"${key}" deve essere una mappa chiave: valore`);
  }
  return value as Record<string, unknown>;
}

/** Messaggio di errore se il range non è valido, altrimenti null. */
export function rangeError(dbMin: unknown, dbMax: unknown): string | null {
  for (const [name, value] of [
    ["db_min", dbMin],
    ["db_max", dbMax],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < DB_FLOOR || value > DB_CEILING) {
      return `"${name}" deve essere un numero tra ${DB_FLOOR} e ${DB_CEILING} dB`;
    }
  }
  if ((dbMin as number) >= (dbMax as number)) return `"db_min" deve essere minore di "db_max"`;
  return null;
}

export function parseVolumeSync(value: unknown, fail: Fail): VolumeSyncSettings {
  const input = asMap(value, "volume_sync", fail);
  const result = { ...DEFAULT_VOLUME_SYNC };
  if (!input) return result;
  if (input.enabled !== undefined && input.enabled !== null) {
    if (typeof input.enabled !== "boolean") fail(`"volume_sync.enabled" deve essere true o false`);
    result.enabled = input.enabled as boolean;
  }
  if (input.mute_until_synced !== undefined && input.mute_until_synced !== null) {
    if (typeof input.mute_until_synced !== "boolean") {
      fail(`"volume_sync.mute_until_synced" deve essere true o false`);
    }
    result.mute_until_synced = input.mute_until_synced as boolean;
  }
  if (input.bidirectional !== undefined && input.bidirectional !== null) {
    if (typeof input.bidirectional !== "boolean") fail(`"volume_sync.bidirectional" deve essere true o false`);
    result.bidirectional = input.bidirectional as boolean;
  }
  if (input.db_min !== undefined && input.db_min !== null) result.db_min = input.db_min as number;
  if (input.db_max !== undefined && input.db_max !== null) result.db_max = input.db_max as number;
  const error = rangeError(result.db_min, result.db_max);
  if (error) fail(`volume_sync: ${error}`);
  if (input.target !== undefined && input.target !== null) {
    const target = typeof input.target === "string" ? input.target.toLowerCase() : "";
    if (!(VOLUME_TARGETS as readonly string[]).includes(target)) {
      fail(`"volume_sync.target" deve essere uno tra: ${VOLUME_TARGETS.join(", ")}`);
    }
    result.target = target as VolumeTarget;
  }
  return result;
}

export function parseCamillaProcess(value: unknown, fail: Fail): CamillaProcessSettings {
  const input = asMap(value, "camilladsp", fail);
  const result: CamillaProcessSettings = {
    ...DEFAULT_CAMILLA_PROCESS,
    args: [...DEFAULT_CAMILLA_PROCESS.args],
  };
  if (!input) return result;
  if (input.manage !== undefined && input.manage !== null) {
    if (typeof input.manage !== "boolean") fail(`"camilladsp.manage" deve essere true o false`);
    result.manage = input.manage as boolean;
  }
  if (input.exe !== undefined && input.exe !== null) {
    if (typeof input.exe !== "string" || input.exe.trim() === "") {
      fail(`"camilladsp.exe" deve essere il percorso di camilladsp.exe`);
    }
    result.exe = input.exe as string;
  }
  if (input.args !== undefined && input.args !== null) {
    if (!Array.isArray(input.args)) fail(`"camilladsp.args" deve essere un elenco`);
    result.args = (input.args as unknown[]).map((arg) => {
      if (typeof arg !== "string" && typeof arg !== "number") {
        fail(`"camilladsp.args" può contenere solo testi e numeri`);
      }
      return String(arg);
    });
  }
  return result;
}
