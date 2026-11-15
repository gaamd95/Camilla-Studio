// Camilla Studio - Biquad coefficient calculation.
//
// Port of CamillaDSP v4.1.3 src/filters/biquad.rs
// (Copyright (C) Henrik Enquist, GPL-3.0 / MPL-2.0), kept line by line so the
// curve drawn by the GUI is the one CamillaDSP actually applies.
// PrcFmt is f64 in the default CamillaDSP build, which matches JS numbers.

import type { ComplexResponse, FrequencyResponse, Result } from './freq.ts';
import { err, ok, toMagnitudePhase, unityResponse } from './freq.ts';

/** Normalized biquad coefficients (a0 == 1). */
export interface BiquadCoefficients {
  a1: number;
  a2: number;
  b0: number;
  b1: number;
  b2: number;
}

type WithQ = { q: number };
type WithBandwidth = { bandwidth: number };
type WithSlope = { slope: number };

/**
 * Parameters of a CamillaDSP `Biquad` filter, same field names as the config.
 * Peaking/Notch/Bandpass/Allpass take `q` or `bandwidth`, the shelves take
 * `q` or `slope`. As in CamillaDSP (serde untagged enums), `q` wins if both
 * are present.
 */
export type BiquadParameters =
  | { type: 'Free'; a1: number; a2: number; b0: number; b1: number; b2: number }
  | { type: 'Highpass' | 'Lowpass'; freq: number; q: number }
  | ({ type: 'Peaking'; freq: number; gain: number } & (WithQ | WithBandwidth))
  | ({ type: 'Highshelf' | 'Lowshelf'; freq: number; gain: number } & (WithQ | WithSlope))
  | { type: 'HighshelfFO' | 'LowshelfFO'; freq: number; gain: number }
  | { type: 'HighpassFO' | 'LowpassFO' | 'AllpassFO'; freq: number }
  | ({ type: 'Allpass' | 'Bandpass' | 'Notch'; freq: number } & (WithQ | WithBandwidth))
  | {
      type: 'GeneralNotch';
      freq_p: number;
      freq_z: number;
      q_p: number;
      normalize_at_dc?: boolean | null;
    }
  | {
      type: 'LinkwitzTransform';
      freq_act: number;
      q_act: number;
      freq_target: number;
      q_target: number;
    };

export type BiquadType = BiquadParameters['type'];

export const BIQUAD_TYPES: readonly BiquadType[] = [
  'Free',
  'Highpass',
  'Lowpass',
  'Peaking',
  'Highshelf',
  'HighshelfFO',
  'Lowshelf',
  'LowshelfFO',
  'HighpassFO',
  'LowpassFO',
  'Allpass',
  'AllpassFO',
  'Bandpass',
  'Notch',
  'GeneralNotch',
  'LinkwitzTransform',
];

// Loose view of the parameters used internally by the port.
interface Loose {
  type: string;
  [key: string]: unknown;
}

const PI = Math.PI;

function isNum(v: unknown): v is number {
  return typeof v === 'number' && !Number.isNaN(v);
}

/** BiquadCoefficients::normalize */
function normalize(
  a0: number,
  a1: number,
  a2: number,
  b0: number,
  b1: number,
  b2: number,
): BiquadCoefficients {
  return { a1: a1 / a0, a2: a2 / a0, b0: b0 / a0, b1: b1 / a0, b2: b2 / a0 };
}

/** BiquadCoefficients::is_stable */
export function isStable(c: BiquadCoefficients): boolean {
  return Math.abs(c.a2) < 1.0 && Math.abs(c.a1) < c.a2 + 1.0;
}

const NAN_COEFFS: BiquadCoefficients = { a1: NaN, a2: NaN, b0: NaN, b1: NaN, b2: NaN };

/**
 * Check that the parameters have the fields CamillaDSP needs to deserialize
 * them. Returns an error message or null.
 */
