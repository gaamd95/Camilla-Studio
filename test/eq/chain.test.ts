import { describe, expect, it } from "vitest";
import { evalBiquad } from "../../src/eq/biquad.ts";
import {
  chainHasFir,
  channelCounts,
  combineChain,
  computeChannelChain,
  delaySamples,
  firKey,
  firOntoGrid,
  gainFactor,
  tapsResponse,
} from "../../src/eq/chain.ts";
import type { FirCurve, FirState } from "../../src/eq/chain.ts";
import { logFreqGrid, toMagnitudePhase } from "../../src/eq/freq.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";
import { sampleConfig } from "./sampleConfig.ts";

const freqs = logFreqGrid(10, 40000, 200);
const n = freqs.length;

function magnitude(config: CamillaConfig, channel: number, options = {}, combine = {}) {
  const chain = computeChannelChain(config, channel, freqs, options);
  return toMagnitudePhase(freqs, combineChain(chain, n, combine));
}

const lowBoost = () => {
  const r = evalBiquad(192000, { type: "Lowshelf", freq: 90, slope: 8, gain: 9 }, freqs);
  if (!r.ok) throw new Error(r.error);
  return r.value.magnitude;
};

describe("computeChannelChain sulla config di esempio", () => {
  const config = sampleConfig();

  it("elenca i contributi in ordine di elaborazione", () => {
    const chain = computeChannelChain(config, 0, freqs);
    expect(chain.items.map((i) => i.name)).toEqual(["Mixer", "Left_fir", "Left_gain", "Top_Delay", "low_Boost"]);
    expect(chain.items.map((i) => i.kind)).toEqual(["mixer", "fir", "gain", "delay", "eq"]);
    expect(chain.sourceChannel).toBe(0);

    const sub = computeChannelChain(config, 3, freqs);
    expect(sub.items.map((i) => i.name)).toEqual([
      "Mixer",
      "Aux_gain",
      "Aux_Fir",
      "Aux_delay",
      "low_Boost",
      "Sub_Tot_GAIN",
    ]);
  });

  it("channels: null vale per tutti i canali, e il filtro risulta condiviso", () => {
    for (let ch = 0; ch < 4; ch++) {
      const item = computeChannelChain(config, ch, freqs).items.find((i) => i.name === "low_Boost");
      expect(item?.shared).toBe(true);
      expect(item?.usedByOutputs).toEqual([0, 1, 2, 3]);
    }
  });

  it("segnala i filtri usati in più step o su più canali", () => {
    const left = computeChannelChain(config, 0, freqs);
    const byName = Object.fromEntries(left.items.map((i) => [i.name, i]));
    expect(byName.Top_Delay.shared).toBe(true);
    expect(byName.Top_Delay.usedByOutputs).toEqual([0, 1]);
    expect(byName.Left_gain.shared).toBe(false);
    const sub = computeChannelChain(config, 2, freqs);
    expect(sub.items.find((i) => i.name === "Sub_Tot_GAIN")?.usedByOutputs).toEqual([2, 3]);
  });

  it("canale con una sola sorgente: totale = filtro + guadagni", () => {
    const total = magnitude(config, 0, {}, { fir: false });
    const shelf = lowBoost();
    for (let i = 0; i < n; i++) expect(total.magnitude[i]).toBeCloseTo(shelf[i], 9);
  });

  it("somma di più sorgenti: guadagno della prima sorgente e avviso", () => {
    const chain = computeChannelChain(config, 3, freqs);
    expect(chain.sourceChannel).toBe(0);
    expect(chain.warnings.some((w) => w.includes("somma 2 ingressi"))).toBe(true);
    const total = toMagnitudePhase(freqs, combineChain(chain, n, { fir: false }));
    const shelf = lowBoost();
    // mixer -3, Aux_gain -25, Sub_Tot_GAIN +3
    for (let i = 0; i < n; i++) expect(total.magnitude[i]).toBeCloseTo(shelf[i] - 25, 9);

    // dest 2 elenca prima il canale 1
    expect(computeChannelChain(config, 2, freqs).sourceChannel).toBe(1);
  });

  it("i Delay entrano solo nella fase, e solo se richiesto", () => {
    const chain = computeChannelChain(config, 0, freqs);
    const without = toMagnitudePhase(freqs, combineChain(chain, n, { fir: false }));
    const withDelay = toMagnitudePhase(freqs, combineChain(chain, n, { fir: false, delay: true }));
    for (let i = 0; i < n; i++) expect(withDelay.magnitude[i]).toBeCloseTo(without.magnitude[i], 9);
    // 10,11 ms a 10 Hz = 36,4° di ritardo in più
    expect(withDelay.phase[0] - without.phase[0]).toBeCloseTo(-360 * 10 * 0.01011, 6);
  });

  it("i FIR non ancora caricati non bloccano il resto", () => {
    const chain = computeChannelChain(config, 0, freqs);
    expect(chain.items.find((i) => i.kind === "fir")?.response).toBeNull();
    expect(chainHasFir(chain)).toBe(false);
    expect(chain.warnings).toEqual([]);
  });

  it("FIR mancante: avviso, non errore", () => {
    const fir: Record<string, FirState> = {
      [firKey({ filename: "C:\\dsp\\coeffs\\L.wav", channel: 0 })]: { status: "missing", message: "file non trovato" },
    };
    const chain = computeChannelChain(config, 0, freqs, { fir });
    expect(chain.warnings).toEqual(["Left_fir: file non trovato"]);
    expect(chainHasFir(chain)).toBe(false);
  });

  it("FIR caricato: entra nel totale con i FIR, non in quello senza", () => {
    const curve: FirCurve = {
      samplerate: 192000,
      f: [5, 96000],
      magnitude: [-6, -6],
      phase: [0, 0],
    };
    const fir = { [firKey({ filename: "C:\\dsp\\coeffs\\L.wav", channel: 0 })]: { status: "ok", curve } as FirState };
    const withFir = magnitude(config, 0, { fir });
    const withoutFir = magnitude(config, 0, { fir }, { fir: false });
    for (let i = 0; i < n; i++) expect(withFir.magnitude[i]).toBeCloseTo(withoutFir.magnitude[i] - 6, 9);
    expect(chainHasFir(computeChannelChain(config, 0, freqs, { fir }))).toBe(true);
  });

  it("wav con frequenza di campionamento diversa: avviso e curva scalata", () => {
    const curve: FirCurve = { samplerate: 96000, f: [5, 1000, 48000], magnitude: [0, -10, -20], phase: [0, 0, 0] };
    const fir = { [firKey({ filename: "C:\\dsp\\coeffs\\L.wav", channel: 0 })]: { status: "ok", curve } as FirState };
    const chain = computeChannelChain(config, 0, freqs, { fir });
    expect(chain.warnings.some((w) => w.includes("96000 Hz"))).toBe(true);
    // il punto a 1 kHz del wav finisce a 2 kHz
    const scaled = toMagnitudePhase([2000], firOntoGrid(curve, [2000], 192000));
    expect(scaled.magnitude[0]).toBeCloseTo(-10, 9);
  });
});

