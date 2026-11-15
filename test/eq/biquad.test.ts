import { describe, it, expect } from 'vitest';
import type { BiquadCoefficients, BiquadParameters } from '../../src/eq/biquad.ts';
import {
  biquadCoefficients,
  biquadResponse,
  evalBiquad,
  isStable,
  makeBiquad,
  validateBiquad,
} from '../../src/eq/biquad.ts';
import {
  MAG_TOLERANCE_DB,
  PHASE_TOLERANCE_DEG,
  deviation,
  loadFixture,
  loadFixtures,
} from './fixtures.ts';

/** Gain (dB) and phase (deg) at one frequency, as in the CamillaDSP unit tests. */
function gainAndPhase(coeffs: BiquadCoefficients, f: number, fs: number): [number, number] {
  const r = biquadResponse(coeffs, [f], fs);
  return [r.magnitude[0], r.phase[0]];
}

function expectRelative(left: number, right: number, maxdiff: number) {
  expect(Math.abs(left / right - 1.0)).toBeLessThan(maxdiff);
}

describe('biquad vs CamillaGUI backend fixtures', () => {
  const fixtures = loadFixtures('Biquad');

  it('has the reference cases', () => {
    const names = fixtures.map((f) => f.name);
    for (const name of [
      'low_boost',
      'peaking_q',
      'peaking_bandwidth',
      'lowshelf_q',
      'highshelf_q',
      'notch_q',
      'lowpass_q',
      'highpass_q',
    ]) {
      expect(names).toContain(name);
    }
  });

  for (const fixture of fixtures) {
    it(`${fixture.name} @ ${fixture.samplerate} Hz`, () => {
      const result = evalBiquad(fixture.samplerate, fixture.config.parameters, fixture.f);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const d = deviation(fixture, result.value);
      expect(d.compared).toBeGreaterThan(100);
      expect(d.maxMagnitude).toBeLessThan(MAG_TOLERANCE_DB);
      expect(d.maxPhase).toBeLessThan(PHASE_TOLERANCE_DEG);
    });
  }

  it('low_Boost: Lowshelf 90 Hz +9 dB slope 8 @ 192 kHz', () => {
    const fixture = loadFixture('low_boost');
    expect(fixture.config.parameters).toEqual({ type: 'Lowshelf', freq: 90, gain: 9, slope: 8 });
    const made = makeBiquad(192000, fixture.config.parameters);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const [gainLf] = gainAndPhase(made.value, 1, 192000);
    const [gainF0] = gainAndPhase(made.value, 90, 192000);
    const [gainHf] = gainAndPhase(made.value, 5000, 192000);
    expect(gainLf).toBeCloseTo(9, 2);
    expect(gainF0).toBeCloseTo(4.5, 2);
    expect(gainHf).toBeCloseTo(0, 2);
  });
});

