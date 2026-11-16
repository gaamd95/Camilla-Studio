// Camilla Studio - catalogo dei tipi di filtro e processor di CamillaDSP v4.
// Dati puri: etichette in italiano, icona, campi del form e parametri di
// default. Usato dalla palette "+ Blocco" e dal form del pannello laterale.

import type { Filter, Processor } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";

export type Params = Record<string, unknown>;

export type FieldKind = "number" | "integer" | "select" | "bool" | "text" | "numbers";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: ReadonlyArray<{ value: string; label: string }>;
  /** Il campo può mancare (null): vuoto = valore predefinito di CamillaDSP. */
  optional?: boolean;
  /** Valore usato quando un campo opzionale viene attivato. */
  fallback?: unknown;
  hint?: string;
}

/** Campo "Q oppure alternativa": un selettore sceglie quale delle due chiavi è presente. */
export interface AltFieldDef {
  kind: "alt";
  choices: ReadonlyArray<{ key: string; label: string; unit?: string; min?: number; max?: number; step?: number; fallback: number }>;
}

export type FormField = FieldDef | AltFieldDef;

export type GlyphName =
  | "gain"
  | "delay"
  | "volume"
  | "loudness"
  | "peaking"
  | "lowshelf"
  | "highshelf"
  | "notch"
  | "highpass"
  | "lowpass"
  | "allpass"
  | "bandpass"
  | "crossover"
  | "fir"
  | "dither"
  | "diffeq"
  | "limiter"
  | "compressor"
  | "gate"
  | "race"
  | "mixer"
  | "eq"
  | "generic";

export type BlockRef =
  | { target: "filter"; type: Filter["type"]; parameters: Params }
  | { target: "processor"; type: Processor["type"]; parameters: Params }
  | { target: "mixer" };

export interface PaletteEntry {
  id: string;
  group: string;
  label: string;
  hint: string;
  icon: GlyphName;
  /** Prefisso del nome proposto per il nuovo blocco. */
  baseName: string;
  create: BlockRef;
}

const f = (type: Filter["type"], parameters: Params): BlockRef => ({ target: "filter", type, parameters });
const p = (type: Processor["type"], parameters: Params): BlockRef => ({ target: "processor", type, parameters });

export const BASIC = "Base";
export const EQ_GROUP = "EQ parametrico";
export const XOVER_GROUP = "Crossover";
export const FIR_GROUP = "FIR";
export const OTHER_GROUP = "Altro";
export const PROC_GROUP = "Dinamica";
export const ROUTING_GROUP = "Instradamento";

