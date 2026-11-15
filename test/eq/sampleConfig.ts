import type { CamillaConfig } from "../../src/types/camilla.ts";

/**
 * Config di esempio con la stessa struttura di quella reale: 2 ingressi,
 * mixer 2→4, FIR + Gain + Delay per canale, un Lowshelf su tutti i canali e
 * un Gain sui due sub. Ogni chiamata restituisce una copia nuova.
 */
export function sampleConfig(): CamillaConfig {
  const fir = (file: string) => ({
    type: "Conv" as const,
    description: null,
    parameters: { type: "Wav" as const, filename: `C:\\dsp\\coeffs\\${file}`, channel: 0 },
  });
  const gain = (db: number) => ({
    type: "Gain" as const,
    description: null,
    parameters: { gain: db, inverted: false, mute: false, scale: "dB" as const },
  });
  const delay = (ms: number) => ({
    type: "Delay" as const,
    description: null,
    parameters: { delay: ms, unit: "ms" as const, subsample: true },
  });
  const src = (channel: number, db: number) => ({
    channel,
    gain: db,
    inverted: false,
    mute: false,
    scale: "dB" as const,
  });
  return {
    title: null,
    description: null,
    devices: {
      samplerate: 192000,
      chunksize: 2048,
      capture: { type: "Wasapi", channels: 2, device: "in", labels: null },
      playback: { type: "Asio", channels: 4, device: "out", format: "S32_LE" },
    },
    mixers: {
      Mixer: {
        description: null,
        channels: { in: 2, out: 4 },
        mapping: [
          { dest: 0, sources: [src(0, 0)], mute: false },
          { dest: 1, sources: [src(1, 0)], mute: false },
          { dest: 3, sources: [src(0, -3), src(1, -3)], mute: false },
          { dest: 2, sources: [src(1, -3), src(0, -3)], mute: false },
        ],
        labels: null,
      },
    },
    filters: {
      Aux_delay: delay(1),
      Aux_Fir: fir("Aux.wav"),
      Sub_Fir: fir("Sub.wav"),
      Sub_Tot_GAIN: gain(3),
      Top_Delay: delay(10.11),
      Aux_gain: gain(-25),
      low_Boost: {
        type: "Biquad",
        description: null,
        parameters: { type: "Lowshelf", freq: 90, slope: 8, gain: 9 },
      },
      Right_Fir: fir("R.wav"),
      Sub_gain: gain(0),
      Left_fir: fir("L.wav"),
      Right_Gain: gain(0),
      Left_gain: gain(0),
    },
    processors: {},
    pipeline: [
      { type: "Mixer", name: "Mixer", description: null, bypassed: null },
      { type: "Filter", channels: [0], names: ["Left_fir", "Left_gain", "Top_Delay"], description: null, bypassed: null },
      { type: "Filter", channels: [1], names: ["Right_Fir", "Right_Gain", "Top_Delay"], description: null, bypassed: null },
      { type: "Filter", channels: [2], names: ["Sub_Fir", "Sub_gain"], description: null, bypassed: null },
      { type: "Filter", channels: [3], names: ["Aux_gain", "Aux_Fir", "Aux_delay"], description: null, bypassed: false },
      { type: "Filter", channels: null, names: ["low_Boost"], description: "Low_Boost", bypassed: false },
      { type: "Filter", channels: [2, 3], names: ["Sub_Tot_GAIN"], description: null, bypassed: false },
    ],
  };
}