// The expectations of the unit tests in CamillaDSP's biquad.rs.
describe('biquad, CamillaDSP unit test expectations', () => {
  const fs = 44100;
  const make = (p: BiquadParameters) => {
    const c = biquadCoefficients(fs, p);
    expect(isStable(c)).toBe(true);
    return c;
  };
  const close = (value: number, expected: number, maxdiff: number) =>
    expect(Math.abs(value - expected)).toBeLessThan(maxdiff);

  it('lowpass', () => {
    const c = make({ type: 'Lowpass', freq: 100, q: Math.SQRT1_2 });
    close(gainAndPhase(c, 100, fs)[0], -3.0, 0.1);
    close(gainAndPhase(c, 10, fs)[0], 0.0, 0.1);
    close(gainAndPhase(c, 400, fs)[0], -24.0, 0.2);
  });

  it('highpass', () => {
    const c = make({ type: 'Highpass', freq: 100, q: Math.SQRT1_2 });
    close(gainAndPhase(c, 100, fs)[0], -3.0, 0.1);
    close(gainAndPhase(c, 25, fs)[0], -24.0, 0.2);
    close(gainAndPhase(c, 400, fs)[0], 0.0, 0.1);
  });

  it('first order lowpass and highpass', () => {
    const lp = make({ type: 'LowpassFO', freq: 100 });
    close(gainAndPhase(lp, 100, fs)[0], -3.0, 0.1);
    close(gainAndPhase(lp, 10, fs)[0], 0.0, 0.1);
    close(gainAndPhase(lp, 400, fs)[0], -12.3, 0.1);
    const hp = make({ type: 'HighpassFO', freq: 100 });
    close(gainAndPhase(hp, 100, fs)[0], -3.0, 0.1);
    close(gainAndPhase(hp, 25, fs)[0], -12.3, 0.1);
    close(gainAndPhase(hp, 800, fs)[0], 0.0, 0.1);
  });

  it('peaking', () => {
    const c = make({ type: 'Peaking', freq: 100, gain: 7, q: 3 });
    close(gainAndPhase(c, 100, fs)[0], 7.0, 0.1);
    close(gainAndPhase(c, 25, fs)[0], 0.0, 0.1);
    close(gainAndPhase(c, 400, fs)[0], 0.0, 0.1);
  });

  it('bandpass', () => {
    const c = make({ type: 'Bandpass', freq: 100, q: 1 });
    close(gainAndPhase(c, 100, fs)[0], 0.0, 0.1);
    close(gainAndPhase(c, 25, fs)[0], -12.0, 0.3);
    close(gainAndPhase(c, 400, fs)[0], -12.0, 0.3);
  });

  it('notch', () => {
    const c = make({ type: 'Notch', freq: 100, q: 3 });
    expect(gainAndPhase(c, 100, fs)[0]).toBeLessThan(-40.0);
    close(gainAndPhase(c, 25, fs)[0], 0.0, 0.1);
    close(gainAndPhase(c, 400, fs)[0], 0.0, 0.1);
  });

  it('general notch, highpass and lowpass like', () => {
    const hp = make({
      type: 'GeneralNotch',
      freq_p: 2000,
      freq_z: 1000,
      q_p: 1,
      normalize_at_dc: false,
    });
    expect(gainAndPhase(hp, 1000, fs)[0]).toBeLessThan(-40.0);
    close(gainAndPhase(hp, 1, fs)[0], -12.1, 0.1);
    close(gainAndPhase(hp, 20000, fs)[0], 0.0, 0.1);
    const lp = make({
      type: 'GeneralNotch',
      freq_p: 500,
      freq_z: 1000,
      q_p: 1,
      normalize_at_dc: true,
    });
    expect(gainAndPhase(lp, 1000, fs)[0]).toBeLessThan(-40.0);
    close(gainAndPhase(lp, 1, fs)[0], 0.0, 0.1);
    close(gainAndPhase(lp, 20000, fs)[0], -12.1, 0.1);
  });

  it('general notch does not normalize at DC by default', () => {
    const base = { type: 'GeneralNotch', freq_p: 500, freq_z: 1000, q_p: 1 } as const;
    const off = biquadCoefficients(fs, { ...base, normalize_at_dc: false });
    expect(biquadCoefficients(fs, base)).toEqual(off);
    expect(biquadCoefficients(fs, { ...base, normalize_at_dc: null })).toEqual(off);
  });

  it('allpass', () => {
    const c = make({ type: 'Allpass', freq: 100, q: 3 });
    const [g0, p0] = gainAndPhase(c, 100, fs);
    const [gh, ph] = gainAndPhase(c, 10000, fs);
    const [gl, pl] = gainAndPhase(c, 1, fs);
    close(g0, 0.0, 0.1);
    close(gl, 0.0, 0.1);
    close(gh, 0.0, 0.1);
    close(Math.abs(p0), 180.0, 0.5);
    close(pl, 0.0, 0.5);
    close(ph, 0.0, 0.5);
  });

  it('first order allpass', () => {
    const c = make({ type: 'AllpassFO', freq: 100 });
    const [g0, p0] = gainAndPhase(c, 100, fs);
    const [gh, ph] = gainAndPhase(c, 10000, fs);
    const [gl, pl] = gainAndPhase(c, 1, fs);
    close(g0, 0.0, 0.1);
    close(gl, 0.0, 0.1);
    close(gh, 0.0, 0.1);
    close(Math.abs(p0), 90.0, 0.5);
    close(pl, 0.0, 2.0);
    close(Math.abs(ph), 180.0, 2.0);
  });

  it('highshelf with slope', () => {
    const c = make({ type: 'Highshelf', freq: 100, slope: 6, gain: -24 });
    close(gainAndPhase(c, 100, fs)[0], -12.0, 0.1);
    close(gainAndPhase(c, 200, fs)[0], -18.0, 1.0);
    close(gainAndPhase(c, 50, fs)[0], -6.0, 1.0);
    close(gainAndPhase(c, 1, fs)[0], 0.0, 0.1);
    close(gainAndPhase(c, 10000, fs)[0], -24.0, 0.1);
  });

  it('lowshelf with slope', () => {
    const c = make({ type: 'Lowshelf', freq: 100, slope: 6, gain: -24 });
    close(gainAndPhase(c, 100, fs)[0], -12.0, 0.1);
    close(gainAndPhase(c, 200, fs)[0], -6.0, 1.0);
    close(gainAndPhase(c, 50, fs)[0], -18.0, 1.0);
    close(gainAndPhase(c, 1, fs)[0], -24.0, 0.1);
    close(gainAndPhase(c, 10000, fs)[0], 0.0, 0.1);
  });

  it('shelves: slope 12 equals q 1/sqrt(2)', () => {
    for (const type of ['Lowshelf', 'Highshelf'] as const) {
      const s = biquadCoefficients(fs, { type, freq: 100, slope: 12, gain: -24 });
      const q = biquadCoefficients(fs, { type, freq: 100, q: Math.SQRT1_2, gain: -24 });
      for (const k of ['a1', 'a2', 'b0', 'b1', 'b2'] as const) expectRelative(s[k], q[k], 0.001);
    }
  });

  it('bandwidth of one octave equals q sqrt(2)', () => {
    for (const type of ['Bandpass', 'Notch', 'Allpass'] as const) {
      const bw = biquadCoefficients(fs, { type, freq: 100, bandwidth: 1 });
      const q = biquadCoefficients(fs, { type, freq: 100, q: Math.SQRT2 });
      for (const k of ['a1', 'a2', 'b0', 'b2'] as const) expectRelative(bw[k], q[k], 0.001);
      if (type === 'Bandpass') {
        expect(bw.b1).toBe(0);
        expect(q.b1).toBe(0);
      } else {
        expectRelative(bw.b1, q.b1, 0.001);
      }
    }
    const bw = biquadCoefficients(fs, { type: 'Peaking', freq: 100, gain: 5, bandwidth: 1 });
    const q = biquadCoefficients(fs, { type: 'Peaking', freq: 100, gain: 5, q: Math.SQRT2 });
    for (const k of ['a1', 'a2', 'b0', 'b1', 'b2'] as const) expectRelative(bw[k], q[k], 0.001);
  });

  it('impulse response of a lowpass', () => {
    const c = biquadCoefficients(fs, { type: 'Lowpass', freq: 10000, q: 0.5 });
    const expected = [0.215, 0.461, 0.281, 0.039, 0.004, 0.0, 0.0, 0.0];
    let s1 = 0;
    let s2 = 0;
    expected.forEach((want, i) => {
      const input = i === 0 ? 1 : 0;
      const out = s1 + c.b0 * input;
      s1 = s2 + c.b1 * input - c.a1 * out;
      s2 = c.b2 * input - c.a2 * out;
      expect(Math.abs(out - want)).toBeLessThan(1e-3);
    });
  });
});