export const PALETTE: readonly PaletteEntry[] = [
  { id: "gain", group: BASIC, label: "Guadagno", hint: "Alza o abbassa il livello, con inversione di fase e mute", icon: "gain", baseName: "gain", create: f("Gain", { gain: 0, inverted: false, mute: false, scale: "dB" }) },
  { id: "delay", group: BASIC, label: "Ritardo", hint: "Ritarda il segnale (ms, mm, campioni)", icon: "delay", baseName: "delay", create: f("Delay", { delay: 0, unit: "ms", subsample: false }) },
  { id: "volume", group: BASIC, label: "Volume", hint: "Controllo di volume legato a un fader di CamillaDSP", icon: "volume", baseName: "volume", create: f("Volume", { fader: "Aux1", ramp_time: 400, limit: null }) },
  { id: "loudness", group: BASIC, label: "Loudness", hint: "Correzione di loudness legata a un fader", icon: "loudness", baseName: "loudness", create: f("Loudness", { fader: "Main", reference_level: 0, high_boost: null, low_boost: null, attenuate_mid: false }) },

  { id: "peaking", group: EQ_GROUP, label: "Peaking", hint: "Campana: alza o taglia attorno a una frequenza", icon: "peaking", baseName: "peaking", create: f("Biquad", { type: "Peaking", freq: 1000, gain: 0, q: 1 }) },
  { id: "lowshelf", group: EQ_GROUP, label: "Shelf basso", hint: "Alza o taglia tutto sotto una frequenza", icon: "lowshelf", baseName: "lowshelf", create: f("Biquad", { type: "Lowshelf", freq: 100, gain: 0, q: 0.707 }) },
  { id: "highshelf", group: EQ_GROUP, label: "Shelf alto", hint: "Alza o taglia tutto sopra una frequenza", icon: "highshelf", baseName: "highshelf", create: f("Biquad", { type: "Highshelf", freq: 8000, gain: 0, q: 0.707 }) },
  { id: "notch", group: EQ_GROUP, label: "Notch", hint: "Taglio stretto su una frequenza", icon: "notch", baseName: "notch", create: f("Biquad", { type: "Notch", freq: 1000, q: 10 }) },
  { id: "highpass", group: EQ_GROUP, label: "Passa-alto", hint: "Taglia i bassi (2º ordine)", icon: "highpass", baseName: "highpass", create: f("Biquad", { type: "Highpass", freq: 80, q: 0.707 }) },
  { id: "lowpass", group: EQ_GROUP, label: "Passa-basso", hint: "Taglia gli alti (2º ordine)", icon: "lowpass", baseName: "lowpass", create: f("Biquad", { type: "Lowpass", freq: 8000, q: 0.707 }) },
  { id: "allpass", group: EQ_GROUP, label: "Passa-tutto", hint: "Cambia solo la fase", icon: "allpass", baseName: "allpass", create: f("Biquad", { type: "Allpass", freq: 1000, q: 0.707 }) },
  { id: "bandpass", group: EQ_GROUP, label: "Passa-banda", hint: "Lascia passare una banda stretta", icon: "bandpass", baseName: "bandpass", create: f("Biquad", { type: "Bandpass", freq: 1000, q: 1 }) },
  { id: "tilt", group: EQ_GROUP, label: "Tilt", hint: "Inclina tutto lo spettro", icon: "eq", baseName: "tilt", create: f("BiquadCombo", { type: "Tilt", gain: 0 }) },
  { id: "geq", group: EQ_GROUP, label: "Equalizzatore grafico", hint: "Bande fisse a guadagno regolabile", icon: "eq", baseName: "geq", create: f("BiquadCombo", { type: "GraphicEqualizer", freq_min: 20, freq_max: 20000, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }) },
  { id: "peq5", group: EQ_GROUP, label: "PEQ a 5 punti", hint: "Shelf basso, tre campane e shelf alto", icon: "eq", baseName: "peq5", create: f("BiquadCombo", { type: "FivePointPeq", fls: 100, qls: 0.707, gls: 0, fp1: 300, qp1: 1, gp1: 0, fp2: 1000, qp2: 1, gp2: 0, fp3: 3000, qp3: 1, gp3: 0, fhs: 8000, qhs: 0.707, ghs: 0 }) },

  { id: "bw-hp", group: XOVER_GROUP, label: "Butterworth passa-alto", hint: "Crossover Butterworth, taglio dei bassi", icon: "highpass", baseName: "bw_hp", create: f("BiquadCombo", { type: "ButterworthHighpass", freq: 80, order: 4 }) },
  { id: "bw-lp", group: XOVER_GROUP, label: "Butterworth passa-basso", hint: "Crossover Butterworth, taglio degli alti", icon: "lowpass", baseName: "bw_lp", create: f("BiquadCombo", { type: "ButterworthLowpass", freq: 120, order: 4 }) },
  { id: "lr-hp", group: XOVER_GROUP, label: "Linkwitz-Riley passa-alto", hint: "Crossover Linkwitz-Riley, taglio dei bassi", icon: "highpass", baseName: "lr_hp", create: f("BiquadCombo", { type: "LinkwitzRileyHighpass", freq: 80, order: 4 }) },
  { id: "lr-lp", group: XOVER_GROUP, label: "Linkwitz-Riley passa-basso", hint: "Crossover Linkwitz-Riley, taglio degli alti", icon: "lowpass", baseName: "lr_lp", create: f("BiquadCombo", { type: "LinkwitzRileyLowpass", freq: 120, order: 4 }) },

  { id: "fir-wav", group: FIR_GROUP, label: "FIR da file WAV", hint: "Coefficienti da un file WAV", icon: "fir", baseName: "fir", create: f("Conv", { type: "Wav", filename: "coeffs.wav", channel: 0 }) },
  { id: "fir-values", group: FIR_GROUP, label: "FIR a valori", hint: "Coefficienti scritti nella config", icon: "fir", baseName: "fir", create: f("Conv", { type: "Values", values: [1] }) },

  { id: "dither", group: OTHER_GROUP, label: "Dither", hint: "Dither per ridurre la profondità di bit", icon: "dither", baseName: "dither", create: f("Dither", { type: "Flat", bits: 16, amplitude: 2 }) },
  { id: "diffeq", group: OTHER_GROUP, label: "DiffEq", hint: "Equazione alle differenze (coefficienti a e b)", icon: "diffeq", baseName: "diffeq", create: f("DiffEq", { a: [1, 0, 0], b: [1, 0, 0] }) },
  { id: "limiter", group: OTHER_GROUP, label: "Limiter", hint: "Limita i picchi a una soglia", icon: "limiter", baseName: "limiter", create: f("Limiter", { clip_limit: -1, soft_clip: false }) },

  { id: "compressor", group: PROC_GROUP, label: "Compressore", hint: "Riduce la dinamica sopra una soglia", icon: "compressor", baseName: "compressor", create: p("Compressor", { channels: 2, attack: 0.025, release: 1, threshold: -25, factor: 5, makeup_gain: 0, clip_limit: null, soft_clip: false, monitor_channels: null, process_channels: null }) },
  { id: "gate", group: PROC_GROUP, label: "Noise gate", hint: "Abbassa il segnale sotto una soglia", icon: "gate", baseName: "gate", create: p("NoiseGate", { channels: 2, attack: 0.01, release: 0.1, threshold: -60, attenuation: 20, monitor_channels: null, process_channels: null }) },
  { id: "race", group: PROC_GROUP, label: "RACE", hint: "Cancellazione del crosstalk tra due canali", icon: "race", baseName: "race", create: p("RACE", { channels: 2, channel_a: 0, channel_b: 1, delay: 0.1, subsample_delay: false, delay_unit: "ms", attenuation: 3 }) },

  { id: "mixer", group: ROUTING_GROUP, label: "Mixer", hint: "Mescola e smista i canali (ingressi e uscite a scelta)", icon: "mixer", baseName: "Mixer", create: { target: "mixer" } },
];