function checkShape(p: Loose): string | null {
  if (p === null || typeof p !== 'object') return 'Invalid biquad parameters';
  const need = (...names: string[]): string | null => {
    for (const n of names) {
      if (!isNum(p[n])) return `${p.type}: missing or invalid field '${n}'`;
    }
    return null;
  };
  switch (p.type) {
    case 'Free':
      return need('a1', 'a2', 'b0', 'b1', 'b2');
    case 'Highpass':
    case 'Lowpass':
      return need('freq', 'q');
    case 'Peaking':
      if (!isNum(p.q) && !isNum(p.bandwidth)) return `${p.type}: needs 'q' or 'bandwidth'`;
      return need('freq', 'gain');
    case 'Highshelf':
    case 'Lowshelf':
      if (!isNum(p.q) && !isNum(p.slope)) return `${p.type}: needs 'q' or 'slope'`;
      return need('freq', 'gain');
    case 'HighshelfFO':
    case 'LowshelfFO':
      return need('freq', 'gain');
    case 'HighpassFO':
    case 'LowpassFO':
    case 'AllpassFO':
      return need('freq');
    case 'Allpass':
    case 'Bandpass':
    case 'Notch':
      if (!isNum(p.q) && !isNum(p.bandwidth)) return `${p.type}: needs 'q' or 'bandwidth'`;
      return need('freq');
    case 'GeneralNotch':
      return need('freq_p', 'freq_z', 'q_p');
    case 'LinkwitzTransform':
      return need('freq_act', 'q_act', 'freq_target', 'q_target');
    default:
      return `Unknown biquad type '${String(p.type)}'`;
  }
}

/**
 * BiquadCoefficients::from_config - compute the coefficients without any
 * validation. Never throws; parameters that do not make sense give NaN
 * coefficients. Use `makeBiquad` to get CamillaDSP's validation as well.
 */
