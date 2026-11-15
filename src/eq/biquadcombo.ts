// Camilla Studio - BiquadCombo: combinations of biquad sections.
//
// Port of CamillaDSP v4.1.3 src/filters/biquadcombo.rs
// (Copyright (C) Henrik Enquist, GPL-3.0 / MPL-2.0).

import type { BiquadCoefficients, BiquadParameters } from './biquad.ts';
import { biquadCoefficients, biquadResponse } from './biquad.ts';
import type { FrequencyResponse, Result } from './freq.ts';
import { err, ok } from './freq.ts';

/** Parameters of a CamillaDSP `BiquadCombo` filter, same field names as the config. */
export type BiquadComboParameters =
  | {
      type:
        | 'LinkwitzRileyHighpass'
        | 'LinkwitzRileyLowpass'
        | 'ButterworthHighpass'
        | 'ButterworthLowpass';
      freq: number;
      order: number;
    }
  | { type: 'Tilt'; gain: number }
  | {
      type: 'FivePointPeq';
      fls: number;
      qls: number;
      gls: number;
      fp1: number;
      qp1: number;
      gp1: number;
      fp2: number;
      qp2: number;
      gp2: number;
      fp3: number;
      qp3: number;
      gp3: number;
      fhs: number;
      qhs: number;
      ghs: number;
    }
  | {
      type: 'GraphicEqualizer';
      freq_min?: number | null;
      freq_max?: number | null;
      gains: number[];
    };

export type BiquadComboType = BiquadComboParameters['type'];

export const BIQUAD_COMBO_TYPES: readonly BiquadComboType[] = [
  'LinkwitzRileyHighpass',
  'LinkwitzRileyLowpass',
  'ButterworthHighpass',
  'ButterworthLowpass',
  'Tilt',
  'FivePointPeq',
  'GraphicEqualizer',
];

const GEQ_DEFAULT_FREQ_MIN = 20.0;
const GEQ_DEFAULT_FREQ_MAX = 20000.0;

interface Loose {
  type: string;
  [key: string]: unknown;
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && !Number.isNaN(v);
}