// ---------------------------------------------------------------------------
// Campi per tipo
// ---------------------------------------------------------------------------

const num = (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, kind: "number", ...extra });
const freq = num("freq", "Frequenza", { unit: "Hz", min: 1, step: 1 });
const gain = num("gain", "Guadagno", { unit: "dB", step: 0.1 });
const q: AltFieldDef = { kind: "alt", choices: [{ key: "q", label: "Q", min: 0.01, step: 0.01, fallback: 1 }] };
const qOrBw: AltFieldDef = {
  kind: "alt",
  choices: [
    { key: "q", label: "Q", min: 0.01, step: 0.01, fallback: 1 },
    { key: "bandwidth", label: "Larghezza", unit: "oct", min: 0.01, step: 0.01, fallback: 1 },
  ],
};
const qOrSlope: AltFieldDef = {
  kind: "alt",
  choices: [
    { key: "q", label: "Q", min: 0.01, step: 0.01, fallback: 0.707 },
    { key: "slope", label: "Pendenza", unit: "dB/oct", min: 0.1, max: 12, step: 0.1, fallback: 6 },
  ],
};

export const BIQUAD_LABELS: Record<string, string> = {
  Free: "Coefficienti liberi",
  Highpass: "Passa-alto",
  Lowpass: "Passa-basso",
  Peaking: "Peaking",
  Highshelf: "Shelf alto",
  HighshelfFO: "Shelf alto (1º ordine)",
  Lowshelf: "Shelf basso",
  LowshelfFO: "Shelf basso (1º ordine)",
  HighpassFO: "Passa-alto (1º ordine)",
  LowpassFO: "Passa-basso (1º ordine)",
  Allpass: "Passa-tutto",
  AllpassFO: "Passa-tutto (1º ordine)",
  Bandpass: "Passa-banda",
  Notch: "Notch",
  GeneralNotch: "Notch generale",
  LinkwitzTransform: "Linkwitz Transform",
};

