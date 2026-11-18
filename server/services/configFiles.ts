// Camilla Studio - gestione dei file di configurazione e dei coefficienti.
//
// Tutto confinato in config_dir / coeff_dir. Prima di sovrascrivere, rinominare
// o eliminare una config se ne salva una copia in data/backups (ultime 20 per file).

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isMap, parse, parseDocument, stringify } from "yaml";

export class FileError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(message: string, status: 400 | 404 | 409 = 400) {
    super(message);
    this.status = status;
  }
}

export const BACKUPS_PER_FILE = 20;
const CONFIG_EXT = /\.ya?ml$/i;
const COEFF_EXT = /\.(wav|raw|txt|dat|csv|pcm|f32|f64|s16|s24|s32)$/i;
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARS = /[\\/:*?"<>|\u0000-\u001f]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BACKUP_RE = /^(.+)\.(\d{8}-\d{6}-\d{3})\.yml$/;
/** Config senza estensione (come le salva CamillaGUI) più grandi di così non vengono nemmeno lette. */
export const MAX_EXTENSIONLESS_BYTES = 1024 * 1024;
/** Tipi di dispositivo che si possono impostare a CamillaDSP spento (hanno un dispositivo di sistema). */
export const OFFLINE_DEVICE_TYPES = ["Alsa", "Asio", "CoreAudio", "Jack", "Pulse", "Wasapi"] as const;
/** Chiavi di capture/playback che restano quando si cambia tipo di dispositivo a CamillaDSP spento. */
const KEEP_ON_TYPE_CHANGE = new Set(["type", "channels", "format", "labels", "device"]);

// ---------------------------------------------------------------------------
// Nomi e percorsi
// ---------------------------------------------------------------------------

function sanitizeBase(raw: unknown): string {
  if (typeof raw !== "string") throw new FileError("nome mancante");
  const name = raw.trim();
  if (name === "" || name.length > 120) throw new FileError("nome non valido (da 1 a 120 caratteri)");
  if (FORBIDDEN_CHARS.test(name)) throw new FileError('il nome non può contenere / \\ : * ? " < > |');
  if (name.includes("..") || name === ".") throw new FileError('il nome non può contenere ".."');
  if (/[. ]$/.test(name)) throw new FileError("il nome non può finire con un punto o uno spazio");
  if (RESERVED.test(name)) throw new FileError("nome riservato di Windows");
  return name;
}

/** Nome di un file di config: solo .yml / .yaml, nessun separatore di percorso. */
export function sanitizeConfigName(raw: unknown): string {
  const name = sanitizeBase(raw);
  if (!CONFIG_EXT.test(name)) throw new FileError("il file deve avere estensione .yml o .yaml");
  return name;
}

/** Nome senza estensione e non nascosto: può essere una config salvata da CamillaGUI. */
export function isExtensionlessName(name: string): boolean {
  return path.extname(name) === "" && !name.startsWith(".");
}

export function sanitizeCoeffName(raw: unknown): string {
  const name = sanitizeBase(raw);
  if (!COEFF_EXT.test(name)) {
    throw new FileError("estensione non ammessa (wav, raw, txt, dat, csv, pcm, f32, f64, s16, s24, s32)");
  }
  return name;
}

const same = (a: string, b: string) =>
  process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Percorso di `name` dentro `dir`; rifiuta tutto ciò che esce dalla cartella. */
export function resolveIn(dir: string, name: string): string {
  const root = path.resolve(dir);
  const full = path.resolve(root, name);
  if (!same(path.dirname(full), root)) throw new FileError("percorso fuori dalla cartella consentita");
  return full;
}

/** Toglie il prefisso `\\?\` dei percorsi lunghi di Windows. */
export function stripLongPrefix(p: string): string {
  return p.startsWith("\\\\?\\") ? p.slice(4) : p;
}

// ---------------------------------------------------------------------------
// Config -> YAML
// ---------------------------------------------------------------------------

const ROOT_ORDER = ["title", "description", "devices", "filters", "mixers", "processors", "pipeline"];
const DEVICES_ORDER = [
  "samplerate",
  "chunksize",
  "queuelimit",
  "capture_samplerate",
  "enable_rate_adjust",
  "target_level",
  "adjust_period",
  "resampler",
  "capture",
  "playback",
];
const HEAD_KEYS = ["type", "name", "description"];

function orderKeys(keys: string[], priority: string[]): string[] {
  const first = priority.filter((k) => keys.includes(k));
  return [...first, ...keys.filter((k) => !first.includes(k))];
}

/** Toglie i null degli oggetti (per CamillaDSP "assente" = predefinito) e dà un ordine leggibile alle chiavi. */
function tidy(value: unknown, priority: string[] | null): unknown {
  if (Array.isArray(value)) return value.map((v) => tidy(v, null) ?? null); // gli array tengono i null (etichette)
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of orderKeys(Object.keys(record), priority ?? HEAD_KEYS)) {
      const child = tidy(record[key], key === "devices" ? DEVICES_ORDER : null);
      if (child !== null && child !== undefined) out[key] = child;
    }
    return out;
  }
  return value;
}

