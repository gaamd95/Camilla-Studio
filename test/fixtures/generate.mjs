// Regenerates the reference fixtures in this folder from the official
// CamillaGUI backend (POST /api/evalfilter, computed by pycamilladsp-plot).
// The request is a pure computation: nothing is sent to CamillaDSP.
//
//   node test/fixtures/generate.mjs [http://localhost:5005]
//
// Every fixture keeps one point out of STEP from the 1000 the backend returns.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.argv[2] ?? 'http://localhost:5005';
const outDir = dirname(fileURLToPath(import.meta.url));
const STEP = 8;

// `backendParameters` is what gets posted when the backend does not accept
// the CamillaDSP 4.1.3 parameters as they are; the fixture always stores the
// CamillaDSP form.
const biquad = (name, samplerate, parameters, backendParameters) => ({
  name,
  samplerate,
  config: { type: 'Biquad', parameters },
  backendParameters,
});
const combo = (name, samplerate, parameters) => ({
  name,
  samplerate,
  config: { type: 'BiquadCombo', parameters },
});

const cases = [
  // The user's real low_Boost filter.
  biquad('low_boost', 192000, { type: 'Lowshelf', freq: 90, gain: 9, slope: 8 }),
  biquad('peaking_q', 192000, { type: 'Peaking', freq: 1000, gain: -6.5, q: 2.3 }),
  biquad('peaking_bandwidth', 48000, { type: 'Peaking', freq: 250, gain: 4, bandwidth: 1.5 }),
  biquad('lowshelf_q', 96000, { type: 'Lowshelf', freq: 120, gain: 5, q: 0.7 }),
  biquad('highshelf_q', 44100, { type: 'Highshelf', freq: 8000, gain: -4, q: 0.9 }),
  biquad('highshelf_slope', 192000, { type: 'Highshelf', freq: 5000, gain: 6, slope: 12 }),
  biquad('lowshelf_slope_cut', 48000, { type: 'Lowshelf', freq: 200, gain: -7.5, slope: 6 }),
  biquad('lowshelf_fo', 48000, { type: 'LowshelfFO', freq: 300, gain: 6 }),
  biquad('highshelf_fo', 96000, { type: 'HighshelfFO', freq: 4000, gain: -5 }),
  biquad('lowpass_q', 48000, { type: 'Lowpass', freq: 2000, q: 0.7071 }),
  biquad('highpass_q', 192000, { type: 'Highpass', freq: 35, q: 1.2 }),
  biquad('lowpass_fo', 44100, { type: 'LowpassFO', freq: 800 }),
  biquad('highpass_fo', 192000, { type: 'HighpassFO', freq: 150 }),
  biquad('notch_q', 48000, { type: 'Notch', freq: 50, q: 8 }),
  biquad('notch_bandwidth', 96000, { type: 'Notch', freq: 1200, bandwidth: 0.5 }),
  biquad('bandpass_q', 48000, { type: 'Bandpass', freq: 1000, q: 1.5 }),
  biquad('bandpass_bandwidth', 192000, { type: 'Bandpass', freq: 400, bandwidth: 2 }),
  biquad('allpass_q', 48000, { type: 'Allpass', freq: 500, q: 0.8 }),
  biquad('allpass_bandwidth', 96000, { type: 'Allpass', freq: 2500, bandwidth: 1 }),
  biquad('allpass_fo', 48000, { type: 'AllpassFO', freq: 700 }),
  // pycamilladsp-plot still reads the old names freq_pole / freq_zero / q_pole.
  biquad(
    'generalnotch',
    48000,
    { type: 'GeneralNotch', freq_p: 2000, freq_z: 1000, q_p: 1, normalize_at_dc: false },
    { type: 'GeneralNotch', freq_pole: 2000, freq_zero: 1000, q_pole: 1, normalize_at_dc: false },
  ),
  biquad(
    'generalnotch_dc',
    48000,
    { type: 'GeneralNotch', freq_p: 500, freq_z: 1000, q_p: 1, normalize_at_dc: true },
    { type: 'GeneralNotch', freq_pole: 500, freq_zero: 1000, q_pole: 1, normalize_at_dc: true },
  ),
  biquad('linkwitztransform', 96000, {
    type: 'LinkwitzTransform',
    freq_act: 50,
    q_act: 0.9,
    freq_target: 25,
    q_target: 0.6,
  }),
  biquad('free', 48000, { type: 'Free', a1: -1.7, a2: 0.75, b0: 0.6, b1: -0.9, b2: 0.4 }),
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((order) => [
    combo(`butterworth_lowpass_${order}`, 192000, {
      type: 'ButterworthLowpass',
      freq: 2000,
      order,
    }),
    combo(`butterworth_highpass_${order}`, 48000, {
      type: 'ButterworthHighpass',
      freq: 80,
      order,
    }),
  ]),
  ...[2, 4, 6, 8].flatMap((order) => [
    combo(`linkwitzriley_lowpass_${order}`, 192000, {
      type: 'LinkwitzRileyLowpass',
      freq: 2000,
      order,
    }),
    combo(`linkwitzriley_highpass_${order}`, 48000, {
      type: 'LinkwitzRileyHighpass',
      freq: 80,
      order,
    }),
  ]),
  combo('tilt_up', 192000, { type: 'Tilt', gain: 6 }),
  combo('tilt_down', 44100, { type: 'Tilt', gain: -3.5 }),
  combo('fivepointpeq', 48000, {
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
  }),
  combo('graphicequalizer', 48000, {
    type: 'GraphicEqualizer',
    freq_min: 20,
    freq_max: 20000,
    gains: [3, 0, -2, 1.5, 0, -4, 2, 0.5, -1, 5],
  }),
  // The backend needs the keys to be present; null selects the 20 Hz - 20 kHz defaults.
  combo('graphicequalizer_defaults', 96000, {
    type: 'GraphicEqualizer',
    freq_min: null,
    freq_max: null,
    gains: [-3, 2, 0, 4.5, -1],
  }),
];

function thin(values) {
  const out = [];
  for (let i = 0; i < values.length; i += STEP) out.push(values[i]);
  if ((values.length - 1) % STEP !== 0) out.push(values[values.length - 1]);
  return out;
}

let failed = 0;
for (const c of cases) {
  const res = await fetch(`${base}/api/evalfilter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // The config is cloned: the backend may rewrite it.
    body: JSON.stringify({
      name: c.name,
      config: structuredClone(
        c.backendParameters ? { ...c.config, parameters: c.backendParameters } : c.config,
      ),
      samplerate: c.samplerate,
      channels: 2,
    }),
  });
  if (!res.ok) {
    failed++;
    console.error(`${c.name}: HTTP ${res.status} ${await res.text()}`);
    continue;
  }
  const data = await res.json();
  const fixture = {
    name: c.name,
    source: 'CamillaGUI backend POST /api/evalfilter (pycamilladsp-plot)',
    samplerate: c.samplerate,
    config: c.config,
    f: thin(data.f),
    magnitude: thin(data.magnitude),
    phase: thin(data.phase),
  };
  writeFileSync(join(outDir, `${c.name}.json`), JSON.stringify(fixture) + '\n');
  console.log(`${c.name}: ${fixture.f.length} points`);
}
if (failed > 0) process.exitCode = 1;