describe('biquad details', () => {
  it('Free passes the coefficients through', () => {
    const p = { type: 'Free', a1: -1.7, a2: 0.75, b0: 0.6, b1: -0.9, b2: 0.4 } as const;
    expect(biquadCoefficients(48000, p)).toEqual({
      a1: -1.7,
      a2: 0.75,
      b0: 0.6,
      b1: -0.9,
      b2: 0.4,
    });
  });

  it('q wins over bandwidth and slope when both are given, as in CamillaDSP', () => {
    const both = { type: 'Peaking', freq: 1000, gain: 3, q: 2, bandwidth: 0.2 } as BiquadParameters;
    expect(biquadCoefficients(48000, both)).toEqual(
      biquadCoefficients(48000, { type: 'Peaking', freq: 1000, gain: 3, q: 2 }),
    );
    const shelf = { type: 'Lowshelf', freq: 100, gain: 3, q: 0.7, slope: 3 } as BiquadParameters;
    expect(biquadCoefficients(48000, shelf)).toEqual(
      biquadCoefficients(48000, { type: 'Lowshelf', freq: 100, gain: 3, q: 0.7 }),
    );
  });

  it('LinkwitzTransform reaches the target at low frequency', () => {
    const made = makeBiquad(96000, {
      type: 'LinkwitzTransform',
      freq_act: 50,
      q_act: 0.9,
      freq_target: 25,
      q_target: 0.6,
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    // DC gain is (f_act / f_target)^2 = 4, i.e. +12.04 dB.
    expect(gainAndPhase(made.value, 0.01, 96000)[0]).toBeCloseTo(12.04, 2);
    expect(gainAndPhase(made.value, 20000, 96000)[0]).toBeCloseTo(0, 2);
  });

  it('evaluates a cascade of sections', () => {
    const a = biquadCoefficients(48000, { type: 'Peaking', freq: 1000, gain: 3, q: 2 });
    const b = biquadCoefficients(48000, { type: 'Lowshelf', freq: 100, gain: -4, q: 0.7 });
    const freqs = [20, 100, 1000, 10000];
    const ra = biquadResponse(a, freqs, 48000);
    const rb = biquadResponse(b, freqs, 48000);
    const both = biquadResponse([a, b], freqs, 48000);
    for (let i = 0; i < freqs.length; i++) {
      expect(both.magnitude[i]).toBeCloseTo(ra.magnitude[i] + rb.magnitude[i], 10);
      expect(both.phase[i]).toBeCloseTo(ra.phase[i] + rb.phase[i], 10);
    }
    expect(Array.from(both.f)).toEqual(freqs);
  });
});

describe('biquad validation', () => {
  const fs = 48000;
  const error = (p: unknown) => validateBiquad(fs, p as BiquadParameters);

  it('accepts valid filters', () => {
    expect(error({ type: 'Lowshelf', freq: 90, gain: 9, slope: 8 })).toBeNull();
    expect(error({ type: 'Lowshelf', freq: 90, gain: 9, slope: 12 })).toBeNull();
    expect(error({ type: 'Peaking', freq: 1000, gain: -3, q: 1 })).toBeNull();
    expect(error({ type: 'Peaking', freq: 1000, gain: -3, bandwidth: 1 })).toBeNull();
    expect(error({ type: 'GeneralNotch', freq_p: 500, freq_z: 1000, q_p: 1 })).toBeNull();
  });

  it('checks the frequency', () => {
    expect(error({ type: 'Lowpass', freq: 0, q: 0.7 })).toBe('Frequency must be > 0');
    expect(error({ type: 'Lowpass', freq: -10, q: 0.7 })).toBe('Frequency must be > 0');
    expect(error({ type: 'Lowpass', freq: 24000, q: 0.7 })).toBe(
      'Frequency must be < samplerate/2',
    );
    expect(error({ type: 'AllpassFO', freq: 30000 })).toBe('Frequency must be < samplerate/2');
    expect(error({ type: 'Peaking', freq: 23999, gain: 1, q: 1 })).toBeNull();
    // The same filter is fine at a higher rate.
    expect(validateBiquad(192000, { type: 'Lowpass', freq: 24000, q: 0.7 })).toBeNull();
  });

  it('checks q, bandwidth and slope', () => {
    expect(error({ type: 'Highpass', freq: 100, q: 0 })).toBe('Q must be > 0');
    expect(error({ type: 'Peaking', freq: 100, gain: 1, q: -1 })).toBe('Q must be > 0');
    expect(error({ type: 'Highshelf', freq: 100, gain: 1, q: 0 })).toBe('Q must be > 0');
    expect(error({ type: 'GeneralNotch', freq_p: 500, freq_z: 1000, q_p: 0 })).toBe(
      'Q must be > 0',
    );
    expect(error({ type: 'Notch', freq: 100, bandwidth: 0 })).toBe('Bandwidth must be > 0');
    expect(error({ type: 'Peaking', freq: 100, gain: 1, bandwidth: -1 })).toBe(
      'Bandwidth must be > 0',
    );
    expect(error({ type: 'Lowshelf', freq: 100, gain: 1, slope: 0 })).toBe('Slope must be > 0');
    expect(error({ type: 'Lowshelf', freq: 100, gain: 1, slope: 12.1 })).toBe(
      'Slope must be <= 12.0',
    );
  });

  it('checks LinkwitzTransform and GeneralNotch', () => {
    const lt = { type: 'LinkwitzTransform', freq_act: 50, q_act: 0.9, freq_target: 25, q_target: 0.6 };
    expect(error(lt)).toBeNull();
    expect(error({ ...lt, freq_target: 0 })).toBe('Frequency must be > 0');
    expect(error({ ...lt, freq_act: 24000 })).toBe('Frequency must be < samplerate/2');
    expect(error({ ...lt, q_act: 0 })).toBe('Q must be > 0');
    expect(error({ type: 'GeneralNotch', freq_p: 0, freq_z: 1000, q_p: 1 })).toBe(
      'Pole and zero frequencies must be > 0',
    );
    expect(error({ type: 'GeneralNotch', freq_p: 500, freq_z: 24000, q_p: 1 })).toBe(
      'Pole and zero frequencies must be < samplerate/2',
    );
  });

  it('rejects unstable filters', () => {
    expect(error({ type: 'Free', a1: -2.1, a2: 1.2, b0: 1, b1: 0, b2: 0 })).toBe(
      'Unstable filter specified',
    );
    expect(error({ type: 'Free', a1: 0, a2: 1, b0: 1, b1: 0, b2: 0 })).toBe(
      'Unstable filter specified',
    );
    expect(error({ type: 'Free', a1: -1.7, a2: 0.75, b0: 1, b1: 0, b2: 0 })).toBeNull();
  });

  it('reports malformed parameters instead of throwing', () => {
    expect(error({ type: 'Nope', freq: 100 })).toMatch(/Unknown biquad type/);
    expect(error({ type: 'Lowpass', freq: 100 })).toMatch(/'q'/);
    expect(error({ type: 'Peaking', freq: 100, gain: 1 })).toMatch(/'q' or 'bandwidth'/);
    expect(error({ type: 'Lowshelf', freq: 100, gain: 1 })).toMatch(/'q' or 'slope'/);
    expect(error({ type: 'Peaking', freq: NaN, gain: 1, q: 1 })).toMatch(/'freq'/);
    expect(error(null)).toMatch(/Invalid/);
    const made = makeBiquad(fs, { type: 'Lowpass', freq: 30000, q: 0.7 });
    expect(made).toEqual({ ok: false, error: 'Frequency must be < samplerate/2' });
    expect(evalBiquad(fs, { type: 'Lowpass', freq: 30000, q: 0.7 }, [100]).ok).toBe(false);
    expect(validateBiquad(0, { type: 'Lowpass', freq: 100, q: 0.7 })).toMatch(/Samplerate/);
  });
});
