import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  FIR_MIN_FFT_SIZE,
  fftRadix2,
  findPeakIndex,
  firResponse,
  loadFirResponse,
  logSpaced,
  nextPow2,
  normalizeFirPath,
  parseWav,
  parseWavHeader,
  readWavChannel,
  replaceFilenameTokens,
  stripExtendedPrefix,
} from '../../server/fir.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Encoding = 'pcm16' | 'pcm24' | 'pcm32' | 'float32' | 'float64';

interface WavSpec {
  encoding: Encoding;
  sampleRate: number;
  /** One array of samples (+-1.0) per channel. */
  channels: number[][];
  extensible?: boolean;
  /** Extra chunks placed between fmt and data. */
  extraChunks?: { id: string; size: number }[];
  /** Extra chunk placed after data. */
  trailingChunk?: { id: string; size: number };
}

const BYTES: Record<Encoding, number> = { pcm16: 2, pcm24: 3, pcm32: 4, float32: 4, float64: 8 };

function buildWav(spec: WavSpec): Uint8Array {
  const bytesPerSample = BYTES[spec.encoding];
  const nch = spec.channels.length;
  const frames = spec.channels[0].length;
  const isFloat = spec.encoding.startsWith('float');
  const fmtSize = spec.extensible ? 40 : 16;
  const dataSize = frames * nch * bytesPerSample;
  const extra = spec.extraChunks ?? [];
  const pad = (n: number) => n + (n & 1);
  let total = 12 + 8 + fmtSize + 8 + pad(dataSize);
  for (const c of extra) total += 8 + pad(c.size);
  if (spec.trailingChunk) total += 8 + pad(spec.trailingChunk.size);

  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, id: string) => {
    for (let i = 0; i < 4; i++) bytes[offset + i] = id.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, total - 8, true);
  tag(8, 'WAVE');
  let pos = 12;
  tag(pos, 'fmt ');
  view.setUint32(pos + 4, fmtSize, true);
  const formatTag = isFloat ? 3 : 1;
  view.setUint16(pos + 8, spec.extensible ? 0xfffe : formatTag, true);
  view.setUint16(pos + 10, nch, true);
  view.setUint32(pos + 12, spec.sampleRate, true);
  view.setUint32(pos + 16, spec.sampleRate * nch * bytesPerSample, true);
  view.setUint16(pos + 20, nch * bytesPerSample, true);
  view.setUint16(pos + 22, bytesPerSample * 8, true);
  if (spec.extensible) {
    view.setUint16(pos + 24, 22, true);
    view.setUint16(pos + 26, bytesPerSample * 8, true);
    view.setUint32(pos + 28, 0, true);
    // Sub format GUID: the format tag followed by 00000000-0010-8000-00aa00389b71.
    view.setUint16(pos + 32, formatTag, true);
    bytes.set([0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71], pos + 34);
  }
  pos += 8 + fmtSize;
  for (const c of extra) {
    tag(pos, c.id);
    view.setUint32(pos + 4, c.size, true);
    // Filled with junk that must not be mistaken for a chunk.
    for (let i = 0; i < c.size; i++) bytes[pos + 8 + i] = 0x64 + (i % 4);
    pos += 8 + pad(c.size);
  }
  tag(pos, 'data');
  view.setUint32(pos + 4, dataSize, true);
  pos += 8;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < nch; ch++) {
      const v = spec.channels[ch][i];
      switch (spec.encoding) {
        case 'pcm16':
          view.setInt16(pos, Math.round(v * 32768), true);
          break;
        case 'pcm24': {
          const s = Math.round(v * 8388608);
          bytes[pos] = s & 0xff;
          bytes[pos + 1] = (s >> 8) & 0xff;
          bytes[pos + 2] = (s >> 16) & 0xff;
          break;
        }
        case 'pcm32':
          view.setInt32(pos, Math.round(v * 2147483648), true);
          break;
        case 'float32':
          view.setFloat32(pos, v, true);
          break;
        case 'float64':
          view.setFloat64(pos, v, true);
          break;
      }
      pos += bytesPerSample;
    }
  }
  pos = pad(pos);
  if (spec.trailingChunk) {
    tag(pos, spec.trailingChunk.id);
    view.setUint32(pos + 4, spec.trailingChunk.size, true);
  }
  return bytes;
}

