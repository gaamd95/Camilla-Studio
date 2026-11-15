/**
 * Tipi della config di CamillaDSP v4 (ricavati da config.rs / dalle risposte
 * di GetConfigJson della 4.1.3). Ovunque `null` significa "valore predefinito".
 * I parametri specifici dei singoli filtri verranno raffinati in M2.
 */

export type Nullable<T> = T | null;

// ---------- Dispositivi ----------

export type SampleFormat =
  | "S16_LE"
  | "S24_3_LE"
  | "S24_4_RJ_LE"
  | "S24_4_LJ_LE"
  | "S32_LE"
  | "F32_LE"
  | "F64_LE"
  // nomi usati dalle versioni precedenti, ancora accettati in lettura
  | "S16LE"
  | "S24LE"
  | "S24LE3"
  | "S32LE"
  | "FLOAT32LE"
  | "FLOAT64LE";

export interface DeviceBase {
  type: string;
  channels: number;
  device?: Nullable<string>;
  format?: Nullable<SampleFormat>;
  labels?: Nullable<Array<Nullable<string>>>;
  /** Campi specifici del backend (Wasapi exclusive/loopback, File filename, ...). */
  [key: string]: unknown;
}

export type CaptureDevice = DeviceBase;
export type PlaybackDevice = DeviceBase;

export interface ResamplerConfig {
  type: "AsyncSinc" | "AsyncPoly" | "Synchronous";
  [key: string]: unknown;
}

export interface Devices {
  samplerate: number;
  chunksize: number;
  queuelimit?: Nullable<number>;
  silence_threshold?: Nullable<number>;
  silence_timeout?: Nullable<number>;
  capture: CaptureDevice;
  playback: PlaybackDevice;
  enable_rate_adjust?: Nullable<boolean>;
  target_level?: Nullable<number>;
  adjust_period?: Nullable<number>;
  resampler?: Nullable<ResamplerConfig>;
  capture_samplerate?: Nullable<number>;
  stop_on_rate_change?: Nullable<boolean>;
  rate_measure_interval?: Nullable<number>;
  volume_ramp_time?: Nullable<number>;
  volume_limit?: Nullable<number>;
  multithreaded?: Nullable<boolean>;
  worker_threads?: Nullable<number>;
}

// ---------- Filtri ----------

export type GainScale = "dB" | "linear";

export interface BiquadParameters {
  /** Sottotipo: Peaking, Lowshelf, Highpass, Free, ... */
  type: string;
  freq?: number;
  gain?: number;
  q?: number;
  slope?: number;
  bandwidth?: number;
  [key: string]: unknown;
}

export interface BiquadComboParameters {
  /** ButterworthHighpass, LinkwitzRileyLowpass, Tilt, FivePointPeq, GraphicEqualizer, ... */
  type: string;
  freq?: number;
  order?: number;
  gain?: number;
  [key: string]: unknown;
}

export interface ConvParameters {
  type: "Wav" | "Raw" | "Values" | "Dummy";
  filename?: string;
  channel?: Nullable<number>;
  format?: Nullable<string>;
  skip_bytes_lines?: Nullable<number>;
  read_bytes_lines?: Nullable<number>;
  values?: number[];
  length?: number;
}

export interface GainParameters {
  gain: number;
  inverted?: Nullable<boolean>;
  mute?: Nullable<boolean>;
  scale?: Nullable<GainScale>;
}

export interface DelayParameters {
  delay: number;
  unit?: Nullable<"ms" | "us" | "mm" | "samples">;
  subsample?: Nullable<boolean>;
}

interface FilterBase<T extends string, P> {
  type: T;
  description?: Nullable<string>;
  parameters: P;
}

export type BiquadFilter = FilterBase<"Biquad", BiquadParameters>;
export type BiquadComboFilter = FilterBase<"BiquadCombo", BiquadComboParameters>;
export type ConvFilter = FilterBase<"Conv", ConvParameters>;
export type GainFilter = FilterBase<"Gain", GainParameters>;
export type DelayFilter = FilterBase<"Delay", DelayParameters>;
export type OtherFilter = FilterBase<
  "Volume" | "Loudness" | "Dither" | "DiffEq" | "Limiter",
  Record<string, unknown>
>;

export type Filter =
  | BiquadFilter
  | BiquadComboFilter
  | ConvFilter
  | GainFilter
  | DelayFilter
  | OtherFilter;

// ---------- Mixer ----------

export interface MixerSource {
  channel: number;
  gain?: Nullable<number>;
  inverted?: Nullable<boolean>;
  mute?: Nullable<boolean>;
  scale?: Nullable<GainScale>;
}

export interface MixerMapping {
  dest: number;
  sources: MixerSource[];
  mute?: Nullable<boolean>;
}

export interface Mixer {
  description?: Nullable<string>;
  labels?: Nullable<Array<Nullable<string>>>;
  channels: { in: number; out: number };
  mapping: MixerMapping[];
}

// ---------- Processors ----------

export interface Processor {
  type: "Compressor" | "NoiseGate" | "RACE";
  description?: Nullable<string>;
  parameters: Record<string, unknown>;
}

// ---------- Pipeline ----------

export interface MixerStep {
  type: "Mixer";
  name: string;
  description?: Nullable<string>;
  bypassed?: Nullable<boolean>;
}

export interface FilterStep {
  type: "Filter";
  /** null = tutti i canali */
  channels?: Nullable<number[]>;
  names: string[];
  description?: Nullable<string>;
  bypassed?: Nullable<boolean>;
}

export interface ProcessorStep {
  type: "Processor";
  name: string;
  description?: Nullable<string>;
  bypassed?: Nullable<boolean>;
}

export type PipelineStep = MixerStep | FilterStep | ProcessorStep;

// ---------- Config ----------

export interface CamillaConfig {
  title?: Nullable<string>;
  description?: Nullable<string>;
  devices: Devices;
  filters?: Nullable<Record<string, Filter>>;
  mixers?: Nullable<Record<string, Mixer>>;
  processors?: Nullable<Record<string, Processor>>;
  pipeline?: Nullable<PipelineStep[]>;
}

// ---------- Valori restituiti dal websocket ----------

export type ProcessingState = "Running" | "Paused" | "Inactive" | "Starting" | "Stalled";

/** "None", "Done", ... oppure un oggetto come {"CaptureError": "..."}. */
export type StopReason = string | Record<string, unknown>;

export interface SignalLevels {
  playback_rms: number[];
  playback_peak: number[];
  capture_rms: number[];
  capture_peak: number[];
}

export interface Fader {
  volume: number;
  mute: boolean;
}

export interface ChannelLabels {
  playback: Nullable<Array<Nullable<string>>>;
  capture: Nullable<Array<Nullable<string>>>;
}

/** Livello che CamillaDSP riporta per il silenzio digitale. */
export const SILENCE_DB = -1000;

export const FADER_NAMES = ["Main", "Aux1", "Aux2", "Aux3", "Aux4"] as const;
