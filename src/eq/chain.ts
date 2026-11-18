// Camilla Studio - risposta complessiva di un canale di uscita lungo la pipeline.
//
// Per un canale di uscita si risale la pipeline all'indietro (per sapere su
// quale canale si è a ogni passo: i mixer cambiano la numerazione) e si
// raccolgono, in ordine di elaborazione, i contributi di mixer e filtri.
//
// APPROSSIMAZIONE SUI MIXER. Un mixer contribuisce con il guadagno (e
// l'eventuale inversione) della sorgente mappata sulla destinazione seguita.
// Se la destinazione somma più sorgenti, una sola curva non può descrivere la
// somma (dipende da quanto i segnali d'ingresso sono correlati): la curva
// mostrata è la funzione di trasferimento dalla PRIMA sorgente non in mute
// verso l'uscita, le altre sorgenti sono ignorate e il canale porta un avviso.
// Per un segnale mono identico su N sorgenti con lo stesso guadagno il livello
// reale è 20·log10(N) dB più alto di quello disegnato.

import type {
  CamillaConfig,
  ConvParameters,
  DelayParameters,
  Filter,
  FilterStep,
  GainParameters,
  Mixer,
  MixerSource,
} from "../types/camilla.ts";
import { makeBiquad } from "./biquad.ts";
import type { BiquadParameters } from "./biquad.ts";
import { accumulateBiquadResponse } from "./biquad.ts";
import { makeBiquadCombo } from "./biquadcombo.ts";
import type { BiquadComboParameters } from "./biquadcombo.ts";
import { MIN_DB, dbToLin, unityResponse, unwrapPhaseDeg } from "./freq.ts";
import type { ComplexResponse } from "./freq.ts";
import { t } from "../i18n/index.ts";

/** Curva di un FIR come la restituisce `GET /api/fir`. */
export interface FirCurve {
  samplerate: number;
  f: ArrayLike<number>;
  /** dB */
  magnitude: ArrayLike<number>;
  /** gradi, senza il ritardo di bulk */
  phase: ArrayLike<number>;
}

export type FirState =
  | { status: "loading" }
  | { status: "ok"; curve: FirCurve }
  | { status: "missing" | "error"; message: string };

/** Chiave con cui la GUI tiene le curve dei FIR: file + canale del wav. */
export function firKey(parameters: Pick<ConvParameters, "filename" | "channel">): string {
  return `${parameters.filename ?? ""}|${parameters.channel ?? 0}`;
}

export type ChainItemKind = "mixer" | "eq" | "gain" | "delay" | "fir" | "other";

export interface ChainItem {
  /** Univoco nella catena: `<indice dello step>:<nome>`. */
  id: string;
  stepIndex: number;
  /** Nome del filtro o del mixer. */
  name: string;
  kind: ChainItemKind;
  /** Il filtro della config (assente per i mixer). */
  filter?: Filter;
  /** Lo step è in bypass: il contributo non entra nel totale. */
  bypassed: boolean;
  /** Il filtro agisce anche su altri canali o in altri punti: modificarlo ha effetto anche lì. */
  shared: boolean;
  /** Canali di uscita toccati da questo filtro (compreso quello della catena). */
  usedByOutputs: number[];
  /** Risposta sulla griglia; null se non si può o non si deve disegnare. */
  response: ComplexResponse | null;
  /** Perché manca la risposta, o altra nota per l'utente. */
  note?: string;
}

export interface ChannelChain {
  channel: number;
  /** Canale d'ingresso da cui parte il percorso seguito (null se l'uscita è muta). */
  sourceChannel: number | null;
  /** Contributi in ordine di elaborazione. */
  items: ChainItem[];
  warnings: string[];
}

export interface ChainOptions {
  /** Curve dei FIR già caricate, per `firKey`. */
  fir?: Readonly<Record<string, FirState | undefined>>;
}

const TWO_PI = 2 * Math.PI;
/** Oltre questa lunghezza un Conv `Values` non viene valutato nel browser. */
const MAX_INLINE_TAPS = 4096;

// ---------------------------------------------------------------------------
// Contributi elementari
// ---------------------------------------------------------------------------

/** Risposta costante: guadagno reale, negativo se la polarità è invertita. */
export function scalarResponse(n: number, factor: number): ComplexResponse {
  return { re: new Float64Array(n).fill(factor), im: new Float64Array(n) };
}

