import { describe, expect, it } from "vitest";
import { addOwnGain } from "../../src/channels/edit.ts";
import { buildStrips } from "../../src/channels/model.ts";
import { computeChannelChain } from "../../src/eq/chain.ts";
import { logFreqGrid } from "../../src/eq/freq.ts";
import { MAIN_CHANNEL, computeViewChain } from "../../src/eq/plot.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const freqs = logFreqGrid(20, 20000, 24);
const labels = { capture: ["L", "R"], playback: ["L", "R", "Sub", "Aux"] };

function strips(config = sampleConfig()) {
  const main = computeViewChain(config, MAIN_CHANNEL, freqs);
  const chains = [0, 1, 2, 3].map((c) => computeChannelChain(config, c, freqs));
  return buildStrips(config, main, chains, labels);
}

describe("buildStrips", () => {
  const s = strips();

  it("Main più un strip per uscita, con le etichette", () => {
    expect(s.map((x) => x.title)).toEqual(["MAIN", "L", "R", "Sub", "Aux"]);
  });

  it("Main contiene solo low_Boost, con etichetta amichevole", () => {
    expect(s[0].blocks).toHaveLength(1);
    expect(s[0].blocks[0].label).toBe("Shelf basso 90 Hz +9 dB");
    expect(s[0].blocks[0].items.map((i) => i.name)).toEqual(["low_Boost"]);
    expect(s[1].hasMain).toBe(true);
  });

  it("testo della sorgente", () => {
    expect(s.slice(1).map((x) => x.source)).toEqual(["L", "R", "L+R −3 dB", "L+R −3 dB"]);
  });

  it("sorgente muta", () => {
    const config = sampleConfig();
    config.mixers!.Mixer.mapping[0].mute = true;
    expect(strips(config)[1].source).toBe("muto");
  });

  it("blocchi dell'uscita L in ordine, senza i filtri del Main", () => {
    expect(s[1].blocks.map((b) => b.label)).toEqual(["FIR", "0 dB", "10,11 ms"]);
    expect(s[1].blocks[2].shared).toBe(true);
    expect(s[1].blocks[2].sharedWith).toEqual([1]);
    expect(s[1].ownGain).toBe("Left_gain");
  });

  it("Sub_Tot_GAIN resta nei strip Sub e Aux come blocco condiviso", () => {
    for (const ch of [3, 4]) {
      const last = s[ch].blocks[s[ch].blocks.length - 1];
      expect(last.label).toBe("+3 dB");
      expect(last.shared).toBe(true);
    }
    expect(s[3].blocks.map((b) => b.label)).toEqual(["FIR", "0 dB", "+3 dB"]);
    expect(s[4].blocks.map((b) => b.label)).toEqual(["−25 dB", "FIR", "1 ms", "+3 dB"]);
    expect(s[3].blocks[2].sharedWith).toEqual([3]);
    expect(s[3].ownGain).toBe("Sub_gain");
    expect(s[4].ownGain).toBe("Aux_gain");
  });

  it("raggruppa i Biquad consecutivi in un blocco EQ con curva", () => {
    const config = sampleConfig();
    config.filters!.eq_1 = { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 1000, gain: 3, q: 1 } };
    config.filters!.eq_2 = { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 3000, gain: -2, q: 1 } };
    config.pipeline!.push({ type: "Filter", channels: [0], names: ["eq_1", "eq_2"], description: null, bypassed: null });
    const blocks = strips(config)[1].blocks;
    const eq = blocks[blocks.length - 1];
    expect(eq.kind).toBe("eq");
    expect(eq.label).toBe("EQ");
    expect(eq.detail).toBe("2 filtri");
    expect(eq.curveDb).toHaveLength(freqs.length);
    expect(Math.max(...eq.curveDb!)).toBeGreaterThan(1);
  });

  it("segna i blocchi in bypass", () => {
    const config = sampleConfig();
    (config.pipeline![1] as { bypassed: boolean }).bypassed = true;
    expect(strips(config)[1].blocks.every((b) => b.bypassed)).toBe(true);
  });
});

describe("addOwnGain", () => {
  it("aggiunge gain_<ch> in uno step di Studio per il canale", () => {
    const config = sampleConfig();
    const { config: next, name } = addOwnGain(config, 1);
    expect(name).toBe("gain_2");
    expect(next.filters![name].type).toBe("Gain");
    const last = next.pipeline![next.pipeline!.length - 1];
    expect(last).toMatchObject({ type: "Filter", channels: [1], names: [name] });
    expect(addOwnGain(next, 1).name).toBe("gain_2_2");
  });
});
