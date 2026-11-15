// Camilla Studio - frequency grid and complex math helpers.
// Dependency-free; shared by the biquad / biquadcombo ports and the EQ graph.

/** A complex number. */
export interface Complex {
  re: number;
  im: number;
}

export function complex(re: number, im = 0): Complex {
  return { re, im };
}

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function cDiv(a: Complex, b: Complex): Complex {
  const d = b.re * b.re + b.im * b.im;
  return {
    re: (a.re * b.re + a.im * b.im) / d,
    im: (a.im * b.re - a.re * b.im) / d,
  };
}

export function cScale(a: Complex, k: number): Complex {
  return { re: a.re * k, im: a.im * k };
}

export function cConj(a: Complex): Complex {
  return { re: a.re, im: -a.im };
}

export function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

/** Argument in radians, range (-pi, pi]. */
export function cArg(a: Complex): number {
  return Math.atan2(a.im, a.re);
}

/** e^(j*theta) */
export function cExpJ(theta: number): Complex {
  return { re: Math.cos(theta), im: Math.sin(theta) };
}

export function cFromPolar(magnitude: number, angleRad: number): Complex {
  return { re: magnitude * Math.cos(angleRad), im: magnitude * Math.sin(angleRad) };
}

/** Lowest level reported instead of -Infinity for a zero magnitude. */
export const MIN_DB = -400;

/** Linear amplitude to dB, floored at MIN_DB so the result is always finite. */
export function linToDb(magnitude: number): number {
  if (!(magnitude > 0)) return magnitude === 0 ? MIN_DB : NaN;
  const db = 20 * Math.log10(magnitude);
  return db < MIN_DB ? MIN_DB : db;
}

export function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

export const RAD_TO_DEG = 180 / Math.PI;

/** Wrap an angle in degrees to the range (-180, 180]. */
export function wrapPhaseDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

/** Unwrap a phase curve given in degrees (removes 360 degree jumps). */
export function unwrapPhaseDeg(phase: ArrayLike<number>): Float64Array {
  const out = new Float64Array(phase.length);
  let offset = 0;
  for (let i = 0; i < phase.length; i++) {
    if (i > 0) {
      const d = phase[i] - phase[i - 1];
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    out[i] = phase[i] + offset;
  }
  return out;
}

/**
 * Logarithmically spaced frequencies from fMin to fMax, both included.
 * Returns an empty array for invalid input (n < 1, non-positive or reversed limits).
 */
export function logFreqGrid(fMin: number, fMax: number, n: number): Float64Array {
  if (!(n >= 1) || !(fMin > 0) || !(fMax >= fMin)) return new Float64Array(0);
  const count = Math.floor(n);
  const out = new Float64Array(count);
  if (count === 1) {
    out[0] = fMin;
    return out;
  }
  const l0 = Math.log(fMin);
  const step = (Math.log(fMax) - l0) / (count - 1);
  for (let i = 0; i < count; i++) out[i] = Math.exp(l0 + i * step);
  out[0] = fMin;
  out[count - 1] = fMax;
  return out;
}

export const DEFAULT_F_MIN = 5;
export const DEFAULT_GRID_POINTS = 600;

/** The default plot grid: 5 Hz .. Nyquist, log spaced. */
export function defaultFreqGrid(
  samplerate: number,
  n: number = DEFAULT_GRID_POINTS,
  fMin: number = DEFAULT_F_MIN,
): Float64Array {
  return logFreqGrid(fMin, samplerate / 2, n);
}

/** Complex frequency response sampled on a frequency grid. */
export interface ComplexResponse {
  re: Float64Array;
  im: Float64Array;
}

/** Magnitude (dB) and phase (degrees, wrapped to +-180) on a frequency grid. */
export interface FrequencyResponse {
  f: Float64Array;
  magnitude: Float64Array;
  phase: Float64Array;
}

/** A flat (unity gain, zero phase) complex response of the given length. */
export function unityResponse(n: number): ComplexResponse {
  return { re: new Float64Array(n).fill(1), im: new Float64Array(n) };
}

/** Multiply response `a` by response `b` in place (cascade of two filters). */
export function multiplyResponse(a: ComplexResponse, b: ComplexResponse): void {
  const n = Math.min(a.re.length, b.re.length);
  for (let i = 0; i < n; i++) {
    const re = a.re[i] * b.re[i] - a.im[i] * b.im[i];
    const im = a.re[i] * b.im[i] + a.im[i] * b.re[i];
    a.re[i] = re;
    a.im[i] = im;
  }
}

/** Convert a complex response to magnitude in dB and phase in degrees. */
export function toMagnitudePhase(freqs: ArrayLike<number>, h: ComplexResponse): FrequencyResponse {
  const n = h.re.length;
  const f = Float64Array.from(freqs as ArrayLike<number>);
  const magnitude = new Float64Array(n);
  const phase = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    magnitude[i] = linToDb(Math.hypot(h.re[i], h.im[i]));
    phase[i] = Math.atan2(h.im[i], h.re[i]) * RAD_TO_DEG;
  }
  return { f, magnitude, phase };
}

/** Result type used instead of exceptions for config validation. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T = never>(error: string): Result<T> {
  return { ok: false, error };
}