describe("step e mixer particolari", () => {
  it("step in bypass: presente nell'elenco ma fuori dal totale", () => {
    const config = sampleConfig();
    config.pipeline![5].bypassed = true;
    const chain = computeChannelChain(config, 0, freqs);
    expect(chain.items.find((i) => i.name === "low_Boost")?.bypassed).toBe(true);
    const total = toMagnitudePhase(freqs, combineChain(chain, n, { fir: false }));
    for (let i = 0; i < n; i++) expect(total.magnitude[i]).toBeCloseTo(0, 9);
  });

  it("step su più canali e filtri prima del mixer", () => {
    const config = sampleConfig();
    config.filters!.pre = { type: "Gain", parameters: { gain: -2 } };
    config.pipeline!.unshift({ type: "Filter", channels: [1], names: ["pre"] });
    // uscita 1 arriva dall'ingresso 1: il filtro conta
    expect(computeChannelChain(config, 1, freqs).items[0].name).toBe("pre");
    // uscita 0 arriva dall'ingresso 0: no
    expect(computeChannelChain(config, 0, freqs).items.some((i) => i.name === "pre")).toBe(false);
    // uscita 2 segue l'ingresso 1 (prima sorgente elencata)
    expect(computeChannelChain(config, 2, freqs).items[0].name).toBe("pre");
    expect(channelCounts(config)).toEqual([2, 2, 4, 4, 4, 4, 4, 4, 4]);
  });

  it("sorgente invertita o in mute, destinazione senza sorgenti", () => {
    const config = sampleConfig();
    const mapping = config.mixers!.Mixer.mapping;
    mapping[0].sources[0].inverted = true;
    const inverted = toMagnitudePhase(freqs, combineChain(computeChannelChain(config, 0, freqs), n, { fir: false, exclude: new Set(["5:low_Boost"]) }));
    expect(inverted.magnitude[0]).toBeCloseTo(0, 9);
    expect(Math.abs(inverted.phase[0])).toBeCloseTo(180, 6);

    mapping[2].sources[0].mute = true; // dest 3: resta solo l'ingresso 1
    const sub = computeChannelChain(config, 3, freqs);
    expect(sub.sourceChannel).toBe(1);
    expect(sub.warnings.some((w) => w.includes("somma"))).toBe(false);

    mapping[1].mute = true;
    const muted = computeChannelChain(config, 1, freqs);
    expect(muted.sourceChannel).toBeNull();
    expect(muted.warnings.some((w) => w.includes("non manda alcun segnale"))).toBe(true);
    expect(toMagnitudePhase(freqs, combineChain(muted, n)).magnitude[0]).toBeLessThan(-300);
  });

  it("filtro non valido o non definito: avviso", () => {
    const config = sampleConfig();
    config.filters!.low_Boost.parameters = { type: "Lowshelf", freq: 200000, slope: 8, gain: 9 };
    config.pipeline!.push({ type: "Filter", channels: [0], names: ["fantasma"] });
    const chain = computeChannelChain(config, 0, freqs);
    expect(chain.warnings.some((w) => w.startsWith("low_Boost:"))).toBe(true);
    expect(chain.warnings.some((w) => w.includes("fantasma"))).toBe(true);
  });

  it("BiquadCombo e Conv Values", () => {
    const config = sampleConfig();
    config.filters!.hp = { type: "BiquadCombo", parameters: { type: "LinkwitzRileyHighpass", freq: 1000, order: 4 } };
    config.filters!.half = { type: "Conv", parameters: { type: "Values", values: [0.5] } };
    config.pipeline!.push({ type: "Filter", channels: [0], names: ["hp", "half"] });
    const chain = computeChannelChain(config, 0, freqs);
    const hp = chain.items.find((i) => i.name === "hp")!;
    const at1k = toMagnitudePhase([1000], {
      re: Float64Array.of(0),
      im: Float64Array.of(0),
    });
    expect(at1k.magnitude[0]).toBeLessThan(-300);
    const single = computeChannelChain(config, 0, [1000]).items.find((i) => i.name === "hp")!;
    expect(toMagnitudePhase([1000], single.response!).magnitude[0]).toBeCloseTo(-6.02, 1);
    expect(hp.kind).toBe("eq");
    const half = chain.items.find((i) => i.name === "half")!;
    expect(toMagnitudePhase(freqs, half.response!).magnitude[10]).toBeCloseTo(-6.02, 2);
  });
});

