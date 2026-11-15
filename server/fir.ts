// Camilla Studio - frequency response of FIR coefficient files (Conv filters).
//
// Dependency-free: a chunk-walking WAV parser, a radix-2 FFT and the reduction
// of the spectrum to a few hundred log-spaced points for the EQ graph.
// Everything is a pure function except `loadFirResponse`, which reads the file.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type FirResult<T> = { ok: true; value: T } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// WAV parsing
// ---------------------------------------------------------------------------

export type WavSampleFormat = 'int' | 'float';

export interface WavInfo {
  sampleRate: number;
  channels: number;
  /** Size of one sample in the file, in bits (the container size). */
  bitsPerSample: number;
  bytesPerSample: number;
  sampleFormat: WavSampleFormat;
  /** Number of sample frames, which is the number of taps per channel. */
  frames: number;
  /** Byte offset of the first sample. */
  dataOffset: number;
  /** Length of the sample data in bytes (whole frames only). */
  dataLength: number;
}

const WAVE_FORMAT_PCM = 0x0001;
const WAVE_FORMAT_IEEE_FLOAT = 0x0003;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

function fourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function fail<T = never>(error: string): FirResult<T> {
  return { ok: false, error };
}

/**
 * Parse the header of a RIFF/WAVE file by walking its chunks. Chunks other
 * than `fmt ` and `data` (fact, PEAK, LIST, ...) are skipped. Supports PCM
 * 16/24/32 bit, IEEE float 32/64 bit and WAVE_FORMAT_EXTENSIBLE wrapping those.
 */