export const COMBO_LABELS: Record<string, string> = {
  LinkwitzRileyHighpass: "Linkwitz-Riley passa-alto",
  LinkwitzRileyLowpass: "Linkwitz-Riley passa-basso",
  ButterworthHighpass: "Butterworth passa-alto",
  ButterworthLowpass: "Butterworth passa-basso",
  Tilt: "Tilt",
  FivePointPeq: "PEQ a 5 punti",
  GraphicEqualizer: "Equalizzatore grafico",
};

const BIQUAD_FIELDS: Record<string, FormField[]> = {
  Free: ["a1", "a2", "b0", "b1", "b2"].map((k) => num(k, k, { step: 0.0001 })),
  Highpass: [freq, q],
  Lowpass: [freq, q],
  Peaking: [freq, gain, qOrBw],
  Highshelf: [freq, gain, qOrSlope],
  Lowshelf: [freq, gain, qOrSlope],
  HighshelfFO: [freq, gain],
  LowshelfFO: [freq, gain],
  HighpassFO: [freq],
  LowpassFO: [freq],
  AllpassFO: [freq],
  Allpass: [freq, qOrBw],
  Bandpass: [freq, qOrBw],
  Notch: [freq, qOrBw],
  GeneralNotch: [
    num("freq_p", "Frequenza poli", { unit: "Hz", min: 1, step: 1 }),
    num("freq_z", "Frequenza zeri", { unit: "Hz", min: 1, step: 1 }),
    num("q_p", "Q poli", { min: 0.01, step: 0.01 }),
    { key: "normalize_at_dc", label: "Normalizza a 0 Hz", kind: "bool", optional: true },
  ],
  LinkwitzTransform: [
    num("freq_act", "Frequenza attuale", { unit: "Hz", min: 1, step: 1 }),
    num("q_act", "Q attuale", { min: 0.01, step: 0.01 }),
    num("freq_target", "Frequenza obiettivo", { unit: "Hz", min: 1, step: 1 }),
    num("q_target", "Q obiettivo", { min: 0.01, step: 0.01 }),
  ],
};

/** Parametri di default per un sottotipo di Biquad (tenendo freq e gain se già presenti). */
export function biquadDefaults(type: string, previous: Params = {}): Params {
  const keep = (k: string, d: number) => (typeof previous[k] === "number" ? (previous[k] as number) : d);
  const fq = keep("freq", 1000);
  switch (type) {
    case "Free":
      return { type, a1: 0, a2: 0, b0: 1, b1: 0, b2: 0 };
    case "Highpass":
    case "Lowpass":
      return { type, freq: fq, q: 0.707 };
    case "Peaking":
      return { type, freq: fq, gain: keep("gain", 0), q: 1 };
    case "Highshelf":
    case "Lowshelf":
      return { type, freq: fq, gain: keep("gain", 0), q: 0.707 };
    case "HighshelfFO":
    case "LowshelfFO":
      return { type, freq: fq, gain: keep("gain", 0) };
    case "HighpassFO":
    case "LowpassFO":
    case "AllpassFO":
      return { type, freq: fq };
    case "Allpass":
    case "Bandpass":
      return { type, freq: fq, q: 0.707 };
    case "Notch":
      return { type, freq: fq, q: 10 };
    case "GeneralNotch":
      return { type, freq_p: fq, freq_z: fq * 0.5, q_p: 1, normalize_at_dc: null };
    default:
      return { type: "LinkwitzTransform", freq_act: 50, q_act: 1, freq_target: 25, q_target: 0.5 };
  }
}

export function comboDefaults(type: string): Params {
  const found = PALETTE.find((e) => e.create.target === "filter" && e.create.type === "BiquadCombo" && e.create.parameters.type === type);
  if (found?.create.target === "filter") return structuredClone(found.create.parameters);
  return { type: "ButterworthHighpass", freq: 80, order: 4 };
}

