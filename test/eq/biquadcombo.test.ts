import { describe, it, expect } from 'vitest';
import type { BiquadComboParameters } from '../../src/eq/biquadcombo.ts';
import {
  butterworthQ,
  comboSections,
  evalBiquadCombo,
  linkwitzRileyQ,
  makeBiquadCombo,
  validateBiquadCombo,
} from '../../src/eq/biquadcombo.ts';
import { evalBiquad } from '../../src/eq/biquad.ts';
import { logFreqGrid } from '../../src/eq/freq.ts';
import { MAG_TOLERANCE_DB, PHASE_TOLERANCE_DEG, deviation, loadFixtures } from './fixtures.ts';

function expectClose(values: number[], expected: number[], maxdiff: number) {
  expect(values.length).toBe(expected.length);
  values.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThan(maxdiff));
}

describe('biquad combo vs CamillaGUI backend fixtures', () => {
  const fixtures = loadFixtures('BiquadCombo');

  it('has the reference cases', () => {
    const names = fixtures.map((f) => f.name);
    for (const order of [2, 4, 6, 8]) {
      expect(names).toContain(`butterworth_lowpass_${order}`);
      expect(names).toContain(`butterworth_highpass_${order}`);
      expect(names).toContain(`linkwitzriley_lowpass_${order}`);
      expect(names).toContain(`linkwitzriley_highpass_${order}`);
    }
    for (const order of [1, 3, 5, 7]) expect(names).toContain(`butterworth_lowpass_${order}`);
    expect(names).toContain('tilt_up');
  });

  for (const fixture of fixtures) {
    it(`${fixture.name} @ ${fixture.samplerate} Hz`, () => {
      const result = evalBiquadCombo(fixture.samplerate, fixture.config.parameters, fixture.f);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const d = deviation(fixture, result.value);
      expect(d.compared).toBeGreaterThan(60);
      expect(d.maxMagnitude).toBeLessThan(MAG_TOLERANCE_DB);
      expect(d.maxPhase).toBeLessThan(PHASE_TOLERANCE_DEG);
    });
  }
});

// The expectations of the unit tests in CamillaDSP's biquadcombo.rs.
describe('q values', () => {
  it('butterworth', () => {
    expectClose(butterworthQ(2), [0.707], 0.01);
    expectClose(butterworthQ(5), [1.62, 0.62, -1.0], 0.01);
    expectClose(butterworthQ(8), [2.56, 0.9, 0.6, 0.51], 0.01);
    expect(butterworthQ(1)).toEqual([-1.0]);
  });

  it('linkwitz-riley', () => {
    expectClose(linkwitzRileyQ(2), [0.5], 1e-12);
    expectClose(linkwitzRileyQ(4), [0.707, 0.707], 0.01);
    expectClose(linkwitzRileyQ(6), [1.0, 1.0, 0.5], 1e-9);
    expectClose(linkwitzRileyQ(8), [1.307, 0.541, 1.307, 0.541], 0.01);
    expectClose(linkwitzRileyQ(10), [1.62, 0.62, 1.62, 0.62, 0.5], 0.01);
  });
});