/** Fattore lineare di una sorgente di mixer o di un filtro Gain. */
export function gainFactor(parameters: {
  gain?: number | null;
  inverted?: boolean | null;
  mute?: boolean | null;
  scale?: "dB" | "linear" | null;
}): number {
  if (parameters.mute) return 0;
  const gain = parameters.gain ?? 0;
  const linear = parameters.scale === "linear" ? gain : dbToLin(gain);
  return parameters.inverted ? -linear : linear;
}

/** Ritardo di un filtro Delay in campioni (stesse regole di CamillaDSP). */
export function delaySamples(parameters: DelayParameters, samplerate: number): number {
  let samples: number;
  switch (parameters.unit ?? "ms") {
    case "us":
      samples = (parameters.delay / 1e6) * samplerate;
      break;
    case "mm":
      samples = ((parameters.delay / 1000) * samplerate) / 343;
      break;
    case "samples":
      samples = parameters.delay;
      break;
    default:
      samples = (parameters.delay / 1000) * samplerate;
  }
  return parameters.subsample ? samples : Math.round(samples);
}

/** Ritardo puro: modulo 1, fase lineare. */
export function delayResponse(
  freqs: ArrayLike<number>,
  samples: number,
  samplerate: number,
): ComplexResponse {
  const n = freqs.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const k = (TWO_PI * samples) / samplerate;
  for (let i = 0; i < n; i++) {
    re[i] = Math.cos(k * freqs[i]);
    im[i] = -Math.sin(k * freqs[i]);
  }
  return { re, im };
}

/** Risposta di un FIR corto dato come elenco di coefficienti (Conv `Values`). */
export function tapsResponse(
  taps: ArrayLike<number>,
  freqs: ArrayLike<number>,
  samplerate: number,
): ComplexResponse {
  const n = freqs.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = (TWO_PI * freqs[i]) / samplerate;
    let sr = 0;
    let si = 0;
    for (let t = 0; t < taps.length; t++) {
      sr += taps[t] * Math.cos(w * t);
      si -= taps[t] * Math.sin(w * t);
    }
    re[i] = sr;
    im[i] = si;
  }
  return { re, im };
}

/**
 * Porta la curva di un FIR sulla griglia del grafico (interpolazione lineare
 * in log-frequenza di dB e fase srotolata).
 *
 * CamillaDSP ignora la frequenza di campionamento scritta nel wav e usa i
 * coefficienti così come sono: se è diversa da quella della config la risposta
 * reale risulta scalata in frequenza di `configSamplerate / curve.samplerate`,
 * ed è così che viene disegnata.
 */
export function firOntoGrid(
  curve: FirCurve,
  freqs: ArrayLike<number>,
  configSamplerate: number,
): ComplexResponse {
  const n = freqs.length;
  const m = Math.min(curve.f.length, curve.magnitude.length, curve.phase.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  if (m === 0) return { re: re.fill(1), im };
  const scale = configSamplerate / curve.samplerate;
  const logF = new Float64Array(m);
  for (let i = 0; i < m; i++) logF[i] = Math.log(curve.f[i] * scale);
  const phase = unwrapPhaseDeg(curve.phase);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.log(freqs[i]);
    let db: number;
    let deg: number;
    if (x <= logF[0]) {
      db = curve.magnitude[0];
      deg = phase[0];
    } else if (x >= logF[m - 1]) {
      db = x > logF[m - 1] + 1e-9 ? MIN_DB : curve.magnitude[m - 1];
      deg = phase[m - 1];
    } else {
      while (j < m - 2 && logF[j + 1] < x) j++;
      const t = (x - logF[j]) / (logF[j + 1] - logF[j]);
      db = curve.magnitude[j] + t * (curve.magnitude[j + 1] - curve.magnitude[j]);
      deg = phase[j] + t * (phase[j + 1] - phase[j]);
    }
    const magnitude = db <= MIN_DB ? 0 : dbToLin(db);
    const rad = (deg * Math.PI) / 180;
    re[i] = magnitude * Math.cos(rad);
    im[i] = magnitude * Math.sin(rad);
  }
  return { re, im };
}

// ---------------------------------------------------------------------------
// Percorso lungo la pipeline
// ---------------------------------------------------------------------------