const COMBO_FIELDS: Record<string, FormField[]> = {
  LinkwitzRileyHighpass: [freq, num("order", "Ordine", { min: 2, max: 8, step: 2 })],
  LinkwitzRileyLowpass: [freq, num("order", "Ordine", { min: 2, max: 8, step: 2 })],
  ButterworthHighpass: [freq, num("order", "Ordine", { min: 1, max: 8, step: 1 })],
  ButterworthLowpass: [freq, num("order", "Ordine", { min: 1, max: 8, step: 1 })],
  Tilt: [num("gain", "Inclinazione", { unit: "dB", step: 0.1, hint: "Differenza di livello tra gli estremi" })],
  FivePointPeq: [
    ["ls", "Shelf basso"],
    ["p1", "Campana 1"],
    ["p2", "Campana 2"],
    ["p3", "Campana 3"],
    ["hs", "Shelf alto"],
  ].flatMap(([id, name]) => [
    num(`f${id}`, `${name} · frequenza`, { unit: "Hz", min: 1, step: 1 }),
    num(`q${id}`, `${name} · Q`, { min: 0.01, step: 0.01 }),
    num(`g${id}`, `${name} · guadagno`, { unit: "dB", step: 0.1 }),
  ]),
  GraphicEqualizer: [
    num("freq_min", "Frequenza minima", { unit: "Hz", min: 1, step: 1, optional: true, fallback: 20 }),
    num("freq_max", "Frequenza massima", { unit: "Hz", min: 1, step: 1, optional: true, fallback: 20000 }),
    { key: "gains", label: "Guadagni delle bande", kind: "numbers", unit: "dB", hint: "Valori separati da virgola" },
  ],
};

const FADERS = ["Main", "Aux1", "Aux2", "Aux3", "Aux4"].map((v) => ({ value: v, label: v }));

const FILTER_FIELDS: Record<string, FormField[]> = {
  Gain: [
    gain,
    { key: "scale", label: "Scala", kind: "select", optional: true, options: [{ value: "dB", label: "dB" }, { value: "linear", label: "Lineare" }] },
    { key: "inverted", label: "Inverti fase (Ø)", kind: "bool", optional: true },
    { key: "mute", label: "Mute", kind: "bool", optional: true },
  ],
  Delay: [
    num("delay", "Ritardo", { min: 0, step: 0.01 }),
    { key: "unit", label: "Unità", kind: "select", optional: true, options: [{ value: "ms", label: "ms" }, { value: "us", label: "µs" }, { value: "mm", label: "mm" }, { value: "samples", label: "campioni" }] },
    { key: "subsample", label: "Ritardo sub-campione", kind: "bool", optional: true },
  ],
  Volume: [
    { key: "fader", label: "Fader", kind: "select", options: FADERS },
    num("ramp_time", "Tempo di rampa", { unit: "ms", min: 0, step: 10, optional: true, fallback: 400 }),
    num("limit", "Limite massimo", { unit: "dB", step: 0.5, optional: true, fallback: 0 }),
  ],
  Loudness: [
    { key: "fader", label: "Fader", kind: "select", options: FADERS },
    num("reference_level", "Livello di riferimento", { unit: "dB", step: 0.5 }),
    num("high_boost", "Enfasi acuti", { unit: "dB", step: 0.5, optional: true, fallback: 5 }),
    num("low_boost", "Enfasi bassi", { unit: "dB", step: 0.5, optional: true, fallback: 5 }),
    { key: "attenuate_mid", label: "Attenua i medi", kind: "bool", optional: true },
  ],
  DiffEq: [
    { key: "a", label: "Coefficienti a", kind: "numbers", hint: "Valori separati da virgola" },
    { key: "b", label: "Coefficienti b", kind: "numbers", hint: "Valori separati da virgola" },
  ],
  Limiter: [
    num("clip_limit", "Soglia", { unit: "dB", step: 0.1 }),
    { key: "soft_clip", label: "Clipping morbido", kind: "bool" },
  ],
};

