import { t } from "../i18n/index.ts";
import type { CamillaConfig, Devices, Nullable } from "../types/camilla.ts";

/**
 * Sezione `devices` di CamillaDSP v4.1.3: schema dei campi (per sezione e per
 * tipo di dispositivo), conversione bozza <-> config e controlli locali.
 * Tutto puro: niente websocket, niente React.
 *
 * Convenzione: campo vuoto = `null` = "predefinito di CamillaDSP" (è anche
 * ciò che scrive CamillaDSP stesso in GetConfigJson).
 */

export type DeviceSide = "capture" | "playback";

export type FieldKind = "number" | "integer" | "boolean" | "text" | "select" | "device" | "format";

export interface FieldDef {
  /** Percorso con punti dentro la sezione (es. "exclusive", "signal.freq"). */
  key: string;
  label: string;
  kind: FieldKind;
  unit?: string;
  help: string;
  /** Testo mostrato quando il campo è vuoto. */
  defaultText?: string;
  /** Il campo non può restare vuoto. */
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: ReadonlyArray<{ value: string; label: string }>;
}

export type Section = Record<string, unknown>;

// ---------- Formati ----------

export const SAMPLE_FORMATS = ["S16_LE", "S24_3_LE", "S24_4_RJ_LE", "S24_4_LJ_LE", "S32_LE", "F32_LE", "F64_LE"] as const;

// ---------- Sezione "Generali" ----------

export const GENERAL_FIELDS: ReadonlyArray<FieldDef> = [
  {
    key: "samplerate",
    label: "Frequenza di campionamento",
    kind: "integer",
    unit: "Hz",
    required: true,
    min: 1000,
    help: "Frequenza a cui lavora la pipeline e a cui è aperto il dispositivo di riproduzione.",
  },
  {
    key: "chunksize",
    label: "Dimensione del blocco (chunksize)",
    kind: "integer",
    unit: "campioni",
    required: true,
    min: 1,
    help: "Campioni elaborati per volta. Valori grandi permettono filtri FIR più lunghi ma aumentano la latenza.",
  },
  {
    key: "queuelimit",
    label: "Limite della coda",
    kind: "integer",
    unit: "blocchi",
    min: 1,
    defaultText: "4",
    help: "Quanti blocchi possono attendere tra un thread e l'altro. Valori bassi riducono la latenza.",
  },
  {
    key: "silence_threshold",
    label: "Soglia di silenzio",
    kind: "number",
    unit: "dB",
    max: 0,
    defaultText: "0 (disattivata)",
    help: "Sotto questo livello il segnale è considerato silenzio. Con 0 o vuoto il controllo è disattivato.",
  },
  {
    key: "silence_timeout",
    label: "Tempo di silenzio",
    kind: "number",
    unit: "s",
    min: 0,
    defaultText: "0 (disattivato)",
    help: "Dopo quanti secondi di silenzio CamillaDSP smette di elaborare e va in pausa.",
  },
  {
    key: "stop_on_rate_change",
    label: "Ferma al cambio di frequenza",
    kind: "boolean",
    defaultText: "no",
    help: "Ferma l'elaborazione se la frequenza in ingresso cambia, invece di adattarsi.",
  },
  {
    key: "rate_measure_interval",
    label: "Intervallo di misura della frequenza",
    kind: "number",
    unit: "s",
    min: 0.1,
    defaultText: "1",
    help: "Ogni quanto si misura la frequenza reale di cattura.",
  },
  {
    key: "multithreaded",
    label: "Multi-thread",
    kind: "boolean",
    defaultText: "no",
    help: "Distribuisce i filtri su più thread: utile con molti canali o filtri pesanti.",
  },
  {
    key: "worker_threads",
    label: "Thread di lavoro",
    kind: "integer",
    unit: "thread",
    min: 0,
    defaultText: "0 (automatico)",
    help: "Numero di thread usati in modalità multi-thread. Vuoto o 0: sceglie CamillaDSP.",
  },
  {
    key: "volume_ramp_time",
    label: "Rampa del volume",
    kind: "number",
    unit: "ms",
    min: 0,
    defaultText: "400",
    help: "Durata della rampa quando cambiano volume o mute, per evitare scatti.",
  },
  {
    key: "volume_limit",
    label: "Limite del volume",
    kind: "number",
    unit: "dB",
    max: 50,
    defaultText: "50",
    help: "Il volume dei fader non potrà superare questo valore.",
  },
];