/** Numero di canali prima di ogni step (indice = step) e dopo l'ultimo (indice = lunghezza). */
export function channelCounts(config: CamillaConfig): number[] {
  const pipeline = config.pipeline ?? [];
  const counts: number[] = [config.devices.capture.channels];
  for (const step of pipeline) {
    let count = counts[counts.length - 1];
    if (step.type === "Mixer" && !step.bypassed) {
      count = config.mixers?.[step.name]?.channels.out ?? count;
    }
    counts.push(count);
  }
  return counts;
}

/** Canali su cui agisce uno step Filter, dato il numero di canali in quel punto. */
export function stepChannels(step: FilterStep, channelCount: number): number[] {
  if (step.channels === null || step.channels === undefined) {
    return Array.from({ length: channelCount }, (_, i) => i);
  }
  return step.channels;
}

interface Hop {
  stepIndex: number;
  /** Canale su cui si trova il segnale all'USCITA dello step. */
  channel: number;
  /** Solo per i mixer attivi: sorgente seguita (null = destinazione muta). */
  source?: MixerSource | null;
  /** Solo per i mixer attivi: quante sorgenti non in mute somma la destinazione. */
  sourceCount?: number;
}

function activeSources(mixer: Mixer, dest: number): MixerSource[] {
  const sources: MixerSource[] = [];
  for (const mapping of mixer.mapping) {
    if (mapping.dest !== dest || mapping.mute) continue;
    for (const source of mapping.sources) if (!source.mute) sources.push(source);
  }
  return sources;
}

/** Risale la pipeline da un canale di uscita; il risultato è in ordine di elaborazione. */
function tracePath(config: CamillaConfig, outChannel: number): { hops: Hop[]; input: number | null } {
  const pipeline = config.pipeline ?? [];
  const hops: Hop[] = [];
  let channel: number | null = outChannel;
  for (let i = pipeline.length - 1; i >= 0 && channel !== null; i--) {
    const step = pipeline[i];
    if (step.type === "Mixer" && !step.bypassed) {
      const mixer = config.mixers?.[step.name];
      if (!mixer) continue;
      const sources = activeSources(mixer, channel);
      const source = sources[0] ?? null;
      hops.push({ stepIndex: i, channel, source, sourceCount: sources.length });
      channel = source ? source.channel : null;
    } else {
      hops.push({ stepIndex: i, channel });
    }
  }
  hops.reverse();
  return { hops, input: channel };
}

/**
 * Per ogni filtro: in quanti punti (step × canale) viene usato, e quali canali
 * di uscita attraversa.
 */
function filterUsage(config: CamillaConfig): Map<string, { uses: number; outputs: Set<number> }> {
  const usage = new Map<string, { uses: number; outputs: Set<number> }>();
  const pipeline = config.pipeline ?? [];
  const counts = channelCounts(config);
  const entry = (name: string) => {
    let e = usage.get(name);
    if (!e) usage.set(name, (e = { uses: 0, outputs: new Set() }));
    return e;
  };
  pipeline.forEach((step, i) => {
    if (step.type !== "Filter") return;
    const channels = stepChannels(step, counts[i]).length;
    for (const name of step.names) entry(name).uses += channels;
  });
  const outputs = counts[counts.length - 1];
  for (let out = 0; out < outputs; out++) {
    for (const hop of tracePath(config, out).hops) {
      const step = pipeline[hop.stepIndex];
      if (step.type !== "Filter") continue;
      if (!stepChannels(step, counts[hop.stepIndex]).includes(hop.channel)) continue;
      for (const name of step.names) entry(name).outputs.add(out);
    }
  }
  return usage;
}

/** Canali di uscita (in ordine) attraversati da un filtro; vuoto se non è nella pipeline. */
export function filterOutputs(config: CamillaConfig, name: string): number[] {
  const used = filterUsage(config).get(name);
  return used ? [...used.outputs].sort((a, b) => a - b) : [];
}

/** In quanti punti della pipeline (step × canale) è usato un filtro. */
export function filterUseCount(config: CamillaConfig, name: string): number {
  return filterUsage(config).get(name)?.uses ?? 0;
}

// ---------------------------------------------------------------------------
// Risposta dei singoli filtri
// ---------------------------------------------------------------------------

interface FilterContribution {
  kind: ChainItemKind;
  response: ComplexResponse | null;
  note?: string;
  warning?: string;
}