const CONV_FIELDS: Record<string, FormField[]> = {
  Wav: [
    { key: "filename", label: "File", kind: "text", hint: "Percorso del file WAV (anche con $samplerate$)" },
    num("channel", "Canale del file", { min: 0, step: 1, optional: true, fallback: 0 }),
  ],
  Raw: [
    { key: "filename", label: "File", kind: "text" },
    {
      key: "format",
      label: "Formato",
      kind: "select",
      optional: true,
      options: ["TEXT", "S16_LE", "S24_4_LE", "S24_3_LE", "S32_LE", "FLOAT32_LE", "FLOAT64_LE"].map((v) => ({ value: v, label: v })),
    },
    num("skip_bytes_lines", "Salta all'inizio", { min: 0, step: 1, optional: true, fallback: 0 }),
    num("read_bytes_lines", "Leggi", { min: 0, step: 1, optional: true, fallback: 0 }),
  ],
  Values: [{ key: "values", label: "Coefficienti", kind: "numbers", hint: "Valori separati da virgola" }],
  Dummy: [num("length", "Lunghezza", { min: 1, step: 1 })],
};

export const DITHER_TYPES = ["None", "Flat", "Highpass", "Fweighted441", "FweightedLong441", "FweightedShort441", "Gesemann441", "Gesemann48", "Lipshitz441", "LipshitzLong441", "Shibata441", "ShibataHigh441", "ShibataLow441", "Shibata48", "ShibataHigh48", "ShibataLow48", "Shibata882", "ShibataLow882", "Shibata96", "ShibataLow96", "Shibata192", "ShibataLow192"] as const;

const DITHER_BITS = num("bits", "Bit", { min: 2, max: 32, step: 1 });

export const CONV_LABELS: Record<string, string> = { Wav: "File WAV", Raw: "File raw", Values: "Valori", Dummy: "Impulso" };

export function convDefaults(type: string): Params {
  switch (type) {
    case "Wav":
      return { type, filename: "coeffs.wav", channel: 0 };
    case "Raw":
      return { type, filename: "coeffs.raw", format: "FLOAT32_LE" };
    case "Dummy":
      return { type, length: 1024 };
    default:
      return { type: "Values", values: [1] };
  }
}

const PROCESSOR_FIELDS: Record<string, FormField[]> = {
  Compressor: [
    num("channels", "Canali", { min: 1, step: 1 }),
    { key: "process_channels", label: "Canali elaborati", kind: "numbers", optional: true, fallback: [0], hint: "Indici separati da virgola; vuoto = tutti" },
    { key: "monitor_channels", label: "Canali di controllo", kind: "numbers", optional: true, fallback: [0], hint: "Indici separati da virgola; vuoto = come gli elaborati" },
    num("attack", "Attacco", { unit: "s", min: 0, step: 0.005 }),
    num("release", "Rilascio", { unit: "s", min: 0, step: 0.05 }),
    num("threshold", "Soglia", { unit: "dB", step: 0.5 }),
    num("factor", "Rapporto", { min: 1, step: 0.1 }),
    num("makeup_gain", "Guadagno di recupero", { unit: "dB", step: 0.5, optional: true, fallback: 0 }),
    num("clip_limit", "Limite di clip", { unit: "dB", step: 0.1, optional: true, fallback: 0 }),
    { key: "soft_clip", label: "Clipping morbido", kind: "bool", optional: true },
  ],
  NoiseGate: [
    num("channels", "Canali", { min: 1, step: 1 }),
    { key: "process_channels", label: "Canali elaborati", kind: "numbers", optional: true, fallback: [0], hint: "Indici separati da virgola; vuoto = tutti" },
    { key: "monitor_channels", label: "Canali di controllo", kind: "numbers", optional: true, fallback: [0], hint: "Indici separati da virgola; vuoto = come gli elaborati" },
    num("attack", "Attacco", { unit: "s", min: 0, step: 0.005 }),
    num("release", "Rilascio", { unit: "s", min: 0, step: 0.05 }),
    num("threshold", "Soglia", { unit: "dB", step: 0.5 }),
    num("attenuation", "Attenuazione", { unit: "dB", min: 0, step: 0.5 }),
  ],
  RACE: [
    num("channels", "Canali", { min: 2, step: 1 }),
    num("channel_a", "Canale A", { min: 0, step: 1 }),
    num("channel_b", "Canale B", { min: 0, step: 1 }),
    num("delay", "Ritardo", { min: 0, step: 0.01 }),
    {
      key: "delay_unit",
      label: "Unità",
      kind: "select",
      optional: true,
      options: [
        { value: "ms", label: "ms" },
        { value: "us", label: "µs" },
        { value: "mm", label: "mm" },
        { value: "samples", label: "campioni" },
      ],
    },
    { key: "subsample_delay", label: "Ritardo sub-campione", kind: "bool", optional: true },
    num("attenuation", "Attenuazione", { unit: "dB", min: 0, step: 0.5 }),
  ],
};