// ---------- Resampler e rate adjust ----------

export const RESAMPLER_NONE = "";
export const RESAMPLER_TYPES = [
  { value: RESAMPLER_NONE, label: "Nessuno" },
  { value: "AsyncSinc", label: "AsyncSinc (alta qualità)" },
  { value: "AsyncPoly", label: "AsyncPoly (leggero)" },
  { value: "Synchronous", label: "Synchronous (FFT, solo rapporti fissi)" },
] as const;

export const SINC_PROFILES = [
  { value: "VeryFast", label: "VeryFast" },
  { value: "Fast", label: "Fast" },
  { value: "Balanced", label: "Balanced" },
  { value: "Accurate", label: "Accurate" },
  { value: "Custom", label: "Personalizzato" },
] as const;

const INTERPOLATION_SINC = [
  { value: "Nearest", label: "Nearest" },
  { value: "Linear", label: "Linear" },
  { value: "Quadratic", label: "Quadratic" },
  { value: "Cubic", label: "Cubic" },
];
const INTERPOLATION_POLY = [
  { value: "Linear", label: "Linear" },
  { value: "Cubic", label: "Cubic" },
  { value: "Quintic", label: "Quintic" },
  { value: "Septic", label: "Septic" },
];
const WINDOWS = ["Hann", "Hann2", "Blackman", "Blackman2", "BlackmanHarris", "BlackmanHarris2"].map((w) => ({
  value: w,
  label: w,
}));

/** Campi del resampler (oltre al tipo), secondo tipo e profilo. */
export function resamplerFields(resampler: Nullable<Section> | undefined): FieldDef[] {
  const type = typeof resampler?.type === "string" ? resampler.type : "";
  if (type === "AsyncSinc") {
    const fields: FieldDef[] = [
      {
        key: "profile",
        label: "Profilo",
        kind: "select",
        required: true,
        options: SINC_PROFILES,
        help: "Compromesso tra qualità e carico del processore. «Personalizzato» mostra i parametri uno per uno.",
      },
    ];
    if (sincProfileOf(resampler) === "Custom") {
      fields.push(
        { key: "sinc_len", label: "Lunghezza del filtro sinc", kind: "integer", unit: "campioni", required: true, min: 8, help: "Più è lungo, più è preciso e più pesa." },
        { key: "oversampling_factor", label: "Sovracampionamento", kind: "integer", required: true, min: 1, help: "Fattore di sovracampionamento della tabella sinc." },
        { key: "interpolation", label: "Interpolazione", kind: "select", required: true, options: INTERPOLATION_SINC, help: "Metodo di interpolazione tra i punti della tabella." },
        { key: "window", label: "Finestra", kind: "select", required: true, options: WINDOWS, help: "Funzione di finestra del filtro sinc." },
        { key: "f_cutoff", label: "Frequenza di taglio relativa", kind: "number", required: true, min: 0.01, max: 1, step: 0.001, help: "Frazione della frequenza di Nyquist (0-1)." },
      );
    }
    return fields;
  }
  if (type === "AsyncPoly") {
    return [
      { key: "interpolation", label: "Interpolazione", kind: "select", required: true, options: INTERPOLATION_POLY, help: "Metodo polinomiale: più alto è l'ordine, più preciso ma pesante." },
    ];
  }
  return [];
}

export const RATE_FIELDS: ReadonlyArray<FieldDef> = [
  {
    key: "capture_samplerate",
    label: "Frequenza di cattura",
    kind: "integer",
    unit: "Hz",
    min: 1000,
    defaultText: "come la frequenza di campionamento",
    help: "Frequenza a cui è aperto il dispositivo di cattura, se diversa: serve un resampler.",
  },
  {
    key: "enable_rate_adjust",
    label: "Regolazione della velocità",
    kind: "boolean",
    defaultText: "no",
    help: "Corregge piccole differenze di clock tra cattura e riproduzione variando la velocità di cattura o il resampler.",
  },
  {
    key: "adjust_period",
    label: "Periodo di regolazione",
    kind: "number",
    unit: "s",
    min: 0.1,
    defaultText: "10",
    help: "Ogni quanto la regolazione della velocità corregge il livello del buffer.",
  },
  {
    key: "target_level",
    label: "Livello obiettivo del buffer",
    kind: "integer",
    unit: "campioni",
    min: 0,
    defaultText: "come il chunksize",
    help: "Livello del buffer di riproduzione che la regolazione della velocità cerca di mantenere.",
  },
];