export function parseWavHeader(bytes: Uint8Array): FirResult<WavInfo> {
  if (bytes.length < 12) return fail('Not a WAV file: too short');
  if (fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WAVE') {
    return fail('Not a WAV file: missing RIFF/WAVE header');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let formatTag = -1;
  let channels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let haveFmt = false;
  let dataOffset = -1;
  let dataSize = 0;

  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = fourcc(bytes, pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) return fail('Invalid WAV file: bad fmt chunk');
      formatTag = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      blockAlign = view.getUint16(body + 12, true);
      bitsPerSample = view.getUint16(body + 14, true);
      if (formatTag === WAVE_FORMAT_EXTENSIBLE) {
        // cbSize(2) validBits(2) channelMask(4) subFormat GUID(16); the first
        // two bytes of the GUID are the real format tag.
        if (size < 40 || body + 40 > bytes.length) {
          return fail('Invalid WAV file: bad extensible fmt chunk');
        }
        formatTag = view.getUint16(body + 24, true);
      }
      haveFmt = true;
    } else if (id === 'data') {
      dataOffset = body;
      // Clamp sizes left at 0 / 0xFFFFFFFF by streaming writers, or truncated files.
      const available = bytes.length - body;
      dataSize = size === 0 || size > available ? available : size;
      if (haveFmt) break;
    }
    // Chunks are word aligned.
    pos = body + size + (size & 1);
  }

  if (!haveFmt) return fail('Invalid WAV file: no fmt chunk');
  if (dataOffset < 0) return fail('Invalid WAV file: no data chunk');
  if (channels < 1) return fail('Invalid WAV file: no channels');
  if (sampleRate < 1) return fail('Invalid WAV file: bad sample rate');

  let sampleFormat: WavSampleFormat;
  if (formatTag === WAVE_FORMAT_PCM) {
    if (bitsPerSample !== 16 && bitsPerSample !== 24 && bitsPerSample !== 32) {
      return fail(`Unsupported WAV format: ${bitsPerSample} bit integer`);
    }
    sampleFormat = 'int';
  } else if (formatTag === WAVE_FORMAT_IEEE_FLOAT) {
    if (bitsPerSample !== 32 && bitsPerSample !== 64) {
      return fail(`Unsupported WAV format: ${bitsPerSample} bit float`);
    }
    sampleFormat = 'float';
  } else {
    return fail(`Unsupported WAV format tag 0x${formatTag.toString(16)}`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * channels;
  if (blockAlign !== 0 && blockAlign !== frameSize) {
    return fail('Invalid WAV file: block align does not match the sample format');
  }
  const frames = Math.floor(dataSize / frameSize);
  return {
    ok: true,
    value: {
      sampleRate,
      channels,
      bitsPerSample,
      bytesPerSample,
      sampleFormat,
      frames,
      dataOffset,
      dataLength: frames * frameSize,
    },
  };
}

/** Read one channel of the sample data, integers scaled to +-1.0. */
export function readWavChannel(
  bytes: Uint8Array,
  info: WavInfo,
  channel = 0,
): FirResult<Float64Array> {
  if (!Number.isInteger(channel) || channel < 0 || channel >= info.channels) {
    return fail(`Channel ${channel} not available, the file has ${info.channels} channel(s)`);
  }
  if (info.dataOffset + info.dataLength > bytes.length) {
    return fail('Invalid WAV file: data chunk is truncated');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float64Array(info.frames);
  const stride = info.bytesPerSample * info.channels;
  let pos = info.dataOffset + channel * info.bytesPerSample;
  const n = info.frames;
  if (info.sampleFormat === 'float') {
    if (info.bitsPerSample === 32) {
      for (let i = 0; i < n; i++, pos += stride) out[i] = view.getFloat32(pos, true);
    } else {
      for (let i = 0; i < n; i++, pos += stride) out[i] = view.getFloat64(pos, true);
    }
  } else if (info.bitsPerSample === 16) {
    for (let i = 0; i < n; i++, pos += stride) out[i] = view.getInt16(pos, true) / 32768;
  } else if (info.bitsPerSample === 24) {
    for (let i = 0; i < n; i++, pos += stride) {
      const v = bytes[pos] | (bytes[pos + 1] << 8) | ((bytes[pos + 2] << 24) >> 8);
      out[i] = v / 8388608;
    }
  } else {
    for (let i = 0; i < n; i++, pos += stride) out[i] = view.getInt32(pos, true) / 2147483648;
  }
  return { ok: true, value: out };
}

/** Parse a WAV file and return its header and one channel of samples. */
export function parseWav(
  bytes: Uint8Array,
  channel = 0,
): FirResult<{ info: WavInfo; samples: Float64Array }> {
  const header = parseWavHeader(bytes);
  if (!header.ok) return header;
  const samples = readWavChannel(bytes, header.value, channel);
  if (!samples.ok) return samples;
  return { ok: true, value: { info: header.value, samples: samples.value } };
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Remove the Windows extended-length prefix (`\\?\C:\..` or `\\?\UNC\server\..`). */
export function stripExtendedPrefix(p: string): string {
  if (/^\\\\\?\\UNC\\/i.test(p)) return '\\\\' + p.slice(8);
  if (p.startsWith('\\\\?\\')) return p.slice(4);
  return p;
}

function looksWindows(p: string): boolean {
  return /^[a-zA-Z]:([\\/]|$)/.test(p) || p.startsWith('\\\\') || p.includes('\\');
}

/**
 * Normalize the `filename` of a Conv filter: strips the `\\?\` prefix and
 * resolves a relative path against `configDir`, the folder of the config file
 * (as CamillaDSP does). Windows or POSIX rules are chosen from the look of
 * the paths, so the result does not depend on the platform running the code.
 */
export function normalizeFirPath(filename: string, configDir?: string): string {
  const file = stripExtendedPrefix(filename.trim());
  const dir = configDir ? stripExtendedPrefix(configDir.trim()) : '';
  let impl: typeof path.win32;
  if (looksWindows(file) || looksWindows(dir)) impl = path.win32;
  else if (file.startsWith('/') || dir.startsWith('/')) impl = path.posix;
  else impl = path;
  if (impl.isAbsolute(file) || dir === '') return impl.normalize(file);
  return impl.normalize(impl.join(dir, file));
}

/** Replace the `$samplerate$` and `$channels$` tokens CamillaDSP allows in filenames. */
export function replaceFilenameTokens(
  filename: string,
  samplerate?: number,
  channels?: number,
): string {
  let out = filename;
  if (samplerate !== undefined) out = out.replaceAll('$samplerate$', String(samplerate));
  if (channels !== undefined) out = out.replaceAll('$channels$', String(channels));
  return out;
}

// ---------------------------------------------------------------------------
// FFT
// ---------------------------------------------------------------------------

/** Smallest power of two >= n (1 for n <= 1). */
export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * In-place forward radix-2 FFT (X[k] = sum x[n] e^(-j 2 pi k n / N)).
 * `re` and `im` must have the same power-of-two length; returns false and
 * leaves the data untouched otherwise.
 */
export function fftRadix2(re: Float64Array, im: Float64Array): boolean {
  const n = re.length;
  if (n !== im.length || n < 1 || (n & (n - 1)) !== 0) return false;
  if (n === 1) return true;

  // Bit reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  // Twiddle factors e^(-j 2 pi k / N), k < N/2.
  const half = n >> 1;
  const cosT = new Float64Array(half);
  const sinT = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    const a = (-2 * Math.PI * k) / n;
    cosT[k] = Math.cos(a);
    sinT[k] = Math.sin(a);
  }

  for (let size = 2; size <= n; size <<= 1) {
    const h = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, t = 0; k < h; k++, t += step) {
        const wr = cosT[t];
        const wi = sinT[t];
        const a = start + k;
        const b = a + h;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// FIR response
// ---------------------------------------------------------------------------

export const FIR_MIN_FFT_SIZE = 262144;
export const FIR_DEFAULT_POINTS = 600;
export const FIR_DEFAULT_F_MIN = 5;
/** Level reported for a zero magnitude, instead of -Infinity. */
export const FIR_MIN_DB = -400;

export interface FirResponseOptions {
  /** Number of log-spaced output points (default 600). */
  points?: number;
  /** Lowest frequency of the grid in Hz (default 5). */
  fMin?: number;
  /** Highest frequency of the grid in Hz (default and maximum: Nyquist). */
  fMax?: number;
  /** Explicit frequencies to evaluate, replaces the log grid. */
  freqs?: ArrayLike<number>;
  /** Minimum FFT size, the taps are zero padded up to it (default 262144). */
  minFftSize?: number;
  /** Remove the bulk delay (position of the main peak) from the phase (default true). */
  removeDelay?: boolean;
}

export interface FirResponse {
  samplerate: number;
  taps: number;
  fftSize: number;
  /** Position of the largest tap: the bulk delay removed from the phase. */
  delaySamples: number;
  f: number[];
  /** Magnitude in dB. */
  magnitude: number[];
  /** Phase in degrees, wrapped to +-180, without the bulk delay. */
  phase: number[];
}

/** Index of the tap with the largest absolute value (the first one on ties). */
export function findPeakIndex(taps: ArrayLike<number>): number {
  let best = 0;
  let bestAbs = -1;
  for (let i = 0; i < taps.length; i++) {
    const a = Math.abs(taps[i]);
    if (a > bestAbs) {
      bestAbs = a;
      best = i;
    }
  }
  return best;
}

/** Log-spaced frequencies from fMin to fMax, both included. */
export function logSpaced(fMin: number, fMax: number, n: number): number[] {
  if (!(n >= 1) || !(fMin > 0) || !(fMax >= fMin)) return [];
  const count = Math.floor(n);
  if (count === 1) return [fMin];
  const out = new Array<number>(count);
  const l0 = Math.log(fMin);
  const step = (Math.log(fMax) - l0) / (count - 1);
  for (let i = 0; i < count; i++) out[i] = Math.exp(l0 + i * step);
  out[0] = fMin;
  out[count - 1] = fMax;
  return out;
}

/**
 * Frequency response of a FIR filter.
 *
 * The taps are rotated so that the main peak sits at time zero (this removes
 * the bulk delay and makes the spectrum smooth between bins), zero padded to
 * max(minFftSize, next power of two >= taps) and transformed. The spectrum is
 * then sampled at the requested frequencies by cubic (Catmull-Rom)
 * interpolation of the complex bins.
 */
export function firResponse(
  taps: ArrayLike<number>,
  samplerate: number,
  options: FirResponseOptions = {},
): FirResult<FirResponse> {
  const nTaps = taps.length;
  if (nTaps < 1) return fail('The filter has no taps');
  if (!(samplerate > 0)) return fail('Samplerate must be > 0');

  const nyquist = samplerate / 2;
  const removeDelay = options.removeDelay ?? true;
  const fftSize = nextPow2(Math.max(nTaps, options.minFftSize ?? FIR_MIN_FFT_SIZE, 2));
  const delay = removeDelay ? findPeakIndex(taps) : 0;

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let i = 0; i < nTaps; i++) {
    const v = taps[i];
    if (v !== 0) re[(i - delay + fftSize) % fftSize] = v;
  }
  fftRadix2(re, im);

  let f: number[];
  if (options.freqs) {
    f = Array.from(options.freqs);
  } else {
    const fMax = Math.min(options.fMax ?? nyquist, nyquist);
    const fMin = Math.min(options.fMin ?? FIR_DEFAULT_F_MIN, fMax);
    f = logSpaced(fMin, fMax, options.points ?? FIR_DEFAULT_POINTS);
  }

  const half = fftSize / 2;
  const binsPerHz = fftSize / samplerate;
  const magnitude = new Array<number>(f.length);
  const phase = new Array<number>(f.length);
  for (let i = 0; i < f.length; i++) {
    let x = f[i] * binsPerHz;
    if (!(x > 0)) x = 0;
    else if (x > half) x = half;
    const k = Math.min(Math.floor(x), half - 1);
    const t = x - k;
    // Catmull-Rom weights for bins k-1 .. k+2. The full spectrum is available,
    // so k-1 wraps to the negative frequencies and k+2 may pass Nyquist.
    const t2 = t * t;
    const t3 = t2 * t;
    const w0 = (-t3 + 2 * t2 - t) / 2;
    const w1 = (3 * t3 - 5 * t2 + 2) / 2;
    const w2 = (-3 * t3 + 4 * t2 + t) / 2;
    const w3 = (t3 - t2) / 2;
    const km = (k - 1 + fftSize) % fftSize;
    const k2 = (k + 2) % fftSize;
    const hr = w0 * re[km] + w1 * re[k] + w2 * re[k + 1] + w3 * re[k2];
    const hi = w0 * im[km] + w1 * im[k] + w2 * im[k + 1] + w3 * im[k2];
    const mag = Math.hypot(hr, hi);
    magnitude[i] = mag > 0 ? Math.max(20 * Math.log10(mag), FIR_MIN_DB) : FIR_MIN_DB;
    phase[i] = (Math.atan2(hi, hr) * 180) / Math.PI;
  }

  return {
    ok: true,
    value: { samplerate, taps: nTaps, fftSize, delaySamples: delay, f, magnitude, phase },
  };
}

// ---------------------------------------------------------------------------
// File loading
// ---------------------------------------------------------------------------

export interface LoadFirOptions extends FirResponseOptions {
  /** Folder of the config file, used to resolve relative paths. */
  configDir?: string;
  /** Channel of the WAV file to use (default 0, as in CamillaDSP). */
  channel?: number;
}

export interface LoadedFirResponse extends FirResponse {
  /** The normalized path that was read. */
  path: string;
  channels: number;
  channel: number;
  sampleFormat: WavSampleFormat;
  bitsPerSample: number;
}

export type LoadFirResult =
  | { ok: true; value: LoadedFirResponse }
  | {
      ok: false;
      /** `not_found` is expected for configs whose coefficients are elsewhere: warn, don't fail. */
      code: 'not_found' | 'io' | 'invalid';
      error: string;
      path: string;
    };

/**
 * Read a WAV coefficient file and compute its response. Never throws: a
 * missing or unreadable file is reported in the result.
 */
export async function loadFirResponse(
  filename: string,
  options: LoadFirOptions = {},
): Promise<LoadFirResult> {
  const file = normalizeFirPath(filename, options.configDir);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(file);
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: false, code: 'not_found', error: `File not found: ${file}`, path: file };
    }
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, code: 'io', error: `Could not read ${file}: ${message}`, path: file };
  }

  const channel = options.channel ?? 0;
  const wav = parseWav(bytes, channel);
  if (!wav.ok) return { ok: false, code: 'invalid', error: wav.error, path: file };
  const { info, samples } = wav.value;
  const response = firResponse(samples, info.sampleRate, options);
  if (!response.ok) return { ok: false, code: 'invalid', error: response.error, path: file };
  return {
    ok: true,
    value: {
      ...response.value,
      path: file,
      channels: info.channels,
      channel,
      sampleFormat: info.sampleFormat,
      bitsPerSample: info.bitsPerSample,
    },
  };
}