/** Sottotipi selezionabili nel form (campo "Tipo"), con le etichette italiane. */
export function subtypeChoices(type: string): ReadonlyArray<{ value: string; label: string }> | null {
  if (type === "Biquad") return Object.entries(BIQUAD_LABELS).map(([value, label]) => ({ value, label: t(label) }));
  if (type === "BiquadCombo") return Object.entries(COMBO_LABELS).map(([value, label]) => ({ value, label: t(label) }));
  if (type === "Conv") return Object.entries(CONV_LABELS).map(([value, label]) => ({ value, label: t(label) }));
  if (type === "Dither") return DITHER_TYPES.map((value) => ({ value, label: value }));
  return null;
}

/** Parametri di default quando si cambia sottotipo, tenendo ciò che ha senso. */
export function defaultsForSubtype(type: string, subtype: string, previous: Params): Params {
  if (type === "Biquad") return biquadDefaults(subtype, previous);
  if (type === "BiquadCombo") return comboDefaults(subtype);
  if (type === "Conv") return convDefaults(subtype);
  if (type === "Dither") {
    const bits = typeof previous.bits === "number" ? previous.bits : 16;
    if (subtype === "None") return { type: subtype };
    return subtype === "Flat" ? { type: subtype, bits, amplitude: 2 } : { type: subtype, bits };
  }
  return { ...previous, type: subtype };
}

/** Campi del form per un filtro o processor, dato il suo tipo e il sottotipo corrente. */
export function fieldsFor(type: string, parameters: Params): FormField[] {
  const sub = typeof parameters.type === "string" ? parameters.type : "";
  if (type === "Biquad") return BIQUAD_FIELDS[sub] ?? [];
  if (type === "BiquadCombo") return COMBO_FIELDS[sub] ?? [];
  if (type === "Conv") return CONV_FIELDS[sub] ?? [];
  if (type === "Dither") {
    if (sub === "None") return [];
    return sub === "Flat" ? [DITHER_BITS, num("amplitude", "Ampiezza", { min: 0, step: 0.1 })] : [DITHER_BITS];
  }
  return FILTER_FIELDS[type] ?? PROCESSOR_FIELDS[type] ?? [];
}

// ---------------------------------------------------------------------------
// Etichette e icone dei blocchi
// ---------------------------------------------------------------------------

export const TYPE_LABELS: Record<string, string> = {
  Biquad: "EQ",
  BiquadCombo: "EQ combinato",
  Conv: "FIR",
  Gain: "Guadagno",
  Delay: "Ritardo",
  Volume: "Volume",
  Loudness: "Loudness",
  Dither: "Dither",
  DiffEq: "DiffEq",
  Limiter: "Limiter",
  Compressor: "Compressore",
  NoiseGate: "Noise gate",
  RACE: "RACE",
};

/** I tipi che si modificano meglio nella vista EQ. */
export const EQ_TYPES: ReadonlySet<string> = new Set(["Biquad", "BiquadCombo"]);

export function glyphFor(type: string, parameters: Params = {}): GlyphName {
  const sub = typeof parameters.type === "string" ? parameters.type : "";
  switch (type) {
    case "Gain":
      return "gain";
    case "Delay":
      return "delay";
    case "Volume":
      return "volume";
    case "Loudness":
      return "loudness";
    case "Conv":
      return "fir";
    case "Dither":
      return "dither";
    case "DiffEq":
      return "diffeq";
    case "Limiter":
      return "limiter";
    case "Compressor":
      return "compressor";
    case "NoiseGate":
      return "gate";
    case "RACE":
      return "race";
    case "Biquad": {
      const lower = sub.toLowerCase();
      for (const g of ["peaking", "lowshelf", "highshelf", "notch", "highpass", "lowpass", "allpass", "bandpass"] as const) {
        if (lower.startsWith(g)) return g;
      }
      return "eq";
    }
    case "BiquadCombo":
      return sub.endsWith("Highpass") ? "highpass" : sub.endsWith("Lowpass") ? "lowpass" : "eq";
    default:
      return "generic";
  }
}