function filterContribution(
  name: string,
  filter: Filter,
  freqs: ArrayLike<number>,
  samplerate: number,
  options: ChainOptions,
): FilterContribution {
  const n = freqs.length;
  switch (filter.type) {
    case "Biquad": {
      const made = makeBiquad(samplerate, filter.parameters as unknown as BiquadParameters);
      if (!made.ok) return { kind: "eq", response: null, note: made.error, warning: `${name}: ${made.error}` };
      const response = unityResponse(n);
      accumulateBiquadResponse(response, made.value, freqs, samplerate);
      return { kind: "eq", response };
    }
    case "BiquadCombo": {
      const made = makeBiquadCombo(samplerate, filter.parameters as unknown as BiquadComboParameters);
      if (!made.ok) return { kind: "eq", response: null, note: made.error, warning: `${name}: ${made.error}` };
      const response = unityResponse(n);
      for (const c of made.value.coeffs) accumulateBiquadResponse(response, c, freqs, samplerate);
      return { kind: "eq", response };
    }
    case "Gain":
      return { kind: "gain", response: scalarResponse(n, gainFactor(filter.parameters as GainParameters)) };
    case "Delay":
      return {
        kind: "delay",
        response: delayResponse(freqs, delaySamples(filter.parameters as DelayParameters, samplerate), samplerate),
      };
    case "Conv": {
      const p = filter.parameters as ConvParameters;
      if (p.type === "Dummy") return { kind: "fir", response: unityResponse(n), note: t("Dummy: impulso unitario") };
      if (p.type === "Values") {
        const values = p.values ?? [];
        if (values.length > MAX_INLINE_TAPS) {
          return { kind: "fir", response: null, note: t("{n} coefficienti: curva non calcolata", { n: values.length }) };
        }
        return { kind: "fir", response: tapsResponse(values, freqs, samplerate) };
      }
      if (p.type === "Raw") {
        return { kind: "fir", response: null, note: t("Conv Raw: curva non ancora disponibile") };
      }
      const state = options.fir?.[firKey(p)];
      if (!state || state.status === "loading") {
        return { kind: "fir", response: null, note: t("curva del FIR in caricamento") };
      }
      if (state.status !== "ok") {
        return { kind: "fir", response: null, note: state.message, warning: `${name}: ${state.message}` };
      }
      const response = firOntoGrid(state.curve, freqs, samplerate);
      if (state.curve.samplerate !== samplerate) {
        const message =
          t("il wav è a {a} Hz ma la config lavora a {b} Hz: ", { a: state.curve.samplerate, b: samplerate }) +
          t("CamillaDSP usa i coefficienti così come sono, la risposta risulta scalata in frequenza");
        return { kind: "fir", response, note: message, warning: `${name}: ${message}` };
      }
      return { kind: "fir", response };
    }
    default:
      return { kind: "other", response: null, note: `${filter.type}: ${t("non rappresentato nel grafico")}` };
  }
}

// ---------------------------------------------------------------------------
// Catena di un canale
// ---------------------------------------------------------------------------

/** Numero di canali di uscita della pipeline (quelli del dispositivo di riproduzione). */
export function outputChannelCount(config: CamillaConfig): number {
  return config.devices.playback.channels;
}