/** `order` is a usize in CamillaDSP: it must be a non-negative integer. */
function isOrder(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/**
 * BiquadCombo::butterworth_q - Q values of the second order sections.
 * An odd order adds a first order section, marked with q = -1.
 */
export function butterworthQ(order: number): number[] {
  const odd = order % 2 !== 0;
  const nSo = Math.floor(order / 2);
  const qvalues: number[] = [];
  for (let n = 0; n < nSo; n++) {
    const q = 1.0 / (2.0 * Math.sin((Math.PI / order) * (n + 0.5)));
    qvalues.push(q);
  }
  if (odd) qvalues.push(-1.0);
  return qvalues;
}

/** BiquadCombo::linkwitzriley_q - two cascaded Butterworth filters of half the order. */
export function linkwitzRileyQ(order: number): number[] {
  const qTemp = butterworthQ(Math.floor(order / 2));
  let qvalues: number[];
  if (order % 4 !== 0) {
    qTemp.pop();
    qvalues = qTemp.concat(qTemp);
    qvalues.push(0.5);
  } else {
    qvalues = qTemp.concat(qTemp);
  }
  return qvalues;
}

function makeHighpass(freq: number, qvalues: number[]): BiquadParameters[] {
  return qvalues.map(
    (q): BiquadParameters =>
      q >= 0.0 ? { type: 'Highpass', freq, q } : { type: 'HighpassFO', freq },
  );
}

function makeLowpass(freq: number, qvalues: number[]): BiquadParameters[] {
  return qvalues.map(
    (q): BiquadParameters =>
      q >= 0.0 ? { type: 'Lowpass', freq, q } : { type: 'LowpassFO', freq },
  );
}

function makeTilt(gain: number): BiquadParameters[] {
  const gainLow = -gain / 2.0;
  const gainHigh = gain / 2.0;
  return [
    { type: 'Lowshelf', freq: 110.0, q: 0.35, gain: gainLow },
    { type: 'Highshelf', freq: 3500.0, q: 0.35, gain: gainHigh },
  ];
}

function makePeq5(fAll: number[], qAll: number[], gAll: number[]): BiquadParameters[] {
  const filters: BiquadParameters[] = [];
  for (let n = 0; n < 5; n++) {
    const freq = fAll[n];
    const q = qAll[n];
    const gain = gAll[n];
    if (Math.abs(q) > 0.001) {
      if (n === 0) filters.push({ type: 'Lowshelf', freq, q, gain });
      else if (n === 4) filters.push({ type: 'Highshelf', freq, q, gain });
      else filters.push({ type: 'Peaking', freq, q, gain });
    }
  }
  return filters;
}

// CamillaDSP does the graphic equalizer math in f32, mirrored here with fround.
const f32 = Math.fround;

function makeGraphic(freqMin: number, freqMax: number, gains: readonly number[]): BiquadParameters[] {
  const bands = gains.length;
  const filters: BiquadParameters[] = [];
  const fMinLog = f32(Math.log2(f32(freqMin)));
  const fMaxLog = f32(Math.log2(f32(freqMax)));
  const bw = f32(f32(fMaxLog - fMinLog) / f32(bands));
  for (let band = 0; band < bands; band++) {
    const gain = f32(gains[band]);
    if (Math.abs(gain) > f32(0.001)) {
      const freqLog = f32(fMinLog + f32(f32(band + 0.5) * bw));
      const freq = f32(Math.pow(2.0, freqLog));
      filters.push({ type: 'Peaking', freq, bandwidth: bw, gain });
    }
  }
  return filters;
}

function geqFreqMin(p: Loose): number {
  return isNum(p.freq_min) ? f32(p.freq_min) : GEQ_DEFAULT_FREQ_MIN;
}

function geqFreqMax(p: Loose): number {
  return isNum(p.freq_max) ? f32(p.freq_max) : GEQ_DEFAULT_FREQ_MAX;
}

const PEQ5_FIELDS = [
  'fls',
  'qls',
  'gls',
  'fp1',
  'qp1',
  'gp1',
  'fp2',
  'qp2',
  'gp2',
  'fp3',
  'qp3',
  'gp3',
  'fhs',
  'qhs',
  'ghs',
] as const;

function checkShape(p: Loose): string | null {
  if (p === null || typeof p !== 'object') return 'Invalid biquad combo parameters';
  switch (p.type) {
    case 'LinkwitzRileyHighpass':
    case 'LinkwitzRileyLowpass':
    case 'ButterworthHighpass':
    case 'ButterworthLowpass':
      if (!isNum(p.freq)) return `${p.type}: missing or invalid field 'freq'`;
      if (!isOrder(p.order)) return `${p.type}: 'order' must be a non-negative integer`;
      return null;
    case 'Tilt':
      if (!isNum(p.gain)) return `${p.type}: missing or invalid field 'gain'`;
      return null;
    case 'FivePointPeq':
      for (const n of PEQ5_FIELDS) {
        if (!isNum(p[n])) return `${p.type}: missing or invalid field '${n}'`;
      }
      return null;
    case 'GraphicEqualizer':
      if (!Array.isArray(p.gains) || !p.gains.every(isNum))
        return `${p.type}: 'gains' must be a list of numbers`;
      return null;
    default:
      return `Unknown biquad combo type '${String(p.type)}'`;
  }
}

/**
 * BiquadCombo::from_config - expand a combo into the Biquad sections CamillaDSP
 * builds for it. No validation; an unknown type gives an empty list.
 * (The sample rate is not needed here, the sections carry plain frequencies.)
 */
export function comboSections(parameters: BiquadComboParameters): BiquadParameters[] {
  const p = parameters as unknown as Loose;
  switch (p.type) {
    case 'LinkwitzRileyHighpass':
      return makeHighpass(p.freq as number, linkwitzRileyQ(p.order as number));
    case 'LinkwitzRileyLowpass':
      return makeLowpass(p.freq as number, linkwitzRileyQ(p.order as number));
    case 'ButterworthHighpass':
      return makeHighpass(p.freq as number, butterworthQ(p.order as number));
    case 'ButterworthLowpass':
      return makeLowpass(p.freq as number, butterworthQ(p.order as number));
    case 'Tilt':
      return makeTilt(p.gain as number);
    case 'FivePointPeq':
      return makePeq5(
        [p.fls, p.fp1, p.fp2, p.fp3, p.fhs] as number[],
        [p.qls, p.qp1, p.qp2, p.qp3, p.qhs] as number[],
        [p.gls, p.gp1, p.gp2, p.gp3, p.ghs] as number[],
      );
    case 'GraphicEqualizer':
      return makeGraphic(geqFreqMin(p), geqFreqMax(p), (p.gains as number[]) ?? []);
    default:
      return [];
  }
}

/**
 * biquadcombo::validate_config - the same checks and messages as CamillaDSP.
 * Returns the error message, or null if valid.
 */
export function validateBiquadCombo(
  samplerate: number,
  parameters: BiquadComboParameters,
): string | null {
  const p = parameters as unknown as Loose;
  const shape = checkShape(p);
  if (shape !== null) return shape;
  if (!(samplerate > 0)) return 'Samplerate must be > 0';

  const maxfreq = samplerate / 2.0;
  switch (p.type) {
    case 'LinkwitzRileyHighpass':
    case 'LinkwitzRileyLowpass': {
      const freq = p.freq as number;
      const order = p.order as number;
      if (freq <= 0.0) return 'Frequency must be > 0';
      else if (freq >= maxfreq) return 'Frequency must be < samplerate/2';
      if (order % 2 > 0 || order === 0) return 'LR order must be an even non-zero number';
      return null;
    }
    case 'ButterworthHighpass':
    case 'ButterworthLowpass': {
      const freq = p.freq as number;
      if (freq <= 0.0) return 'Frequency must be > 0';
      else if (freq >= maxfreq) return 'Frequency must be < samplerate/2';
      if (p.order === 0) return 'Butterworth order must be larger than zero';
      return null;
    }
    case 'Tilt': {
      const gain = p.gain as number;
      if (gain <= -100.0) return 'Gain must be > -100';
      else if (gain >= 100.0) return 'Gain must be < 100';
      return null;
    }
    case 'FivePointPeq': {
      const n = (k: string) => p[k] as number;
      if (
        n('qls') <= 0.0 ||
        n('qhs') <= 0.0 ||
        n('qp1') <= 0.0 ||
        n('qp2') <= 0.0 ||
        n('qp3') <= 0.0
      ) {
        return 'All Q-values must be > 0';
      } else if (
        n('fls') >= maxfreq ||
        n('fhs') >= maxfreq ||
        n('fp1') >= maxfreq ||
        n('fp2') >= maxfreq ||
        n('fp3') >= maxfreq
      ) {
        // The message is CamillaDSP's own (it does not match the check).
        return 'All frequencies must be > 0';
      }
      return null;
    }
    case 'GraphicEqualizer': {
      const freqMin = geqFreqMin(p);
      const freqMax = geqFreqMax(p);
      const maxfreq32 = f32(maxfreq);
      if (freqMin <= 0.0 || freqMax <= 0.0) return 'Min and max requencies must be > 0';
      else if (freqMin >= maxfreq32 || freqMax >= maxfreq32)
        return 'Min and max frequencies must be < samplerate/2';
      if (freqMin >= freqMax) return 'Min frequency must be lower than max frequency';
      for (const gain of p.gains as number[]) {
        const g = f32(gain);
        if (g > 40.0 || g < -40.0) return 'Equalizer gains must be withing +- 40 dB';
      }
      return null;
    }
    default:
      return `Unknown biquad combo type '${String(p.type)}'`;
  }
}

/** A BiquadCombo expanded into its biquad sections. */
export interface BiquadComboSections {
  /** The equivalent Biquad configs, in processing order. */
  sections: BiquadParameters[];
  /** The coefficients of each section. */
  coeffs: BiquadCoefficients[];
}

/** Coefficients of every section of a combo, without validation. */
export function comboCoefficients(
  samplerate: number,
  parameters: BiquadComboParameters,
): BiquadCoefficients[] {
  return comboSections(parameters).map((s) => biquadCoefficients(samplerate, s));
}

/** Validate a BiquadCombo config and expand it into biquad sections. */
export function makeBiquadCombo(
  samplerate: number,
  parameters: BiquadComboParameters,
): Result<BiquadComboSections> {
  const error = validateBiquadCombo(samplerate, parameters);
  if (error !== null) return err(error);
  const sections = comboSections(parameters);
  const coeffs = sections.map((s) => biquadCoefficients(samplerate, s));
  return ok({ sections, coeffs });
}

/** Validate a BiquadCombo config and evaluate its response at the given frequencies. */
export function evalBiquadCombo(
  samplerate: number,
  parameters: BiquadComboParameters,
  freqs: ArrayLike<number>,
): Result<FrequencyResponse> {
  const made = makeBiquadCombo(samplerate, parameters);
  if (!made.ok) return made;
  return ok(biquadResponse(made.value.coeffs, freqs, samplerate));
}