describe("funzioni di supporto", () => {
  it("gainFactor", () => {
    expect(gainFactor({ gain: 6.0206 })).toBeCloseTo(2, 4);
    expect(gainFactor({ gain: 0.5, scale: "linear" })).toBe(0.5);
    expect(gainFactor({ gain: 0, inverted: true })).toBe(-1);
    expect(gainFactor({ gain: 0, mute: true })).toBe(0);
  });

  it("delaySamples", () => {
    expect(delaySamples({ delay: 1, unit: "ms", subsample: true }, 48000)).toBeCloseTo(48, 9);
    expect(delaySamples({ delay: 1000, unit: "us", subsample: true }, 48000)).toBeCloseTo(48, 9);
    expect(delaySamples({ delay: 343, unit: "mm", subsample: true }, 48000)).toBeCloseTo(48, 9);
    expect(delaySamples({ delay: 12.4, unit: "samples" }, 48000)).toBe(12);
    expect(delaySamples({ delay: 1 }, 44100)).toBe(44);
  });

  it("tapsResponse di un ritardo di un campione", () => {
    const r = tapsResponse([0, 1], [12000], 48000);
    expect(r.re[0]).toBeCloseTo(0, 12);
    expect(r.im[0]).toBeCloseTo(-1, 12);
  });

  it("firOntoGrid interpola in log-frequenza e srotola la fase", () => {
    const curve: FirCurve = { samplerate: 48000, f: [100, 1000, 10000], magnitude: [0, -20, -40], phase: [170, -170, -150] };
    const r = toMagnitudePhase([316.2278], firOntoGrid(curve, [316.2278], 48000));
    expect(r.magnitude[0]).toBeCloseTo(-10, 3);
    expect(Math.abs(r.phase[0])).toBeCloseTo(180, 3);
    // sotto il primo punto: si tiene il primo valore
    expect(toMagnitudePhase([10], firOntoGrid(curve, [10], 48000)).magnitude[0]).toBeCloseTo(0, 9);
  });
});