// Values exactly representable in every encoding.
const HERE = fileURLToPath(new URL('.', import.meta.url));

const LEFT = [0.5, -0.25, 0.125, -1, 0, 0.75, -0.5];
const RIGHT = [-0.125, 0.25, 0.5, 0.0625, -0.75, 0, 0.375];

/** Direct evaluation of the transfer function at one frequency. */
function dtft(taps: ArrayLike<number>, fs: number, f: number, delay = 0) {
  const w = (2 * Math.PI * f) / fs;
  let re = 0;
  let im = 0;
  for (let n = 0; n < taps.length; n++) {
    const a = -w * (n - delay);
    re += taps[n] * Math.cos(a);
    im += taps[n] * Math.sin(a);
  }
  return {
    magnitude: 20 * Math.log10(Math.hypot(re, im)),
    phase: (Math.atan2(im, re) * 180) / Math.PI,
  };
}

function phaseDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// ---------------------------------------------------------------------------

describe('WAV parser', () => {
  for (const encoding of ['pcm16', 'pcm24', 'pcm32', 'float32', 'float64'] as Encoding[]) {
    it(`reads ${encoding}, mono and stereo`, () => {
      const mono = parseWav(buildWav({ encoding, sampleRate: 48000, channels: [LEFT] }));
      expect(mono.ok).toBe(true);
      if (!mono.ok) return;
      expect(mono.value.info).toMatchObject({
        sampleRate: 48000,
        channels: 1,
        bitsPerSample: BYTES[encoding] * 8,
        sampleFormat: encoding.startsWith('float') ? 'float' : 'int',
        frames: LEFT.length,
        dataOffset: 44,
      });
      expect(Array.from(mono.value.samples)).toEqual(LEFT);

      const stereo = buildWav({ encoding, sampleRate: 96000, channels: [LEFT, RIGHT] });
      const ch0 = parseWav(stereo, 0);
      const ch1 = parseWav(stereo, 1);
      expect(ch0.ok && ch1.ok).toBe(true);
      if (!ch0.ok || !ch1.ok) return;
      expect(ch0.value.info.channels).toBe(2);
      expect(ch0.value.info.frames).toBe(LEFT.length);
      expect(Array.from(ch0.value.samples)).toEqual(LEFT);
      expect(Array.from(ch1.value.samples)).toEqual(RIGHT);
    });
  }

  it('reads WAVE_FORMAT_EXTENSIBLE', () => {
    for (const encoding of ['pcm24', 'float32'] as Encoding[]) {
      const wav = parseWav(
        buildWav({ encoding, sampleRate: 192000, channels: [LEFT, RIGHT], extensible: true }),
        1,
      );
      expect(wav.ok).toBe(true);
      if (!wav.ok) return;
      expect(wav.value.info.sampleFormat).toBe(encoding === 'pcm24' ? 'int' : 'float');
      expect(wav.value.info.dataOffset).toBe(68);
      expect(Array.from(wav.value.samples)).toEqual(RIGHT);
    }
  });

  it('skips fact, PEAK and LIST chunks, also of odd size', () => {
    const wav = parseWav(
      buildWav({
        encoding: 'float32',
        sampleRate: 192000,
        channels: [LEFT],
        extraChunks: [
          { id: 'fact', size: 4 },
          { id: 'PEAK', size: 16 },
          { id: 'LIST', size: 27 },
        ],
        trailingChunk: { id: 'LIST', size: 0 },
      }),
    );
    expect(wav.ok).toBe(true);
    if (!wav.ok) return;
    expect(wav.value.info.dataOffset).toBe(44 + 12 + 24 + 36);
    expect(Array.from(wav.value.samples)).toEqual(LEFT);
  });

  it('copes with a data size that was never filled in', () => {
    const bytes = buildWav({ encoding: 'pcm16', sampleRate: 44100, channels: [LEFT, RIGHT] });
    const view = new DataView(bytes.buffer);
    view.setUint32(40, 0xffffffff, true);
    const streamed = parseWav(bytes, 1);
    expect(streamed.ok).toBe(true);
    if (streamed.ok) expect(Array.from(streamed.value.samples)).toEqual(RIGHT);
    view.setUint32(40, 0, true);
    const zero = parseWavHeader(bytes);
    expect(zero.ok).toBe(true);
    if (zero.ok) expect(zero.value.frames).toBe(LEFT.length);
  });

  it('reports errors instead of throwing', () => {
    expect(parseWavHeader(new Uint8Array(4)).ok).toBe(false);
    expect(parseWavHeader(new TextEncoder().encode('this is not a wav file at all')).ok).toBe(false);

    const good = buildWav({ encoding: 'pcm16', sampleRate: 44100, channels: [LEFT] });
    const header = parseWavHeader(good);
    expect(header.ok).toBe(true);
    if (!header.ok) return;
    const badChannel = readWavChannel(good, header.value, 1);
    expect(badChannel.ok).toBe(false);
    if (!badChannel.ok) expect(badChannel.error).toMatch(/Channel 1/);

    const noData = parseWavHeader(good.slice(0, 36));
    expect(noData.ok).toBe(false);
    if (!noData.ok) expect(noData.error).toMatch(/no data chunk/);

    const eightBit = good.slice();
    new DataView(eightBit.buffer).setUint16(34, 8, true);
    const unsupported = parseWavHeader(eightBit);
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) expect(unsupported.error).toMatch(/Unsupported/);

    const adpcm = good.slice();
    new DataView(adpcm.buffer).setUint16(20, 2, true);
    expect(parseWavHeader(adpcm).ok).toBe(false);
  });

  it('works on a view into a larger buffer', () => {
    const wav = buildWav({ encoding: 'pcm24', sampleRate: 48000, channels: [LEFT] });
    const big = new Uint8Array(wav.length + 10);
    big.set(wav, 7);
    const parsed = parseWav(big.subarray(7, 7 + wav.length));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(Array.from(parsed.value.samples)).toEqual(LEFT);
  });
});