// ---------- Tipi di dispositivo ----------

const CHANNELS: FieldDef = {
  key: "channels",
  label: "Canali",
  kind: "integer",
  required: true,
  min: 1,
  help: "Numero di canali del dispositivo.",
};
const DEVICE: FieldDef = {
  key: "device",
  label: "Dispositivo",
  kind: "device",
  defaultText: "predefinito del sistema",
  help: "Scegli dall'elenco dei dispositivi trovati o scrivi il nome a mano.",
};
const DEVICE_REQUIRED: FieldDef = { ...DEVICE, required: true, defaultText: undefined };
const FORMAT_OPTIONAL: FieldDef = {
  key: "format",
  label: "Formato dei campioni",
  kind: "format",
  defaultText: "scelto dal driver",
  help: "Formato numerico dei campioni. Vuoto: lo sceglie il driver.",
};
const FORMAT_REQUIRED: FieldDef = { ...FORMAT_OPTIONAL, required: true, defaultText: undefined, help: "Formato numerico dei campioni." };
const FILENAME: FieldDef = { key: "filename", label: "File", kind: "text", required: true, help: "Percorso completo del file." };
const EXTRA_SAMPLES: FieldDef = {
  key: "extra_samples",
  label: "Campioni extra",
  kind: "integer",
  unit: "campioni",
  min: 0,
  defaultText: "0",
  help: "Campioni di silenzio da aggiungere in coda al file prima di fermarsi.",
};
const SKIP_BYTES: FieldDef = {
  key: "skip_bytes",
  label: "Byte da saltare",
  kind: "integer",
  unit: "byte",
  min: 0,
  defaultText: "0",
  help: "Byte iniziali da ignorare (intestazione).",
};
const READ_BYTES: FieldDef = {
  key: "read_bytes",
  label: "Byte da leggere",
  kind: "integer",
  unit: "byte",
  min: 0,
  defaultText: "tutto il file",
  help: "Quanti byte leggere dopo quelli saltati.",
};
const EXCLUSIVE: FieldDef = {
  key: "exclusive",
  label: "Modo esclusivo",
  kind: "boolean",
  defaultText: "no",
  help: "Apre il dispositivo in esclusiva: latenza minima, ma le altre app non possono usarlo.",
};
const POLLING: FieldDef = {
  key: "polling",
  label: "Polling",
  kind: "boolean",
  defaultText: "no",
  help: "Usa il polling invece degli eventi: può servire con alcuni driver.",
};
const LOOPBACK: FieldDef = {
  key: "loopback",
  label: "Loopback",
  kind: "boolean",
  defaultText: "no",
  help: "Cattura ciò che un dispositivo di riproduzione sta suonando (solo modo condiviso).",
};
const CHANGE_FORMAT: FieldDef = {
  key: "change_format",
  label: "Cambia il formato del dispositivo",
  kind: "boolean",
  defaultText: "no",
  help: "Permette a CamillaDSP di cambiare formato e frequenza del dispositivo CoreAudio.",
};
const WAV_HEADER: FieldDef = {
  key: "wav_header",
  label: "Intestazione WAV",
  kind: "boolean",
  defaultText: "no",
  help: "Scrive un'intestazione WAV all'inizio del file.",
};

const SIGNAL_TYPES = [
  { value: "Sine", label: "Sinusoide" },
  { value: "Square", label: "Onda quadra" },
  { value: "WhiteNoise", label: "Rumore bianco" },
];

/** Tipi che compaiono nel menu se il websocket non risponde. */
export const FALLBACK_TYPES: Record<DeviceSide, string[]> = {
  capture: ["RawFile", "WavFile", "Stdin", "SignalGenerator", "Wasapi", "Asio"],
  playback: ["File", "Stdout", "Wasapi", "Asio"],
};