describe('sections', () => {
  it('odd Butterworth orders end with a first order section', () => {
    expect(comboSections({ type: 'ButterworthLowpass', freq: 1000, order: 3 })).toEqual([
      { type: 'Lowpass', freq: 1000, q: butterworthQ(3)[0] },
      { type: 'LowpassFO', freq: 1000 },
    ]);
    expect(comboSections({ type: 'ButterworthHighpass', freq: 80, order: 1 })).toEqual([
      { type: 'HighpassFO', freq: 80 },
    ]);
    const hp4 = comboSections({ type: 'ButterworthHighpass', freq: 80, order: 4 });
    expect(hp4.map((s) => s.type)).toEqual(['Highpass', 'Highpass']);
  });

  it('LR2 is a single section with q 0.5', () => {
    expect(comboSections({ type: 'LinkwitzRileyHighpass', freq: 80, order: 2 })).toEqual([
      { type: 'Highpass', freq: 80, q: 0.5 },
    ]);
    expect(comboSections({ type: 'LinkwitzRileyLowpass', freq: 80, order: 6 }).length).toBe(3);
  });

  it('Tilt is a low and a high shelf with half the gain each', () => {
    expect(comboSections({ type: 'Tilt', gain: 6 })).toEqual([
      { type: 'Lowshelf', freq: 110.0, q: 0.35, gain: -3 },
      { type: 'Highshelf', freq: 3500.0, q: 0.35, gain: 3 },
    ]);
  });

  it('FivePointPeq is lowshelf, three peaks and highshelf', () => {
    const peq: BiquadComboParameters = {
      type: 'FivePointPeq',
      fls: 60,
      qls: 0.7,
      gls: 3,
      fp1: 200,
      qp1: 1.4,
      gp1: -2.5,
      fp2: 1000,
      qp2: 2,
      gp2: 4,
      fp3: 4000,
      qp3: 3,
      gp3: -1.5,
      fhs: 10000,
      qhs: 0.7,
      ghs: 2,
    };
    const sections = comboSections(peq);
    expect(sections.map((s) => s.type)).toEqual([
      'Lowshelf',
      'Peaking',
      'Peaking',
      'Peaking',
      'Highshelf',
    ]);
    expect(sections[2]).toEqual({ type: 'Peaking', freq: 1000, q: 2, gain: 4 });
  });

  it('GraphicEqualizer skips flat bands and spreads the rest over the range', () => {
    const sections = comboSections({
      type: 'GraphicEqualizer',
      freq_min: 20,
      freq_max: 20000,
      gains: [3, 0, -2],
    });
    expect(sections.length).toBe(2);
    const bw = Math.log2(1000) / 3;
    const [first, last] = sections as any[];
    expect(first.type).toBe('Peaking');
    expect(first.gain).toBe(3);
    expect(first.bandwidth).toBeCloseTo(bw, 5);
    expect(first.freq).toBeCloseTo(20 * 2 ** (0.5 * bw), 2);
    expect(last.freq).toBeCloseTo(20 * 2 ** (2.5 * bw), 1);
    expect(last.gain).toBe(-2);
    // 20 Hz - 20 kHz is the default range.
    expect(comboSections({ type: 'GraphicEqualizer', gains: [3, 0, -2] })).toEqual(sections);
  });

  it('a combo equals the cascade of its sections', () => {
    const fs = 96000;
    const freqs = logFreqGrid(5, 20000, 50);
    const made = makeBiquadCombo(fs, { type: 'LinkwitzRileyLowpass', freq: 1500, order: 8 });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.value.sections.length).toBe(4);
    expect(made.value.coeffs.length).toBe(4);
    const combo = evalBiquadCombo(fs, { type: 'LinkwitzRileyLowpass', freq: 1500, order: 8 }, freqs);
    expect(combo.ok).toBe(true);
    if (!combo.ok) return;
    const sum = new Float64Array(freqs.length);
    for (const section of made.value.sections) {
      const r = evalBiquad(fs, section, freqs);
      expect(r.ok).toBe(true);
      if (r.ok) r.value.magnitude.forEach((m, i) => (sum[i] += m));
    }
    for (let i = 0; i < freqs.length; i++) expect(combo.value.magnitude[i]).toBeCloseTo(sum[i], 8);
  });
});

// The cascades are the bilinear transform of the analog prototypes, so the
// magnitude is known in closed form. This also covers the deep stop band,
// where the backend fixtures are clamped at -300 dB. Double precision runs
// out further down, so the comparison stops at -280 dB.
describe('analytic magnitude', () => {
  const ANALYTIC_FLOOR_DB = -280;
  const fs = 192000;
  const fc = 2000;
  const freqs = logFreqGrid(1, 95000, 200);
  const butterworthDb = (f: number, order: number, highpass: boolean) => {
    let x = Math.tan((Math.PI * f) / fs) / Math.tan((Math.PI * fc) / fs);
    if (highpass) x = 1 / x;
    return -10 * Math.log10(1 + x ** (2 * order));
  };

  for (const order of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`Butterworth order ${order}`, () => {
      for (const highpass of [false, true]) {
        const type = highpass ? 'ButterworthHighpass' : 'ButterworthLowpass';
        const r = evalBiquadCombo(fs, { type, freq: fc, order }, freqs);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        for (let i = 0; i < freqs.length; i++) {
          const want = butterworthDb(freqs[i], order, highpass);
          if (want < ANALYTIC_FLOOR_DB) continue;
          expect(Math.abs(r.value.magnitude[i] - want)).toBeLessThan(1e-4);
        }
      }
    });
  }

  for (const order of [2, 4, 6, 8]) {
    it(`Linkwitz-Riley order ${order}`, () => {
      for (const highpass of [false, true]) {
        const type = highpass ? 'LinkwitzRileyHighpass' : 'LinkwitzRileyLowpass';
        const r = evalBiquadCombo(fs, { type, freq: fc, order }, freqs);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        for (let i = 0; i < freqs.length; i++) {
          const want = 2 * butterworthDb(freqs[i], order / 2, highpass);
          if (want < ANALYTIC_FLOOR_DB) continue;
          expect(Math.abs(r.value.magnitude[i] - want)).toBeLessThan(1e-4);
        }
        // -6 dB at the crossover frequency.
        const at = evalBiquadCombo(fs, { type, freq: fc, order }, [fc]);
        if (at.ok) expect(at.value.magnitude[0]).toBeCloseTo(-6.0206, 4);
      }
    });
  }
});