describe('path normalization', () => {
  it('strips the extended length prefix', () => {
    expect(stripExtendedPrefix('\\\\?\\C:\\camilladsp\\coeffs\\a.wav')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
    expect(stripExtendedPrefix('\\\\?\\UNC\\server\\share\\a.wav')).toBe(
      '\\\\server\\share\\a.wav',
    );
    expect(normalizeFirPath('\\\\?\\C:\\camilladsp\\coeffs\\a.wav')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
  });

  it('keeps absolute paths and ignores the config dir for them', () => {
    expect(normalizeFirPath('C:\\camilladsp\\coeffs\\a.wav', 'D:\\other')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
    expect(normalizeFirPath('C:/camilladsp/coeffs/a.wav', 'D:\\other')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
    expect(normalizeFirPath('/srv/coeffs/a.wav', '/home/user/configs')).toBe('/srv/coeffs/a.wav');
  });

  it('resolves relative paths against the config dir', () => {
    expect(normalizeFirPath('..\\coeffs\\a.wav', 'C:\\camilladsp\\configs')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
    expect(normalizeFirPath('../coeffs/a.wav', 'C:\\camilladsp\\configs')).toBe(
      'C:\\camilladsp\\coeffs\\a.wav',
    );
    expect(normalizeFirPath('a.wav', '\\\\?\\C:\\camilladsp\\configs\\')).toBe(
      'C:\\camilladsp\\configs\\a.wav',
    );
    expect(normalizeFirPath('coeffs/a.wav', '/home/user/configs')).toBe(
      '/home/user/configs/coeffs/a.wav',
    );
    expect(normalizeFirPath('../coeffs/a.wav', '/home/user/configs/')).toBe(
      '/home/user/coeffs/a.wav',
    );
  });

  it('replaces filename tokens', () => {
    expect(replaceFilenameTokens('filter_$samplerate$_$channels$.wav', 192000, 2)).toBe(
      'filter_192000_2.wav',
    );
    expect(replaceFilenameTokens('plain.wav', 48000, 2)).toBe('plain.wav');
  });
});

describe('FFT', () => {
  it('finds the next power of two', () => {
    expect(nextPow2(1)).toBe(1);
    expect(nextPow2(1000)).toBe(1024);
    expect(nextPow2(131072)).toBe(131072);
    expect(nextPow2(131073)).toBe(262144);
  });

  it('matches a direct DFT', () => {
    const n = 64;
    const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) + 0.3 * Math.cos(i * 1.9) - 0.1 * i);
    const re = Float64Array.from(x);
    const im = new Float64Array(n);
    expect(fftRadix2(re, im)).toBe(true);
    for (let k = 0; k < n; k++) {
      let sr = 0;
      let si = 0;
      for (let i = 0; i < n; i++) {
        const a = (-2 * Math.PI * k * i) / n;
        sr += x[i] * Math.cos(a);
        si += x[i] * Math.sin(a);
      }
      expect(re[k]).toBeCloseTo(sr, 9);
      expect(im[k]).toBeCloseTo(si, 9);
    }
  });

  it('refuses lengths that are not a power of two', () => {
    const re = Float64Array.from([1, 2, 3]);
    expect(fftRadix2(re, new Float64Array(3))).toBe(false);
    expect(Array.from(re)).toEqual([1, 2, 3]);
    expect(fftRadix2(new Float64Array(4), new Float64Array(8))).toBe(false);
  });
});

describe('FIR response', () => {
  it('uses about 600 log spaced points from 5 Hz to Nyquist', () => {
    const r = firResponse([1], 192000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.f.length).toBe(600);
    expect(r.value.f[0]).toBe(5);
    expect(r.value.f[599]).toBe(96000);
    expect(r.value.fftSize).toBe(FIR_MIN_FFT_SIZE);
    expect(r.value.taps).toBe(1);
    expect(r.value.samplerate).toBe(192000);
    expect(logSpaced(10, 1000, 3)).toEqual([10, expect.closeTo(100, 9), 1000]);
  });

  it('pads to the next power of two for long filters', () => {
    const taps = new Float64Array(300000);
    taps[10] = 1;
    const r = firResponse(taps, 48000, { points: 10 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.fftSize).toBe(524288);
  });

  it('a delayed, scaled impulse is flat with zero phase once the delay is removed', () => {
    const taps = new Float64Array(4096);
    taps[1000] = -0.5;
    const r = firResponse(taps, 96000, { minFftSize: 8192 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(findPeakIndex(taps)).toBe(1000);
    expect(r.value.delaySamples).toBe(1000);
    for (let i = 0; i < r.value.f.length; i++) {
      expect(r.value.magnitude[i]).toBeCloseTo(-6.0206, 3);
      expect(Math.abs(r.value.phase[i])).toBeCloseTo(180, 6);
    }
    // Without the removal the phase is that of the delay (checked on an FFT bin).
    const bin = 96000 / 8192;
    const raw = firResponse(taps, 96000, { minFftSize: 8192, removeDelay: false, freqs: [bin] });
    expect(raw.ok).toBe(true);
    if (!raw.ok) return;
    expect(raw.value.delaySamples).toBe(0);
    expect(phaseDiff(raw.value.phase[0], 180 - (360 * bin * 1000) / 96000)).toBeLessThan(0.01);
  });

  it('matches the transfer function of a short filter', () => {
    const fs = 48000;
    // Two point average: |H| = cos(pi f / fs), with a null at Nyquist.
    const avg = firResponse([0.5, 0.5], fs, { removeDelay: false });
    expect(avg.ok).toBe(true);
    if (!avg.ok) return;
    for (let i = 0; i < avg.value.f.length - 1; i++) {
      const f = avg.value.f[i];
      expect(avg.value.magnitude[i]).toBeCloseTo(20 * Math.log10(Math.cos((Math.PI * f) / fs)), 4);
      expect(avg.value.phase[i]).toBeCloseTo((-180 * f) / fs, 4);
    }
    expect(avg.value.magnitude[avg.value.f.length - 1]).toBeLessThan(-150);
    expect(Number.isFinite(avg.value.magnitude[avg.value.f.length - 1])).toBe(true);
  });

  it('matches a direct evaluation for a windowed sinc lowpass', () => {
    const fs = 48000;
    const n = 511;
    const mid = (n - 1) / 2;
    const fc = 2000 / fs;
    const taps = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = i - mid;
      const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
      taps[i] = sinc * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    }
    const r = firResponse(taps, fs);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.delaySamples).toBe(mid);
    for (let i = 0; i < r.value.f.length; i += 7) {
      const want = dtft(taps, fs, r.value.f[i], mid);
      if (want.magnitude < -40) continue;
      expect(Math.abs(r.value.magnitude[i] - want.magnitude)).toBeLessThan(0.001);
      expect(phaseDiff(r.value.phase[i], want.phase)).toBeLessThan(0.01);
    }
    expect(r.value.magnitude[0]).toBeCloseTo(0, 2);
  });

  it('accepts explicit frequencies and clamps them to 0 .. Nyquist', () => {
    const r = firResponse([1, 0, 0, 0], 48000, { freqs: [-5, 0, 1000, 24000, 50000] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.f).toEqual([-5, 0, 1000, 24000, 50000]);
    for (const m of r.value.magnitude) expect(m).toBeCloseTo(0, 9);
  });

  it('reports invalid input', () => {
    expect(firResponse([], 48000).ok).toBe(false);
    expect(firResponse([1], 0).ok).toBe(false);
  });
});

describe('loadFirResponse', () => {
  it('reports a missing file as not_found, without throwing', async () => {
    const r = await loadFirResponse('does-not-exist.wav', { configDir: HERE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('not_found');
    expect(r.path).toMatch(/does-not-exist\.wav$/);
  });

  it('reports a file that is not a WAV as invalid', async () => {
    const r = await loadFirResponse('fir.test.ts', { configDir: HERE });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('invalid');
  });
});

// Real coefficient files on this machine (read only), given by path so none is named in the repo:
//   STUDIO_TEST_FIR_REPHASE: rePhase export, float32 mono 192 kHz, 131072 taps, plain 44-byte header
//   STUDIO_TEST_FIR_CHUNKS:  32768 taps with fact and PEAK chunks
// Without them these tests are skipped.
const REPHASE = process.env.STUDIO_TEST_FIR_REPHASE ?? '';
const MF = process.env.STUDIO_TEST_FIR_CHUNKS ?? '';

describe('real coefficient files', () => {
  it.skipIf(!REPHASE || !existsSync(REPHASE))('rePhase float32 mono 192 kHz, 131072 taps', async () => {
    const header = parseWavHeader(readFileSync(REPHASE));
    expect(header.ok).toBe(true);
    if (!header.ok) return;
    expect(header.value).toMatchObject({
      sampleRate: 192000,
      channels: 1,
      bitsPerSample: 32,
      sampleFormat: 'float',
      frames: 131072,
      dataOffset: 44,
    });

    const r = await loadFirResponse('\\\\?\\' + REPHASE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.path).toBe(REPHASE);
    expect(r.value.samplerate).toBe(192000);
    expect(r.value.taps).toBe(131072);
    expect(r.value.fftSize).toBe(262144);
    expect(r.value.f.length).toBe(600);
    expect(r.value.magnitude.every(Number.isFinite)).toBe(true);
    expect(r.value.phase.every((p) => p >= -180 && p <= 180)).toBe(true);

    const wav = parseWav(readFileSync(REPHASE));
    if (!wav.ok) return;
    for (let i = 0; i < 600; i += 40) {
      const want = dtft(wav.value.samples, 192000, r.value.f[i], r.value.delaySamples);
      if (want.magnitude < -60) continue;
      expect(Math.abs(r.value.magnitude[i] - want.magnitude)).toBeLessThan(0.01);
      expect(phaseDiff(r.value.phase[i], want.phase)).toBeLessThan(0.1);
    }
  });

  it.skipIf(!MF || !existsSync(MF))('32768 taps with fact and PEAK chunks', async () => {
    const header = parseWavHeader(readFileSync(MF));
    expect(header.ok).toBe(true);
    if (!header.ok) return;
    expect(header.value).toMatchObject({
      sampleRate: 192000,
      channels: 1,
      sampleFormat: 'float',
      frames: 32768,
      dataOffset: 80,
    });

    const r = await loadFirResponse(path.basename(MF), { configDir: path.dirname(MF) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.taps).toBe(32768);
    expect(r.value.fftSize).toBe(262144);
    // Linear phase: the peak is in the middle and the phase is flat in band.
    expect(r.value.delaySamples).toBe(16384);

    const wav = parseWav(readFileSync(MF));
    if (!wav.ok) return;
    for (let i = 0; i < 600; i += 40) {
      const want = dtft(wav.value.samples, 192000, r.value.f[i], r.value.delaySamples);
      if (want.magnitude < -60) continue;
      expect(Math.abs(r.value.magnitude[i] - want.magnitude)).toBeLessThan(0.01);
      expect(phaseDiff(r.value.phase[i], want.phase)).toBeLessThan(0.1);
    }
  });
});