export const TYPE_LABELS: Record<string, string> = {
  Alsa: "ALSA",
  Asio: "ASIO",
  Bluez: "Bluetooth (BlueZ)",
  CoreAudio: "CoreAudio",
  File: "File (raw)",
  Jack: "JACK",
  Pulse: "PulseAudio",
  RawFile: "File raw",
  SignalGenerator: "Generatore di segnale",
  Stdin: "Standard input",
  Stdout: "Standard output",
  Wasapi: "WASAPI",
  WavFile: "File WAV",
};

export const typeLabel = (type: string) => TYPE_LABELS[type] ?? type;

/** Il tipo ha un elenco di dispositivi da interrogare con GetAvailable*Devices. */
export function hasDeviceList(type: string): boolean {
  return ["Alsa", "Asio", "CoreAudio", "Jack", "Pulse", "Wasapi"].includes(type);
}

/** Campi di un dispositivo (senza `type` e senza `labels`) secondo lato e tipo. */
export function deviceFields(side: DeviceSide, type: string): FieldDef[] {
  const capture = side === "capture";
  switch (type) {
    case "RawFile":
      return [FILENAME, CHANNELS, FORMAT_REQUIRED, EXTRA_SAMPLES, SKIP_BYTES, READ_BYTES];
    case "WavFile":
      return [FILENAME, EXTRA_SAMPLES];
    case "File":
      return [FILENAME, CHANNELS, FORMAT_REQUIRED, WAV_HEADER];
    case "Stdin":
      return [CHANNELS, FORMAT_REQUIRED, EXTRA_SAMPLES, SKIP_BYTES, READ_BYTES];
    case "Stdout":
      return [CHANNELS, FORMAT_REQUIRED];
    case "SignalGenerator":
      return [
        CHANNELS,
        { key: "signal.type", label: "Segnale", kind: "select", required: true, options: SIGNAL_TYPES, help: "Tipo di segnale generato." },
        { key: "signal.freq", label: "Frequenza", kind: "number", unit: "Hz", required: true, min: 1, help: "Frequenza del segnale (non per il rumore)." },
        { key: "signal.level", label: "Livello", kind: "number", unit: "dB", required: true, max: 0, help: "Livello del segnale rispetto al fondo scala." },
      ];
    case "Wasapi":
      return capture
        ? [DEVICE, CHANNELS, FORMAT_OPTIONAL, EXCLUSIVE, LOOPBACK, POLLING]
        : [DEVICE, CHANNELS, FORMAT_OPTIONAL, EXCLUSIVE, POLLING];
    case "Asio":
      return [DEVICE, CHANNELS, FORMAT_OPTIONAL];
    case "Alsa":
      return [DEVICE_REQUIRED, CHANNELS, FORMAT_REQUIRED];
    case "Pulse":
      return [DEVICE_REQUIRED, CHANNELS, FORMAT_REQUIRED];
    case "Jack":
      return [DEVICE, CHANNELS];
    case "CoreAudio":
      return capture
        ? [DEVICE, CHANNELS, FORMAT_OPTIONAL, CHANGE_FORMAT]
        : [DEVICE, CHANNELS, FORMAT_OPTIONAL, EXCLUSIVE, CHANGE_FORMAT];
    case "Bluez":
      return [
        { key: "service", label: "Servizio D-Bus", kind: "text", defaultText: "org.bluealsa", help: "Nome del servizio BlueALSA." },
        { key: "dbus_path", label: "Percorso D-Bus", kind: "text", required: true, help: "Percorso D-Bus del dispositivo Bluetooth." },
        CHANNELS,
        FORMAT_REQUIRED,
      ];
    default:
      // tipo sconosciuto (versione più recente): solo i campi comuni
      return [DEVICE, CHANNELS, FORMAT_OPTIONAL];
  }
}

/** Il campo `signal.freq` non ha senso per il rumore bianco. */
export function fieldsForDevice(side: DeviceSide, device: Section): FieldDef[] {
  const type = String(device.type ?? "");
  const fields = deviceFields(side, type);
  if (type === "SignalGenerator" && getPath(device, "signal.type") === "WhiteNoise") {
    return fields.filter((f) => f.key !== "signal.freq");
  }
  return fields;
}

/** Il tipo supporta le etichette dei canali (tutti, ma non ha senso con WavFile). */
/** In CamillaDSP 4 solo i dispositivi di cattura hanno `labels` (le uscite si chiamano tramite le etichette del mixer). */
export const supportsLabels = (type: string, side: "capture" | "playback" = "capture") =>
  side === "capture" && type !== "WavFile";