describe('biquad combo validation', () => {
  const fs = 48000;
  const error = (p: unknown) => validateBiquadCombo(fs, p as BiquadComboParameters);

  it('Linkwitz-Riley needs an even non-zero order', () => {
    const lr = { type: 'LinkwitzRileyHighpass', freq: 1000 };
    expect(error({ ...lr, order: 6 })).toBeNull();
    expect(error({ ...lr, order: 5 })).toBe('LR order must be an even non-zero number');
    expect(error({ ...lr, order: 0 })).toBe('LR order must be an even non-zero number');
    expect(error({ ...lr, freq: 0, order: 2 })).toBe('Frequency must be > 0');
    expect(error({ ...lr, freq: 25000, order: 2 })).toBe('Frequency must be < samplerate/2');
  });

  it('Butterworth accepts any order above zero', () => {
    const bw = { type: 'ButterworthHighpass', freq: 1000 };
    expect(error({ ...bw, order: 6 })).toBeNull();
    expect(error({ ...bw, order: 5 })).toBeNull();
    expect(error({ ...bw, order: 0 })).toBe('Butterworth order must be larger than zero');
    expect(error({ ...bw, freq: 0, order: 2 })).toBe('Frequency must be > 0');
    expect(error({ ...bw, freq: 25000, order: 2 })).toBe('Frequency must be < samplerate/2');
    expect(error({ ...bw, order: 2.5 })).toMatch(/order/);
    expect(error({ ...bw, order: -2 })).toMatch(/order/);
  });

  it('Tilt gain is limited to +-100 dB', () => {
    expect(error({ type: 'Tilt', gain: 6 })).toBeNull();
    expect(error({ type: 'Tilt', gain: -100 })).toBe('Gain must be > -100');
    expect(error({ type: 'Tilt', gain: 100 })).toBe('Gain must be < 100');
  });

  it('FivePointPeq checks q and frequency', () => {
    const peq = {
      type: 'FivePointPeq',
      fls: 60,
      qls: 0.7,
      gls: 3,
      fp1: 200,
      qp1: 1.4,
      gp1: -2.5,
      fp2: 1000,
      qp2: 2,
      gp2: 4,
      fp3: 4000,
      qp3: 3,
      gp3: -1.5,
      fhs: 10000,
      qhs: 0.7,
      ghs: 2,
    };
    expect(error(peq)).toBeNull();
    expect(error({ ...peq, qp2: 0 })).toBe('All Q-values must be > 0');
    // CamillaDSP's message for a frequency at or above Nyquist.
    expect(error({ ...peq, fhs: 24000 })).toBe('All frequencies must be > 0');
    const { ghs: _ghs, ...missing } = peq;
    expect(error(missing)).toMatch(/'ghs'/);
  });

  it('GraphicEqualizer checks range and gains', () => {
    const geq = { type: 'GraphicEqualizer', gains: [1, -2, 3] };
    expect(error(geq)).toBeNull();
    expect(error({ ...geq, freq_min: null, freq_max: null })).toBeNull();
    expect(error({ ...geq, freq_min: 0 })).toBe('Min and max requencies must be > 0');
    expect(error({ ...geq, freq_max: 24000 })).toBe(
      'Min and max frequencies must be < samplerate/2',
    );
    expect(error({ ...geq, freq_min: 500, freq_max: 400 })).toBe(
      'Min frequency must be lower than max frequency',
    );
    expect(error({ ...geq, gains: [0, 40.5] })).toBe('Equalizer gains must be withing +- 40 dB');
    expect(error({ ...geq, gains: 'x' })).toMatch(/gains/);
    // The default 20 kHz upper limit does not fit below Nyquist at 32 kHz.
    expect(validateBiquadCombo(32000, { type: 'GraphicEqualizer', gains: [1] })).toBe(
      'Min and max frequencies must be < samplerate/2',
    );
  });

  it('reports malformed parameters instead of throwing', () => {
    expect(error({ type: 'Nope' })).toMatch(/Unknown biquad combo type/);
    expect(error(null)).toMatch(/Invalid/);
    expect(makeBiquadCombo(fs, { type: 'Tilt', gain: 200 })).toEqual({
      ok: false,
      error: 'Gain must be < 100',
    });
    expect(evalBiquadCombo(fs, { type: 'Tilt', gain: 200 }, [100]).ok).toBe(false);
  });
});