export function biquadCoefficients(fs: number, parameters: BiquadParameters): BiquadCoefficients {
  const p = parameters as unknown as Loose;
  const freq = p.freq as number;
  const q = p.q as number;
  const gain = p.gain as number;
  const bandwidth = p.bandwidth as number;
  const slope = p.slope as number;
  const useQ = isNum(p.q);

  switch (p.type) {
    case 'Free':
      return {
        a1: p.a1 as number,
        a2: p.a2 as number,
        b0: p.b0 as number,
        b1: p.b1 as number,
        b2: p.b2 as number,
      };
    case 'Highpass': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const alpha = sn / (2.0 * q);
      const b0 = (1.0 + cs) / 2.0;
      const b1 = -(1.0 + cs);
      const b2 = (1.0 + cs) / 2.0;
      const a0 = 1.0 + alpha;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Lowpass': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const alpha = sn / (2.0 * q);
      const b0 = (1.0 - cs) / 2.0;
      const b1 = 1.0 - cs;
      const b2 = (1.0 - cs) / 2.0;
      const a0 = 1.0 + alpha;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Peaking': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const ampl = Math.pow(10.0, gain / 40.0);
      const alpha = useQ
        ? sn / (2.0 * q)
        : sn * Math.sinh(((Math.LN2 / 2.0) * bandwidth * omega) / sn);
      const b0 = 1.0 + alpha * ampl;
      const b1 = -2.0 * cs;
      const b2 = 1.0 - alpha * ampl;
      const a0 = 1.0 + alpha / ampl;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha / ampl;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Highshelf': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const ampl = Math.pow(10.0, gain / 40.0);
      let beta: number;
      if (useQ) {
        beta = (sn * Math.sqrt(ampl)) / q;
      } else {
        const alpha =
          (sn / 2.0) * Math.sqrt((ampl + 1.0 / ampl) * (1.0 / (slope / 12.0) - 1.0) + 2.0);
        beta = 2.0 * Math.sqrt(ampl) * alpha;
      }
      const b0 = ampl * (ampl + 1.0 + (ampl - 1.0) * cs + beta);
      const b1 = -2.0 * ampl * (ampl - 1.0 + (ampl + 1.0) * cs);
      const b2 = ampl * (ampl + 1.0 + (ampl - 1.0) * cs - beta);
      const a0 = ampl + 1.0 - (ampl - 1.0) * cs + beta;
      const a1 = 2.0 * (ampl - 1.0 - (ampl + 1.0) * cs);
      const a2 = ampl + 1.0 - (ampl - 1.0) * cs - beta;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'HighshelfFO': {
      const omega = (2.0 * PI * freq) / fs;
      const tn = Math.tan(omega / 2.0);
      const ampl = Math.pow(10.0, gain / 40.0);
      const b0 = ampl * tn + ampl * ampl;
      const b1 = ampl * tn - ampl * ampl;
      const b2 = 0.0;
      const a0 = ampl * tn + 1.0;
      const a1 = ampl * tn - 1.0;
      const a2 = 0.0;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Lowshelf': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const ampl = Math.pow(10.0, gain / 40.0);
      let beta: number;
      if (useQ) {
        beta = (sn * Math.sqrt(ampl)) / q;
      } else {
        const alpha =
          (sn / 2.0) * Math.sqrt((ampl + 1.0 / ampl) * (1.0 / (slope / 12.0) - 1.0) + 2.0);
        beta = 2.0 * Math.sqrt(ampl) * alpha;
      }
      const b0 = ampl * (ampl + 1.0 - (ampl - 1.0) * cs + beta);
      const b1 = 2.0 * ampl * (ampl - 1.0 - (ampl + 1.0) * cs);
      const b2 = ampl * (ampl + 1.0 - (ampl - 1.0) * cs - beta);
      const a0 = ampl + 1.0 + (ampl - 1.0) * cs + beta;
      const a1 = -2.0 * (ampl - 1.0 + (ampl + 1.0) * cs);
      const a2 = ampl + 1.0 + (ampl - 1.0) * cs - beta;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'LowshelfFO': {
      const omega = (2.0 * PI * freq) / fs;
      const tn = Math.tan(omega / 2.0);
      const ampl = Math.pow(10.0, gain / 40.0);
      const b0 = ampl * ampl * tn + ampl;
      const b1 = ampl * ampl * tn - ampl;
      const b2 = 0.0;
      const a0 = tn + ampl;
      const a1 = tn - ampl;
      const a2 = 0.0;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'LowpassFO': {
      const omega = (2.0 * PI * freq) / fs;
      const k = Math.tan(omega / 2.0);
      const alpha = 1.0 + k;
      const a0 = 1.0;
      const a1 = -(1.0 - k) / alpha;
      const a2 = 0.0;
      const b0 = k / alpha;
      const b1 = k / alpha;
      const b2 = 0.0;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'HighpassFO': {
      const omega = (2.0 * PI * freq) / fs;
      const k = Math.tan(omega / 2.0);
      const alpha = 1.0 + k;
      const a0 = 1.0;
      const a1 = -(1.0 - k) / alpha;
      const a2 = 0.0;
      const b0 = 1.0 / alpha;
      const b1 = -1.0 / alpha;
      const b2 = 0.0;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Notch': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const alpha = useQ
        ? sn / (2.0 * q)
        : sn * Math.sinh(((Math.LN2 / 2.0) * bandwidth * omega) / sn);
      const b0 = 1.0;
      const b1 = -2.0 * cs;
      const b2 = 1.0;
      const a0 = 1.0 + alpha;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'GeneralNotch': {
      const freqZ = p.freq_z as number;
      const freqP = p.freq_p as number;
      const qP = p.q_p as number;
      const tnZ = Math.tan((PI * freqZ) / fs);
      const tnP = Math.tan((PI * freqP) / fs);
      const alpha = tnP / qP;
      const tn2P = tnP * tnP;
      const tn2Z = tnZ * tnZ;
      const g = p.normalize_at_dc === true ? tn2P / tn2Z : 1.0;
      const b0 = g * (1.0 + tn2Z);
      const b1 = -2.0 * g * (1.0 - tn2Z);
      const b2 = g * (1.0 + tn2Z);
      const a0 = 1.0 + alpha + tn2P;
      const a1 = -2.0 + 2.0 * tn2P;
      const a2 = 1.0 - alpha + tn2P;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Bandpass': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const alpha = useQ
        ? sn / (2.0 * q)
        : sn * Math.sinh(((Math.LN2 / 2.0) * bandwidth * omega) / sn);
      const b0 = alpha;
      const b1 = 0.0;
      const b2 = -alpha;
      const a0 = 1.0 + alpha;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'Allpass': {
      const omega = (2.0 * PI * freq) / fs;
      const sn = Math.sin(omega);
      const cs = Math.cos(omega);
      const alpha = useQ
        ? sn / (2.0 * q)
        : sn * Math.sinh(((Math.LN2 / 2.0) * bandwidth * omega) / sn);
      const b0 = 1.0 - alpha;
      const b1 = -2.0 * cs;
      const b2 = 1.0 + alpha;
      const a0 = 1.0 + alpha;
      const a1 = -2.0 * cs;
      const a2 = 1.0 - alpha;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'AllpassFO': {
      const omega = (2.0 * PI * freq) / fs;
      const tn = Math.tan(omega / 2.0);
      const alpha = (tn + 1.0) / (tn - 1.0);
      const b0 = 1.0;
      const b1 = alpha;
      const b2 = 0.0;
      const a0 = alpha;
      const a1 = 1.0;
      const a2 = 0.0;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    case 'LinkwitzTransform': {
      const freqAct = p.freq_act as number;
      const qAct = p.q_act as number;
      const freqTarget = p.freq_target as number;
      const qTarget = p.q_target as number;
      const d0i = (2.0 * PI * freqAct) ** 2;
      const d1i = (2.0 * PI * freqAct) / qAct;
      const c0i = (2.0 * PI * freqTarget) ** 2;
      const c1i = (2.0 * PI * freqTarget) / qTarget;
      const fc = (freqTarget + freqAct) / 2.0;

      const gn = (2.0 * PI * fc) / Math.tan((PI * fc) / fs);
      const gn2 = gn * gn;
      const cci = c0i + gn * c1i + gn2;

      const b0 = (d0i + gn * d1i + gn2) / cci;
      const b1 = (2.0 * (d0i - gn2)) / cci;
      const b2 = (d0i - gn * d1i + gn2) / cci;
      const a0 = 1.0;
      const a1 = (2.0 * (c0i - gn2)) / cci;
      const a2 = (c0i - gn * c1i + gn2) / cci;
      return normalize(a0, a1, a2, b0, b1, b2);
    }
    default:
      return NAN_COEFFS;
  }
}

/**
 * biquad::validate_config - the same checks, in the same order and with the
 * same messages as CamillaDSP. Returns the error message, or null if valid.
 */
export function validateBiquad(samplerate: number, parameters: BiquadParameters): string | null {
  const p = parameters as unknown as Loose;
  const shape = checkShape(p);
  if (shape !== null) return shape;
  if (!(samplerate > 0)) return 'Samplerate must be > 0';

  const maxfreq = samplerate / 2.0;
  const useQ = isNum(p.q);
  const freq = p.freq as number;

  // Check frequency
  switch (p.type) {
    case 'Highpass':
    case 'Lowpass':
    case 'HighpassFO':
    case 'LowpassFO':
    case 'Peaking':
    case 'Highshelf':
    case 'Lowshelf':
    case 'HighshelfFO':
    case 'LowshelfFO':
    case 'Notch':
    case 'Bandpass':
    case 'Allpass':
    case 'AllpassFO':
      if (freq <= 0.0) return 'Frequency must be > 0';
      else if (freq >= maxfreq) return 'Frequency must be < samplerate/2';
      break;
    default:
      break;
  }
  // Check Q
  switch (p.type) {
    case 'Highpass':
    case 'Lowpass':
      if ((p.q as number) <= 0.0) return 'Q must be > 0';
      break;
    case 'Peaking':
    case 'Notch':
    case 'Bandpass':
    case 'Allpass':
    case 'Highshelf':
    case 'Lowshelf':
      if (useQ && (p.q as number) <= 0.0) return 'Q must be > 0';
      break;
    case 'GeneralNotch':
      if ((p.q_p as number) <= 0.0) return 'Q must be > 0';
      break;
    default:
      break;
  }
  // Check Bandwidth
  switch (p.type) {
    case 'Peaking':
    case 'Notch':
    case 'Bandpass':
    case 'Allpass':
      if (!useQ && (p.bandwidth as number) <= 0.0) return 'Bandwidth must be > 0';
      break;
    default:
      break;
  }
  // Check slope
  if ((p.type === 'Highshelf' || p.type === 'Lowshelf') && !useQ) {
    const slope = p.slope as number;
    if (slope <= 0.0) return 'Slope must be > 0';
    else if (slope > 12.0) return 'Slope must be <= 12.0';
  }
  // Check LT
  if (p.type === 'LinkwitzTransform') {
    const freqAct = p.freq_act as number;
    const freqTarget = p.freq_target as number;
    if (freqAct <= 0.0 || freqTarget <= 0.0) return 'Frequency must be > 0';
    else if (freqAct >= maxfreq || freqTarget >= maxfreq) return 'Frequency must be < samplerate/2';
    if ((p.q_act as number) <= 0.0 || (p.q_target as number) <= 0.0) return 'Q must be > 0';
  }
  // Check GeneralNotch frequencies
  if (p.type === 'GeneralNotch') {
    const freqP = p.freq_p as number;
    const freqZ = p.freq_z as number;
    if (freqP <= 0.0 || freqZ <= 0.0) return 'Pole and zero frequencies must be > 0';
    else if (freqP >= maxfreq || freqZ >= maxfreq)
      return 'Pole and zero frequencies must be < samplerate/2';
  }
  const coeffs = biquadCoefficients(samplerate, parameters);
  if (!isStable(coeffs)) return 'Unstable filter specified';
  return null;
}

/** Validate the parameters and compute the coefficients. */
export function makeBiquad(
  samplerate: number,
  parameters: BiquadParameters,
): Result<BiquadCoefficients> {
  const error = validateBiquad(samplerate, parameters);
  if (error !== null) return err(error);
  return ok(biquadCoefficients(samplerate, parameters));
}

/**
 * Multiply `acc` in place by the response of one biquad section.
 * H(z) = (b0 + b1 z^-1 + b2 z^-2) / (1 + a1 z^-1 + a2 z^-2), z = e^(j 2 pi f / fs)
 */
export function accumulateBiquadResponse(
  acc: ComplexResponse,
  coeffs: BiquadCoefficients,
  freqs: ArrayLike<number>,
  samplerate: number,
): void {
  const { a1, a2, b0, b1, b2 } = coeffs;
  const k = (2.0 * PI) / samplerate;
  const re = acc.re;
  const im = acc.im;
  const n = Math.min(freqs.length, re.length);
  for (let i = 0; i < n; i++) {
    const w = k * freqs[i];
    const c1 = Math.cos(w);
    const s1 = Math.sin(w);
    const c2 = Math.cos(2.0 * w);
    const s2 = Math.sin(2.0 * w);
    const nr = b0 + b1 * c1 + b2 * c2;
    const ni = -(b1 * s1 + b2 * s2);
    const dr = 1.0 + a1 * c1 + a2 * c2;
    const di = -(a1 * s1 + a2 * s2);
    const d = dr * dr + di * di;
    const hr = (nr * dr + ni * di) / d;
    const hi = (ni * dr - nr * di) / d;
    const xr = re[i];
    const xi = im[i];
    re[i] = xr * hr - xi * hi;
    im[i] = xr * hi + xi * hr;
  }
}

/** Complex response of a cascade of biquad sections. */
export function biquadComplexResponse(
  sections: BiquadCoefficients | readonly BiquadCoefficients[],
  freqs: ArrayLike<number>,
  samplerate: number,
): ComplexResponse {
  const acc = unityResponse(freqs.length);
  const list = Array.isArray(sections) ? sections : [sections as BiquadCoefficients];
  for (const c of list) accumulateBiquadResponse(acc, c, freqs, samplerate);
  return acc;
}

/** Magnitude (dB) and phase (degrees, wrapped) of a cascade of biquad sections. */
export function biquadResponse(
  sections: BiquadCoefficients | readonly BiquadCoefficients[],
  freqs: ArrayLike<number>,
  samplerate: number,
): FrequencyResponse {
  return toMagnitudePhase(freqs, biquadComplexResponse(sections, freqs, samplerate));
}

/** Validate a Biquad config and evaluate its response at the given frequencies. */
export function evalBiquad(
  samplerate: number,
  parameters: BiquadParameters,
  freqs: ArrayLike<number>,
): Result<FrequencyResponse> {
  const made = makeBiquad(samplerate, parameters);
  if (!made.ok) return made;
  return ok(biquadResponse(made.value, freqs, samplerate));
}