/** Il tipo ha un campo `channels` modificabile. */
export const hasChannels = (type: string) => type !== "WavFile";

// ---------- Percorsi ----------

export function getPath(section: Section, key: string): unknown {
  let value: unknown = section;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Section)[part];
  }
  return value;
}

/** Copia di `section` con `key` = `value` (`null` per "predefinito"). */
export function setPath<T extends Section>(section: T, key: string, value: unknown): T {
  const [head, ...rest] = key.split(".");
  if (rest.length === 0) return { ...section, [head]: value };
  const child = section[head];
  const base = child !== null && typeof child === "object" ? (child as Section) : {};
  return { ...section, [head]: setPath(base, rest.join("."), value) };
}

// ---------- Cambio di tipo ----------

/** Valori di partenza di un dispositivo appena cambiato di tipo. */
export function changeDeviceType(side: DeviceSide, old: Section, type: string): Section {
  const next: Section = { type };
  // canali ed etichette hanno senso con qualunque tipo
  if (hasChannels(type)) next.channels = typeof old.channels === "number" ? old.channels : 2;
  for (const field of deviceFields(side, type)) {
    if (field.key === "channels" || field.key === "device") continue;
    if (field.key.startsWith("signal.")) continue;
    if (!(field.key in next)) next[field.key] = field.required ? defaultRequired(field) : null;
  }
  if (type === "SignalGenerator") next.signal = { type: "Sine", freq: 1000, level: -20 };
  if (type === "WavFile") delete next.channels;
  if (Array.isArray(old.labels) && supportsLabels(type, side)) next.labels = old.labels;
  if (hasDeviceList(type)) next.device = null;
  return next;
}

function defaultRequired(field: FieldDef): unknown {
  switch (field.kind) {
    case "format":
      return "S32_LE";
    case "text":
      return "";
    default:
      return null;
  }
}

/** Il resampler cambiato di tipo: parte con valori sensati. */
export function changeResamplerType(type: string): Section | null {
  if (type === "AsyncSinc") return { type, profile: "Balanced" };
  if (type === "AsyncPoly") return { type, interpolation: "Cubic" };
  if (type === "Synchronous") return { type };
  return null;
}

export function changeSincProfile(resampler: Section, profile: string): Section {
  if (profile !== "Custom") return { type: resampler.type, profile };
  return {
    type: resampler.type,
    sinc_len: 256,
    oversampling_factor: 256,
    interpolation: "Cubic",
    window: "BlackmanHarris2",
    f_cutoff: 0.95,
  };
}

/** Per lo `Custom` CamillaDSP non ha `profile`: i parametri stanno nel resampler. */
export function sincProfileOf(resampler: Section | null | undefined): string {
  if (!resampler) return "";
  if (typeof resampler.profile === "string") return resampler.profile;
  return resampler.sinc_len !== undefined ? "Custom" : "Balanced";
}

// ---------- Bozza <-> config ----------

export type DevicesDraft = Devices;

const clone = <T>(value: T): T => structuredClone(value);

/** Bozza di partenza: copia profonda dei dispositivi della config. */
export function toDraft(config: CamillaConfig): DevicesDraft {
  return clone(config.devices);
}

/** Config con la sezione `devices` sostituita dalla bozza (il resto è lo stesso oggetto). */
export function fromDraft(config: CamillaConfig, draft: DevicesDraft): CamillaConfig {
  const devices = clone(draft);
  // CamillaDSP 4 rifiuta `labels` sui dispositivi di riproduzione
  delete (devices.playback as unknown as Record<string, unknown>).labels;
  return { ...config, devices };
}

/** Toglie null e undefined, ricorsivamente: "vuoto" e "assente" sono la stessa cosa. */
export function normalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    // le etichette tutte vuote equivalgono a nessuna etichetta
    if (value.every((v) => v === null || v === undefined || v === "")) return undefined;
    return value.map((v) => (v === "" ? null : normalize(v)));
  }
  if (value !== null && typeof value === "object") {
    const out: Section = {};
    for (const [k, v] of Object.entries(value as Section)) {
      const n = normalize(v);
      if (n !== undefined && n !== null) out[k] = n;
    }
    return out;
  }
  return value === "" ? undefined : value;
}

