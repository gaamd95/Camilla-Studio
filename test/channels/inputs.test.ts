import { describe, expect, it } from "vitest";
import {
  INPUT_STEP_DESCRIPTION,
  addInputGain,
  inputGainOf,
  inputMuted,
  setInputMute,
} from "../../src/channels/inputs.ts";
import { buildStrips } from "../../src/channels/model.ts";
import { ownGainOf } from "../../src/channels/mute.ts";
import { computeChannelChain } from "../../src/eq/chain.ts";
import { logFreqGrid } from "../../src/eq/freq.ts";
import { MAIN_CHANNEL, computeViewChain } from "../../src/eq/plot.ts";
import { createFirstMixer, fitPipelineToDevices } from "../../src/pipeline/edit.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const freqs = logFreqGrid(20, 20000, 24);
const labels = { capture: ["L", "R"], playback: ["L", "R", "Sub", "Aux"] };
const strips = (config: CamillaConfig) =>
  buildStrips(
    config,
    computeViewChain(config, MAIN_CHANNEL, freqs),
    [0, 1, 2, 3].map((c) => computeChannelChain(config, c, freqs)),
    labels,
  );

describe("mute degli ingressi", () => {
  it("di partenza nessun ingresso è muto e non c'è nessuno step d'ingresso", () => {
    const c = sampleConfig();
    expect(inputMuted(c, 0)).toBe(false);
    expect(inputGainOf(c, 0)).toBeNull();
  });

  it("mutare L crea il Gain d'ingresso muto in testa alla pipeline, prima del mixer", () => {
    const c = setInputMute(sampleConfig(), 0, true);
    const step = c.pipeline![0] as FilterStep;
    expect(step).toMatchObject({ type: "Filter", channels: [0], names: ["in_gain_1"], description: INPUT_STEP_DESCRIPTION });
    expect(c.pipeline![1]).toMatchObject({ type: "Mixer", name: "Mixer" });
    expect(c.filters!.in_gain_1.parameters).toMatchObject({ gain: 0, mute: true });
    expect(inputMuted(c, 0)).toBe(true);
    expect(inputMuted(c, 1)).toBe(false);
  });

  it("il mixer non viene toccato e riattivando torna tutto come prima (salvo il Gain a 0 dB)", () => {
    const start = sampleConfig();
    const muted = setInputMute(start, 0, true);
    expect(muted.mixers).toEqual(start.mixers);
    const back = setInputMute(muted, 0, false);
    expect(inputMuted(back, 0)).toBe(false);
    expect(back.mixers).toEqual(start.mixers);
    expect(back.filters!.in_gain_1.parameters).toMatchObject({ gain: 0, mute: false });
  });

  it("gli step d'ingresso stanno in ordine di canale", () => {
    let c = setInputMute(sampleConfig(), 1, true);
    c = setInputMute(c, 0, true);
    expect(c.pipeline!.slice(0, 3).map((s) => (s.type === "Filter" ? s.channels : s.type))).toEqual([[0], [1], "Mixer"]);
  });

  it("riattivare un ingresso mai mutato non cambia nulla", () => {
    const c = sampleConfig();
    expect(setInputMute(c, 0, false)).toBe(c);
  });

  it("addInputGain non duplica", () => {
    const first = addInputGain(sampleConfig(), 0);
    const again = addInputGain(first.config, 0);
    expect(again.config).toBe(first.config);
    expect(again.name).toBe("in_gain_1");
  });
});

describe("strisce d'ingresso e uscite", () => {
  it("il Gain d'ingresso non compare nelle uscite e non diventa il loro Gain", () => {
    const c = setInputMute(setInputMute(sampleConfig(), 0, true), 1, true);
    const s = strips(c);
    for (const strip of s) {
      for (const block of strip.blocks) expect(block.items.some((i) => i.name.startsWith("in_gain"))).toBe(false);
    }
    expect(ownGainOf(c, 0)).toBe("Left_gain");
    expect(s[1].ownGain).toBe("Left_gain");
    expect(s.map((x) => x.blocks.length)).toEqual(strips(sampleConfig()).map((x) => x.blocks.length));
  });

  it("riducendo i canali di cattura lo step dell'ingresso che non esiste più sparisce", () => {
    let c = setInputMute(setInputMute(sampleConfig(), 0, true), 1, true);
    c = { ...c, devices: { ...c.devices, capture: { ...c.devices.capture, channels: 1 } } };
    const fit = fitPipelineToDevices(c);
    expect(inputGainOf(fit, 0)).toBe("in_gain_1");
    expect(inputGainOf(fit, 1)).toBeNull();
  });
});

describe("mixer creato dopo il mute di un ingresso", () => {
  it("il mixer va dopo lo step d'ingresso e il mute resta visibile", () => {
    const c = sampleConfig();
    c.devices.capture.channels = 2;
    c.devices.playback.channels = 2;
    c.mixers = {};
    c.pipeline = [];
    const muted = setInputMute(c, 0, true);
    const withMixer = createFirstMixer(muted);
    expect(withMixer.pipeline![0].description).toBe(INPUT_STEP_DESCRIPTION);
    expect(withMixer.pipeline![1].type).toBe("Mixer");
    expect(inputMuted(withMixer, 0)).toBe(true);
    expect(inputMuted(setInputMute(withMixer, 0, false), 0)).toBe(false);
  });
});