/** Contributi, in ordine di elaborazione, che formano la risposta di un canale di uscita. */
export function computeChannelChain(
  config: CamillaConfig,
  channel: number,
  freqs: ArrayLike<number>,
  options: ChainOptions = {},
): ChannelChain {
  const samplerate = config.devices.samplerate;
  const pipeline = config.pipeline ?? [];
  const counts = channelCounts(config);
  const usage = filterUsage(config);
  const { hops, input } = tracePath(config, channel);
  const items: ChainItem[] = [];
  const warnings: string[] = [];
  const n = freqs.length;
  const seen = new Map<string, number>();

  for (const hop of hops) {
    const step = pipeline[hop.stepIndex];
    if (step.type === "Mixer") {
      if (step.bypassed) continue;
      const source = hop.source ?? null;
      const item: ChainItem = {
        id: `${hop.stepIndex}:${step.name}`,
        stepIndex: hop.stepIndex,
        name: step.name,
        kind: "mixer",
        bypassed: false,
        shared: false,
        usedByOutputs: [channel],
        response: scalarResponse(n, source ? gainFactor(source) : 0),
      };
      if (!source) {
        item.note = t("nessuna sorgente attiva: canale muto");
        warnings.push(t("Il mixer \"{name}\" non manda alcun segnale a questo canale.", { name: step.name }));
      } else if ((hop.sourceCount ?? 1) > 1) {
        item.note = t("somma {n} ingressi: curva riferita a In {ch}", { n: hop.sourceCount ?? 0, ch: source.channel + 1 });
        warnings.push(
          t("Il mixer \"{name}\" somma {n} ingressi su questo canale: la curva è ", { name: step.name, n: hop.sourceCount ?? 0 }) +
            t("riferita al solo In {ch}, il livello reale dipende dal segnale.", { ch: source.channel + 1 }),
        );
      }
      items.push(item);
    } else if (step.type === "Filter") {
      if (!stepChannels(step, counts[hop.stepIndex]).includes(hop.channel)) continue;
      for (const name of step.names) {
        const filter = config.filters?.[name];
        if (!filter) {
          warnings.push(t("Il filtro \"{name}\" è nella pipeline ma non è definito.", { name }));
          continue;
        }
        const contribution = filterContribution(name, filter, freqs, samplerate, options);
        if (contribution.warning && !step.bypassed) warnings.push(contribution.warning);
        const used = usage.get(name);
        // lo stesso filtro due volte nello stesso step: id comunque univoci
        const repeat = seen.get(`${hop.stepIndex}:${name}`) ?? 0;
        seen.set(`${hop.stepIndex}:${name}`, repeat + 1);
        items.push({
          id: repeat === 0 ? `${hop.stepIndex}:${name}` : `${hop.stepIndex}:${name}#${repeat}`,
          stepIndex: hop.stepIndex,
          name,
          kind: contribution.kind,
          filter,
          bypassed: Boolean(step.bypassed),
          shared: (used?.uses ?? 1) > 1,
          usedByOutputs: used ? [...used.outputs].sort((a, b) => a - b) : [channel],
          response: contribution.response,
          note: contribution.note,
        });
      }
    } else if (!step.bypassed) {
      warnings.push(t("Il processore \"{name}\" non è lineare: non compare nella curva.", { name: step.name }));
    }
  }

  return { channel, sourceChannel: input, items, warnings: [...new Set(warnings)] };
}

export interface CombineOptions {
  /** Includi i FIR (predefinito: sì). */
  fir?: boolean;
  /** Includi la fase dei Delay (predefinito: no, renderebbe la fase illeggibile). */
  delay?: boolean;
  /** Elementi da lasciare fuori, per id. */
  exclude?: ReadonlySet<string>;
  /**
   * Includi i guadagni piatti: filtri Gain e guadagni dei mixer (predefinito: sì).
   * La vista EQ li esclude: alzano o abbassano tutto allo stesso modo, non danno forma alla curva.
   */
  gains?: boolean;
}

/** Prodotto dei contributi attivi di una catena: la risposta totale del canale. */
export function combineChain(chain: ChannelChain, n: number, options: CombineOptions = {}): ComplexResponse {
  const includeFir = options.fir ?? true;
  const includeDelay = options.delay ?? false;
  const includeGains = options.gains ?? true;
  const total = unityResponse(n);
  const { re, im } = total;
  for (const item of chain.items) {
    if (item.bypassed || !item.response) continue;
    if (item.kind === "fir" && !includeFir) continue;
    if (item.kind === "delay" && !includeDelay) continue;
    // guadagni piatti esclusi, ma non il silenzio: un Gain in mute o un mixer senza sorgenti azzerano il canale
    if ((item.kind === "gain" || item.kind === "mixer") && !includeGains && Math.hypot(item.response.re[0] ?? 1, item.response.im[0] ?? 0) > 1e-9) continue;
    if (options.exclude?.has(item.id)) continue;
    const r = item.response;
    for (let i = 0; i < n; i++) {
      const xr = re[i];
      const xi = im[i];
      re[i] = xr * r.re[i] - xi * r.im[i];
      im[i] = xr * r.im[i] + xi * r.re[i];
    }
  }
  return total;
}

/** True se nella catena c'è almeno un FIR attivo con la curva disponibile. */
export function chainHasFir(chain: ChannelChain): boolean {
  return chain.items.some((item) => item.kind === "fir" && !item.bypassed && item.response !== null);
}