const stable = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Section).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

export function sameDevices(a: Devices, b: Devices): boolean {
  return stable(normalize(a)) === stable(normalize(b));
}

/** Aggiorna il campo `key` di una sezione (`capture`/`playback`/generale) con il testo digitato. */
export function parseFieldInput(field: FieldDef, text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: field.kind === "text" && field.required ? "" : null };
  if (field.kind === "number" || field.kind === "integer") {
    const n = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(n)) return { ok: false, error: t("numero non valido") };
    if (field.kind === "integer" && !Number.isInteger(n)) return { ok: false, error: t("serve un numero intero") };
    return { ok: true, value: n };
  }
  return { ok: true, value: trimmed };
}

// ---------- Controlli locali ----------

/** Errori della bozza, prima ancora di interrogare CamillaDSP. Chiave = percorso del campo. */
export function validateDraft(draft: DevicesDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const check = (prefix: string, section: Section, fields: ReadonlyArray<FieldDef>) => {
    for (const field of fields) {
      const value = getPath(section, field.key);
      const id = prefix ? `${prefix}.${field.key}` : field.key;
      const empty = value === null || value === undefined || value === "";
      if (empty) {
        if (field.required) errors[id] = t("obbligatorio");
        continue;
      }
      if (field.kind === "number" || field.kind === "integer") {
        if (typeof value !== "number" || !Number.isFinite(value)) errors[id] = t("numero non valido");
        else if (field.kind === "integer" && !Number.isInteger(value)) errors[id] = t("serve un numero intero");
        else if (field.min !== undefined && value < field.min) errors[id] = t("minimo {n}", { n: field.min });
        else if (field.max !== undefined && value > field.max) errors[id] = t("massimo {n}", { n: field.max });
      }
    }
  };
  check("", draft as unknown as Section, GENERAL_FIELDS);
  check("", draft as unknown as Section, RATE_FIELDS);
  for (const side of ["capture", "playback"] as const) {
    const device = draft[side] as Section;
    check(side, device, fieldsForDevice(side, device));
    const labels = device.labels;
    const channels = device.channels;
    if (Array.isArray(labels) && typeof channels === "number" && labels.length > channels) {
      errors[`${side}.labels`] = t("più etichette dei canali");
    }
  }
  const resampler = (draft.resampler ?? null) as Section | null;
  if (resampler) {
    const custom = resampler.type === "AsyncSinc" && sincProfileOf(resampler) === "Custom";
    check("resampler", resampler, resamplerFields(resampler).filter((f) => !(custom && f.key === "profile")));
  }
  if (draft.capture_samplerate != null && draft.capture_samplerate !== draft.samplerate && !resampler) {
    errors["resampler.type"] = t("serve un resampler se la frequenza di cattura è diversa");
  }
  return errors;
}

/** Quanti campi hanno un errore. */
export const errorCount = (errors: Record<string, string>) => Object.keys(errors).length;

/** Testo di un errore di CamillaDSP (ValidateConfigJson o SetConfigJson). */
export function describeCamillaError(error: unknown): string {
  const value = (error as { value?: unknown } | null)?.value;
  if (typeof value === "string" && value !== "") return value;
  if (value !== null && typeof value === "object") {
    const [kind, detail] = Object.entries(value as Section)[0] ?? [];
    if (kind) return `${kind}: ${String(detail)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Elenco [valore, descrizione] di GetAvailable*Devices -> voci del menu. */
export function parseDeviceList(value: unknown): Array<{ value: string; label: string }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ value: string; label: string }> = [];
  for (const entry of value) {
    if (Array.isArray(entry) && typeof entry[0] === "string") {
      out.push({ value: entry[0], label: typeof entry[1] === "string" && entry[1] !== entry[0] ? `${entry[1]}` : entry[0] });
    } else if (typeof entry === "string") out.push({ value: entry, label: entry });
  }
  return out;
}

/** GetSupportedDeviceTypes -> { playback, capture } (CamillaDSP risponde [playback, capture]). */
export function parseSupportedTypes(value: unknown): Record<DeviceSide, string[]> | null {
  if (!Array.isArray(value) || value.length < 2 || !Array.isArray(value[0]) || !Array.isArray(value[1])) return null;
  return { playback: value[0].map(String), capture: value[1].map(String) };
}
