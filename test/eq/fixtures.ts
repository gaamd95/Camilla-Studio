// Helpers shared by the EQ tests: loading and comparing the reference
// fixtures generated from the CamillaGUI backend (see test/fixtures/generate.mjs).

import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Fixture {
  name: string;
  source: string;
  samplerate: number;
  config: { type: 'Biquad' | 'BiquadCombo'; parameters: any };
  f: number[];
  magnitude: number[];
  phase: number[];
}

const fixtureDir = fileURLToPath(new URL('../fixtures/', import.meta.url));

export function loadFixtures(type: 'Biquad' | 'BiquadCombo'): Fixture[] {
  return readdirSync(fixtureDir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(fixtureDir + file, 'utf8')) as Fixture)
    .filter((fixture) => fixture.config.type === type);
}

export function loadFixture(name: string): Fixture {
  return JSON.parse(readFileSync(`${fixtureDir}${name}.json`, 'utf8')) as Fixture;
}

/** Magnitude tolerance in dB and phase tolerance in degrees. */
export const MAG_TOLERANCE_DB = 0.01;
export const PHASE_TOLERANCE_DEG = 0.01;

/**
 * Below this level the reference itself is no longer trustworthy: it is
 * computed in double precision and clamped at -300 dB, and the deep stop band
 * of the high order filters is checked against the analytic formula instead.
 */
export const COMPARE_FLOOR_DB = -200;

export interface Deviation {
  maxMagnitude: number;
  maxPhase: number;
  compared: number;
}

export function deviation(
  fixture: Fixture,
  response: { magnitude: ArrayLike<number>; phase: ArrayLike<number> },
): Deviation {
  let maxMagnitude = 0;
  let maxPhase = 0;
  let compared = 0;
  for (let i = 0; i < fixture.f.length; i++) {
    if (fixture.magnitude[i] < COMPARE_FLOOR_DB) continue;
    compared++;
    maxMagnitude = Math.max(maxMagnitude, Math.abs(response.magnitude[i] - fixture.magnitude[i]));
    let dp = Math.abs(response.phase[i] - fixture.phase[i]) % 360;
    if (dp > 180) dp = 360 - dp;
    maxPhase = Math.max(maxPhase, dp);
  }
  return { maxMagnitude, maxPhase, compared };
}