/** Sottotitolo di un blocco: tipo e sottotipo in italiano. */
export function typeLabel(type: string, parameters: Params = {}): string {
  const sub = typeof parameters.type === "string" ? parameters.type : "";
  if (type === "Biquad") return t(BIQUAD_LABELS[sub] ?? "EQ");
  if (type === "BiquadCombo") return t(COMBO_LABELS[sub] ?? "EQ combinato");
  if (type === "Conv") return `FIR · ${t(CONV_LABELS[sub] ?? sub)}`;
  return t(TYPE_LABELS[type] ?? type);
}

// ---------------------------------------------------------------------------
// Valore principale (modificabile direttamente sul blocco della Pipeline)
// ---------------------------------------------------------------------------

export interface PrimaryDef {
  /** Chiave del parametro. */
  key: string;
  /** Unità mostrata accanto al valore ("dB", "ms", ...). */
  unit: string;
  /** Passo della rotella e passo fine (Maiusc). */
  step: number;
  fine: number;
  /** Solo indicato, non modificabile dal blocco (il fader del Volume). */
  readonly?: boolean;
  min?: number;
}

const DELAY_STEPS: Record<string, { unit: string; step: number; fine: number }> = {
  ms: { unit: "ms", step: 0.01, fine: 0.001 },
  us: { unit: "µs", step: 1, fine: 0.1 },
  mm: { unit: "mm", step: 0.1, fine: 0.01 },
  samples: { unit: "campioni", step: 1, fine: 1 },
};

/** Valore principale di un filtro, o null se il tipo ne ha più di uno equivalente. */
export function primaryDef(type: string, parameters: Params = {}): PrimaryDef | null {
  switch (type) {
    case "Delay": {
      const d = DELAY_STEPS[String(parameters.unit ?? "ms")] ?? DELAY_STEPS.ms;
      return { key: "delay", min: 0, ...d, unit: t(d.unit) };
    }
    case "Gain":
      return parameters.scale === "linear"
        ? { key: "gain", unit: "", step: 0.01, fine: 0.001 }
        : { key: "gain", unit: "dB", step: 0.5, fine: 0.1 };
    case "Volume":
      return { key: "fader", unit: "", step: 0, fine: 0, readonly: true };
    case "Limiter":
      return { key: "clip_limit", unit: "dB", step: 0.5, fine: 0.1 };
    case "Loudness":
      return { key: "reference_level", unit: "dB", step: 1, fine: 0.5 };
    default:
      return null;
  }
}

const roundTo = (v: number, step: number) => {
  const digits = Math.max(0, Math.min(6, Math.ceil(-Math.log10(step || 1)) + 1));
  return Number(v.toFixed(digits));
};

/** Parametri con il valore principale sostituito (il numero è limitato al minimo del tipo). */
export function withPrimary(def: PrimaryDef, parameters: Params, value: number): Params {
  const v = def.min !== undefined ? Math.max(def.min, value) : value;
  return { ...parameters, [def.key]: roundTo(v, def.fine || def.step) };
}

/** Valore principale numerico attuale (null se non è un numero). */
export function primaryNumber(def: PrimaryDef, parameters: Params): number | null {
  const v = parameters[def.key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Valore dopo uno scatto della rotella (dir = +1 / -1). */
export function stepPrimary(def: PrimaryDef, base: number, dir: 1 | -1, fine: boolean): number {
  const s = fine ? def.fine : def.step;
  const next = def.min !== undefined ? Math.max(def.min, base + dir * s) : base + dir * s;
  return roundTo(next, def.fine || def.step);
}

/** Testo digitato (accetta la virgola) in numero, o null. */
export function parsePrimary(text: string): number | null {
  const t = text.trim().replace(",", ".").replace("−", "-");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