/**
 * Percorsi dei coefficienti (Conv Wav/Raw/Values): senza `\\?\`, e relativi alla
 * cartella delle config quando il file sta in coeff_dir (es. ../coeffs/x.wav).
 */
export function relativizeCoeffPaths<T>(config: T, configDir: string, coeffDir: string): T {
  const copy = structuredClone(config) as Record<string, unknown>;
  const filters = copy.filters as
    | Record<string, { type?: string; parameters?: Record<string, unknown> }>
    | null
    | undefined;
  if (!filters || typeof filters !== "object") return copy as T;
  const coeffRoot = path.resolve(coeffDir);
  for (const filter of Object.values(filters)) {
    const parameters = filter?.type === "Conv" ? filter.parameters : undefined;
    const file = parameters?.filename;
    if (typeof file !== "string") continue;
    const clean = stripLongPrefix(file);
    parameters!.filename = clean;
    if (!path.isAbsolute(clean)) continue;
    const full = path.resolve(clean);
    const inside = path.relative(coeffRoot, full);
    if (inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside)) {
      parameters!.filename = path.relative(path.resolve(configDir), full).split(path.sep).join("/");
    }
  }
  return copy as T;
}

export function configToYaml(config: unknown, configDir: string, coeffDir: string): string {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    throw new FileError("la configurazione deve essere un oggetto");
  }
  if (!(config as Record<string, unknown>).devices) throw new FileError('manca la sezione "devices"');
  const prepared = tidy(relativizeCoeffPaths(config, configDir, coeffDir), ROOT_ORDER);
  return stringify(prepared, { lineWidth: 0 });
}

// ---------------------------------------------------------------------------
// Servizio
// ---------------------------------------------------------------------------

export interface FileInfo {
  name: string;
  size: number;
  mtime: number;
}

export interface ConfigInfo extends FileInfo {
  title: string | null;
  description: string | null;
  valid: boolean;
  active: boolean;
  /** File senza estensione che contiene una config di CamillaDSP (salvata da CamillaGUI). */
  extensionless: boolean;
}

/** Dispositivo da impostare a CamillaDSP spento: tipo e nome (null = predefinito di sistema). */
export interface OfflineDevicePatch {
  type: string;
  device: string | null;
}

export interface OfflineDevicesPatch {
  capture?: OfflineDevicePatch;
  playback?: OfflineDevicePatch;
}

/** Lato capture/playback di una config, per il modulo dei dispositivi a CamillaDSP spento. */
export interface DeviceSummary {
  type: string | null;
  device: string | null;
  channels: number | null;
  format: string | null;
}

export interface BackupInfo {
  file: string;
  name: string;
  at: number;
  size: number;
}

export interface ConfigFilesOptions {
  configDir: string;
  coeffDir: string;
  statefilePath: string;
  backupDir: string;
  /** Cartella dei layout della Pipeline (data/layout): seguono rinomina, copia ed eliminazione della config. */
  layoutDir?: string;
  now?: () => number;
}

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
  );
}

function stampToMs(s: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})$/.exec(s)!;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]).getTime();
}

const textOrNull = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);

/**
 * Contenuto di un file se è una config di CamillaDSP: testo (niente byte nulli) che si legge
 * come mappa YAML con la chiave `devices`. Altrimenti null.
 */
export function readCamillaConfig(full: string): Record<string, unknown> | null {
  try {
    const data = readFileSync(full);
    if (data.subarray(0, 8192).includes(0)) return null;
    const parsed: unknown = parse(data.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const devices = (parsed as Record<string, unknown>).devices;
    if (!devices || typeof devices !== "object" || Array.isArray(devices)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function validateDevicePatch(p: unknown): asserts p is OfflineDevicePatch {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new FileError("dispositivo non valido");
  const { type, device } = p as Record<string, unknown>;
  if (typeof type !== "string" || !(OFFLINE_DEVICE_TYPES as readonly string[]).includes(type)) {
    throw new FileError(`tipo di dispositivo non ammesso: ${String(type)}`);
  }
  if (device !== null && (typeof device !== "string" || device.trim() === "" || device.length > 500 || CONTROL_CHARS.test(device))) {
    throw new FileError("nome del dispositivo non valido");
  }
}

export class ConfigFiles {
  private readonly o: ConfigFilesOptions;
  constructor(options: ConfigFilesOptions) {
    this.o = options;
  }

  private now = () => (this.o.now ?? Date.now)();

  // ---- config attiva ----

  statefileConfigPath(): string | null {
    try {
      const state = parse(readFileSync(this.o.statefilePath, "utf8")) as { config_path?: unknown } | null;
      return typeof state?.config_path === "string" ? state.config_path : null;
    } catch {
      return null;
    }
  }

  /** `extra`: il percorso che CamillaDSP dichiara via GetConfigFilePath (lo passa il client). */
  isActive(name: string, extra?: string | null): boolean {
    const full = resolveIn(this.o.configDir, name);
    return [this.statefileConfigPath(), extra ?? null].some((p) => {
      if (!p) return false;
      return same(path.resolve(this.o.configDir, stripLongPrefix(p)), full);
    });
  }

  // ---- config ----

  listConfigs(extraActive?: string | null): ConfigInfo[] {
    if (!existsSync(this.o.configDir)) return [];
    const out: ConfigInfo[] = [];
    for (const entry of readdirSync(this.o.configDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const extensionless = !CONFIG_EXT.test(entry.name);
      if (extensionless && !isExtensionlessName(entry.name)) continue;
      const full = path.join(this.o.configDir, entry.name);
      const st = statSync(full);
      const active = this.isActive(entry.name, extraActive);
      let title: string | null = null;
      let description: string | null = null;
      let valid = true;
      if (extensionless) {
        // senza estensione si mostra solo ciò che è davvero una config di CamillaDSP (o quella attiva)
        const parsed = st.size <= MAX_EXTENSIONLESS_BYTES ? readCamillaConfig(full) : null;
        if (!parsed && !active) continue;
        valid = parsed !== null;
        title = textOrNull(parsed?.title);
        description = textOrNull(parsed?.description);
      } else {
        try {
          const parsed = parse(readFileSync(full, "utf8")) as Record<string, unknown> | null;
          if (parsed === null || typeof parsed !== "object") valid = false;
          else {
            title = textOrNull(parsed.title);
            description = textOrNull(parsed.description);
          }
        } catch {
          valid = false;
        }
      }
      out.push({
        name: entry.name,
        size: st.size,
        mtime: st.mtimeMs,
        title,
        description,
        valid,
        active,
        extensionless,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }));
  }

  /**
   * Nome di una config esistente da leggere: .yml/.yaml, oppure un file senza estensione che
   * contiene una config di CamillaDSP (o che è la config attiva).
   */
  private readableName(name: unknown, extraActive?: string | null): string {
    if (typeof name === "string" && !CONFIG_EXT.test(name.trim())) {
      const clean = sanitizeBase(name);
      if (isExtensionlessName(clean)) {
        const full = resolveIn(this.o.configDir, clean);
        if (!existsSync(full) || !statSync(full).isFile()) throw new FileError("config non trovata", 404);
        const camilla = statSync(full).size <= MAX_EXTENSIONLESS_BYTES && readCamillaConfig(full) !== null;
        if (camilla || this.isActive(clean, extraActive)) return clean;
      }
    }
    return sanitizeConfigName(name);
  }

  readConfig(name: string): { name: string; yaml: string; config: unknown; parse_error: string | null } {
    const clean = this.readableName(name);
    const full = resolveIn(this.o.configDir, clean);
    if (!existsSync(full)) throw new FileError("config non trovata", 404);
    const yaml = readFileSync(full, "utf8");
    try {
      return { name: clean, yaml, config: parse(yaml), parse_error: null };
    } catch (err) {
      return { name: clean, yaml, config: null, parse_error: (err as Error).message };
    }
  }

  readConfigRaw(name: string): Buffer {
    const full = resolveIn(this.o.configDir, this.readableName(name));
    if (!existsSync(full)) throw new FileError("config non trovata", 404);
    return readFileSync(full);
  }

  saveConfig(name: string, config: unknown, overwrite: boolean): ConfigInfo {
    const clean = sanitizeConfigName(name);
    const full = resolveIn(this.o.configDir, clean);
    const yaml = configToYaml(config, this.o.configDir, this.o.coeffDir);
    if (existsSync(full)) {
      if (!overwrite) throw new FileError("esiste già un file con questo nome", 409);
      this.backup(clean);
    }
    mkdirSync(this.o.configDir, { recursive: true });
    this.writeAtomic(full, yaml);
    return this.info(clean);
  }

  duplicateConfig(name: string, to: unknown): ConfigInfo {
    const from = resolveIn(this.o.configDir, sanitizeConfigName(name));
    const target = sanitizeConfigName(to);
    const dest = resolveIn(this.o.configDir, target);
    if (!existsSync(from)) throw new FileError("config non trovata", 404);
    if (existsSync(dest)) throw new FileError("esiste già un file con questo nome", 409);
    copyFileSync(from, dest);
    const layoutFrom = this.layoutFile(name);
    const layoutTo = this.layoutFile(target);
    if (layoutFrom && layoutTo && existsSync(layoutFrom)) copyFileSync(layoutFrom, layoutTo);
    return this.info(target);
  }

  renameConfig(name: string, to: unknown, extraActive?: string | null): ConfigInfo {
    const clean = sanitizeConfigName(name);
    const from = resolveIn(this.o.configDir, clean);
    const target = sanitizeConfigName(to);
    const dest = resolveIn(this.o.configDir, target);
    if (!existsSync(from)) throw new FileError("config non trovata", 404);
    if (this.isActive(clean, extraActive)) throw new FileError("la config attiva non si può rinominare", 409);
    if (existsSync(dest)) throw new FileError("esiste già un file con questo nome", 409);
    this.backup(clean);
    renameSync(from, dest);
    const layoutFrom = this.layoutFile(clean);
    const layoutTo = this.layoutFile(target);
    if (layoutFrom && layoutTo && existsSync(layoutFrom)) renameSync(layoutFrom, layoutTo);
    return this.info(target);
  }

  deleteConfig(name: string, extraActive?: string | null): void {
    const clean = sanitizeConfigName(name);
    const full = resolveIn(this.o.configDir, clean);
    if (!existsSync(full)) throw new FileError("config non trovata", 404);
    if (this.isActive(clean, extraActive)) throw new FileError("la config attiva non si può eliminare", 409);
    this.backup(clean);
    rmSync(full);
    const layout = this.layoutFile(clean);
    if (layout) rmSync(layout, { force: true });
  }

  /**
   * "Rinomina in .yml" per una config salvata senza estensione. Se lo statefile la indicava come
   * config attiva, il suo config_path passa al nuovo nome (il resto dello statefile resta com'è).
   */
  renameToYml(name: string): { config: ConfigInfo; old_path: string; new_path: string; statefile_updated: boolean } {
    const clean = sanitizeBase(name);
    if (!isExtensionlessName(clean)) throw new FileError("il file ha già un'estensione");
    const from = resolveIn(this.o.configDir, clean);
    if (!existsSync(from)) throw new FileError("config non trovata", 404);
    const target = sanitizeConfigName(`${clean}.yml`);
    const dest = resolveIn(this.o.configDir, target);
    if (existsSync(dest)) throw new FileError("esiste già un file con questo nome", 409);
    const wasActive = this.isActive(clean);
    renameSync(from, dest);
    const layoutFrom = this.o.layoutDir ? path.join(this.o.layoutDir, `${clean}.json`) : null;
    const layoutTo = this.layoutFile(target);
    if (layoutFrom && layoutTo && existsSync(layoutFrom) && !existsSync(layoutTo)) renameSync(layoutFrom, layoutTo);
    const statefileUpdated = wasActive && this.replaceStatefileConfigPath(clean, target);
    return { config: this.info(target), old_path: from, new_path: dest, statefile_updated: statefileUpdated };
  }

  /** Nel config_path dello statefile sostituisce il nome del file `from` con `to` (stessa cartella, stesso stile). */
  private replaceStatefileConfigPath(from: string, to: string): boolean {
    let text: string;
    try {
      text = readFileSync(this.o.statefilePath, "utf8");
    } catch {
      return false;
    }
    const doc = parseDocument(text);
    const current = doc.get("config_path");
    if (doc.errors.length > 0 || typeof current !== "string") return false;
    const next = current.endsWith(from)
      ? current.slice(0, current.length - from.length) + to
      : path.join(path.dirname(stripLongPrefix(current)), to);
    doc.set("config_path", next);
    this.writeAtomic(this.o.statefilePath, doc.toString({ lineWidth: 0 }));
    return true;
  }

  /** Lati capture/playback di una config (per il modulo dei dispositivi a CamillaDSP spento). */
  readDevices(name: string): { capture: DeviceSummary; playback: DeviceSummary } {
    const full = resolveIn(this.o.configDir, this.readableName(name, name));
    if (!existsSync(full)) throw new FileError("config non trovata", 404);
    const config = readCamillaConfig(full);
    if (!config) throw new FileError('la config non è leggibile o non ha la sezione "devices"');
    const devices = config.devices as Record<string, unknown>;
    const summary = (side: unknown): DeviceSummary => {
      const s = side && typeof side === "object" && !Array.isArray(side) ? (side as Record<string, unknown>) : {};
      return {
        type: typeof s.type === "string" ? s.type : null,
        device: typeof s.device === "string" ? s.device : null,
        channels: typeof s.channels === "number" ? s.channels : null,
        format: typeof s.format === "string" ? s.format : null,
      };
    };
    return { capture: summary(devices.capture), playback: summary(devices.playback) };
  }

  /**
   * Cambia tipo e nome dei dispositivi di capture/playback direttamente nel file, lasciando
   * intatto il resto del YAML (commenti compresi). Prima di scrivere salva un backup.
   * Cambiando tipo restano solo channels, format, labels e device: le altre opzioni sono del tipo vecchio.
   */
  updateDevices(name: string, patch: OfflineDevicesPatch): { name: string; backup: string | null } {
    const clean = this.readableName(name, name);
    const full = resolveIn(this.o.configDir, clean);
    if (!existsSync(full)) throw new FileError("config non trovata", 404);
    const sides = (["capture", "playback"] as const).filter((side) => patch[side] !== undefined);
    if (sides.length === 0) throw new FileError("nessun dispositivo da cambiare");
    for (const side of sides) validateDevicePatch(patch[side]);

    const doc = parseDocument(readFileSync(full, "utf8"));
    if (doc.errors.length > 0) throw new FileError(`la config non è un YAML valido: ${doc.errors[0].message}`);
    if (!isMap(doc.getIn(["devices"]))) throw new FileError('la config non è leggibile o non ha la sezione "devices"');
    for (const side of sides) {
      const p = patch[side]!;
      const node = doc.getIn(["devices", side]);
      if (!isMap(node)) {
        doc.setIn(["devices", side], doc.createNode({ type: p.type }));
      } else if (node.get("type") !== p.type) {
        for (const item of [...node.items]) {
          const key = item.key && typeof item.key === "object" && "value" in item.key ? String(item.key.value) : String(item.key);
          if (!KEEP_ON_TYPE_CHANGE.has(key)) node.delete(key);
        }
      }
      doc.setIn(["devices", side, "type"], p.type);
      // JACK non ha un dispositivo da scegliere
      if (p.device === null || p.type === "Jack") doc.deleteIn(["devices", side, "device"]);
      else doc.setIn(["devices", side, "device"], p.device);
    }
    const text = doc.toString({ lineWidth: 0 });
    // verifica: il risultato deve restare una config leggibile
    const check = parse(text) as Record<string, unknown> | null;
    if (!check || typeof check !== "object" || !check.devices) throw new FileError('manca la sezione "devices"');
    const before = this.listBackups(clean)[0]?.file ?? null;
    this.backup(clean);
    const after = this.listBackups(clean)[0]?.file ?? null;
    this.writeAtomic(full, text);
    return { name: clean, backup: after !== before ? after : null };
  }

  /** Percorso del layout di una config (stesso nome pulito usato da /api/layout). */
  private layoutFile(name: string): string | null {
    return this.o.layoutDir ? path.join(this.o.layoutDir, `${sanitizeConfigName(name)}.json`) : null;
  }

  private info(name: string): ConfigInfo {
    return this.listConfigs().find((c) => c.name === name)!;
  }

  private writeAtomic(full: string, content: string | Buffer): void {
    const tmp = `${full}.tmp-${process.pid}`;
    writeFileSync(tmp, content);
    renameSync(tmp, full);
  }

  // ---- backup ----

  private backup(name: string): void {
    const source = resolveIn(this.o.configDir, name);
    if (!existsSync(source)) return;
    mkdirSync(this.o.backupDir, { recursive: true });
    // sempre più recente di quelli già presenti, anche se l'orologio fa un salto indietro
    const newest = this.listBackups(name)[0];
    let ms = Math.max(this.now(), newest ? newest.at + 1 : 0);
    let file = `${name}.${stamp(ms)}.yml`;
    while (existsSync(path.join(this.o.backupDir, file))) {
      ms += 1;
      file = `${name}.${stamp(ms)}.yml`;
    }
    copyFileSync(source, path.join(this.o.backupDir, file));
    for (const old of this.listBackups(name).slice(BACKUPS_PER_FILE)) {
      rmSync(path.join(this.o.backupDir, old.file), { force: true });
    }
  }

  /** Dal più recente al più vecchio; con `name` solo i backup di quel file. */
  listBackups(name?: string): BackupInfo[] {
    if (!existsSync(this.o.backupDir)) return [];
    const out: BackupInfo[] = [];
    for (const entry of readdirSync(this.o.backupDir, { withFileTypes: true })) {
      const m = entry.isFile() ? BACKUP_RE.exec(entry.name) : null;
      if (!m || (name !== undefined && m[1] !== name)) continue;
      out.push({
        file: entry.name,
        name: m[1],
        at: stampToMs(m[2]),
        size: statSync(path.join(this.o.backupDir, entry.name)).size,
      });
    }
    return out.sort((a, b) => b.at - a.at || b.file.localeCompare(a.file));
  }

  restoreBackup(file: string): ConfigInfo {
    const m = typeof file === "string" ? BACKUP_RE.exec(file) : null;
    if (!m) throw new FileError("backup non valido");
    const source = resolveIn(this.o.backupDir, file);
    if (!existsSync(source)) throw new FileError("backup non trovato", 404);
    const name = isExtensionlessName(m[1]) ? sanitizeBase(m[1]) : sanitizeConfigName(m[1]);
    const dest = resolveIn(this.o.configDir, name);
    this.backup(name);
    this.writeAtomic(dest, readFileSync(source));
    return this.info(name);
  }

  // ---- coefficienti ----

  listCoeffs(): FileInfo[] {
    if (!existsSync(this.o.coeffDir)) return [];
    const out: FileInfo[] = [];
    for (const entry of readdirSync(this.o.coeffDir, { withFileTypes: true })) {
      if (!entry.isFile() || !COEFF_EXT.test(entry.name)) continue;
      const st = statSync(path.join(this.o.coeffDir, entry.name));
      out.push({ name: entry.name, size: st.size, mtime: st.mtimeMs });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }));
  }

  saveCoeff(name: unknown, data: Buffer, overwrite: boolean): FileInfo {
    const clean = sanitizeCoeffName(name);
    if (!Buffer.isBuffer(data) || data.length === 0) throw new FileError("file vuoto");
    const full = resolveIn(this.o.coeffDir, clean);
    if (existsSync(full) && !overwrite) throw new FileError("esiste già un file con questo nome", 409);
    mkdirSync(this.o.coeffDir, { recursive: true });
    this.writeAtomic(full, data);
    return this.listCoeffs().find((c) => c.name === clean)!;
  }

  deleteCoeff(name: string): void {
    const full = resolveIn(this.o.coeffDir, sanitizeCoeffName(name));
    if (!existsSync(full)) throw new FileError("file non trovato", 404);
    rmSync(full);
  }
}
