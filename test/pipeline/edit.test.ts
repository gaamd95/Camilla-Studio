import { describe, expect, it } from "vitest";
import {
  addFilterStep,
  addFilterToStep,
  availableFilters,
  clampMixerDb,
  deleteStep,
  findSource,
  gainFromDb,
  moveFilterInStep,
  moveStep,
  removeFilterFromStep,
  setMixerDestMute,
  setMixerSourceGain,
  setMixerSourceInverted,
  setMixerSourceMute,
  setStepBypass,
  setStepChannels,
  sourceDb,
  toggleMixerSource,
} from "../../src/pipeline/edit.ts";
import { planUpdate } from "../../src/eq/edit.ts";
import type { FilterStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const step = (c: ReturnType<typeof sampleConfig>, i: number) => c.pipeline![i] as FilterStep;

describe("mixer", () => {
  it("collega e scollega una sorgente senza toccare l'originale", () => {
    const c = sampleConfig();
    const before = structuredClone(c);
    const on = toggleMixerSource(c, "Mixer", 0, 1);
    expect(c).toEqual(before);
    expect(on.mixers!.Mixer.mapping.find((m) => m.dest === 0)!.sources.map((s) => s.channel)).toEqual([0, 1]);
    expect(findSource(on.mixers!.Mixer, 0, 1)).toMatchObject({ gain: 0, scale: "dB", inverted: false, mute: false });
    const off = toggleMixerSource(on, "Mixer", 0, 1);
    expect(off.mixers!.Mixer).toEqual(c.mixers!.Mixer);
  });

  it("una sorgente compare una volta sola per uscita", () => {
    const c = toggleMixerSource(sampleConfig(), "Mixer", 3, 0);
    expect(c.mixers!.Mixer.mapping.find((m) => m.dest === 3)!.sources.map((s) => s.channel)).toEqual([1]);
  });

  it("crea il mapping mancante e lo toglie quando resta vuoto", () => {
    const c = sampleConfig();
    c.mixers!.Mixer.mapping = c.mixers!.Mixer.mapping.filter((m) => m.dest !== 1);
    const on = toggleMixerSource(c, "Mixer", 1, 0);
    expect(on.mixers!.Mixer.mapping.map((m) => m.dest)).toEqual([0, 1, 2, 3]);
    expect(toggleMixerSource(on, "Mixer", 1, 0).mixers!.Mixer.mapping.map((m) => m.dest)).toEqual([0, 2, 3]);
  });

  it("ignora indici fuori dal mixer", () => {
    const c = sampleConfig();
    expect(toggleMixerSource(c, "Mixer", 4, 0)).toBe(c);
    expect(toggleMixerSource(c, "Mixer", 0, 2)).toBe(c);
    expect(toggleMixerSource(c, "Nope", 0, 0)).toBe(c);
  });

  it("guadagno: limiti e passo", () => {
    expect(clampMixerDb(-100)).toBe(-60);
    expect(clampMixerDb(30)).toBe(20);
    expect(clampMixerDb(-3.14159)).toBe(-3.1);
    const c = setMixerSourceGain(sampleConfig(), "Mixer", 3, 0, -6.04);
    expect(findSource(c.mixers!.Mixer, 3, 0)!.gain).toBe(-6);
    expect(findSource(c.mixers!.Mixer, 3, 1)!.gain).toBe(-3);
  });

  it("guadagno con scala lineare", () => {
    const c = sampleConfig();
    c.mixers!.Mixer.mapping[0].sources[0] = { channel: 0, gain: 0.5, scale: "linear" };
    expect(sourceDb(c.mixers!.Mixer.mapping[0].sources[0])).toBeCloseTo(-6.02, 2);
    const next = setMixerSourceGain(c, "Mixer", 0, 0, -6);
    const s = findSource(next.mixers!.Mixer, 0, 0)!;
    expect(s.scale).toBe("linear");
    expect(s.gain).toBeCloseTo(0.501187, 5);
    expect(gainFromDb(-6, "dB")).toBe(-6);
    expect(sourceDb({ channel: 0, gain: 0, scale: "linear" })).toBe(-Infinity);
  });

  it("inversione e mute della sorgente e dell'uscita", () => {
    let c = setMixerSourceInverted(sampleConfig(), "Mixer", 0, 0, true);
    c = setMixerSourceMute(c, "Mixer", 0, 0, true);
    expect(findSource(c.mixers!.Mixer, 0, 0)).toMatchObject({ inverted: true, mute: true });
    c = setMixerDestMute(c, "Mixer", 2, true);
    expect(c.mixers!.Mixer.mapping.find((m) => m.dest === 2)!.mute).toBe(true);
    expect(setMixerSourceMute(c, "Mixer", 0, 1, true)).toBe(c);
  });

  it("una modifica al mixer richiede l'invio della config intera", () => {
    const c = sampleConfig();
    expect(planUpdate(c, setMixerSourceGain(c, "Mixer", 0, 0, -3)).kind).toBe("full");
  });
});

describe("pipeline", () => {
  it("moveStep sposta uno step", () => {
    const c = sampleConfig();
    const m = moveStep(c, 0, 2);
    expect(m.pipeline!.map((s) => s.type)).toEqual(["Filter", "Filter", "Mixer", "Filter", "Filter", "Filter", "Filter"]);
    expect(c.pipeline![0].type).toBe("Mixer");
    expect(moveStep(c, 3, 3)).toBe(c);
    expect(moveStep(c, 0, 99)).toBe(c);
    expect(moveStep(moveStep(c, 5, 1), 1, 5).pipeline).toEqual(c.pipeline);
  });

  it("bypass", () => {
    const c = setStepBypass(sampleConfig(), 1, true);
    expect(c.pipeline![1].bypassed).toBe(true);
    expect(setStepBypass(c, 1, true)).toBe(c);
    expect(setStepBypass(sampleConfig(), 9, true).pipeline).toHaveLength(7);
  });

  it("canali: ordine, doppioni, tutti, vuoto non ammesso", () => {
    const c = sampleConfig();
    expect(step(setStepChannels(c, 1, [3, 1, 3]), 1).channels).toEqual([1, 3]);
    expect(step(setStepChannels(c, 1, null), 1).channels).toBeNull();
    expect(setStepChannels(c, 1, [])).toBe(c);
    expect(setStepChannels(c, 0, [1])).toBe(c); // step Mixer
  });

  it("riordina, aggiunge e toglie filtri in uno step", () => {
    const c = sampleConfig();
    expect(step(moveFilterInStep(c, 1, 0, 2), 1).names).toEqual(["Left_gain", "Top_Delay", "Left_fir"]);
    expect(moveFilterInStep(c, 1, 0, 3)).toBe(c);
    const added = addFilterToStep(c, 3, "Top_Delay");
    expect(step(added, 3).names).toEqual(["Sub_Fir", "Sub_gain", "Top_Delay"]);
    expect(addFilterToStep(added, 3, "Top_Delay")).toBe(added);
    expect(addFilterToStep(c, 3, "inesistente")).toBe(c);
    expect(step(addFilterToStep(c, 3, "Top_Delay", 0), 3).names[0]).toBe("Top_Delay");
    const removed = removeFilterFromStep(c, 1, "Top_Delay");
    expect(step(removed, 1).names).toEqual(["Left_fir", "Left_gain"]);
    expect(removed.filters).toBe(c.filters);
    expect(step(c, 2).names).toContain("Top_Delay");
  });

  it("filtri disponibili", () => {
    const c = sampleConfig();
    const avail = availableFilters(c, 3);
    expect(avail).not.toContain("Sub_Fir");
    expect(avail).toContain("Top_Delay");
  });

  it("aggiunge ed elimina step", () => {
    const c = sampleConfig();
    const a = addFilterStep(c, [1, 0], ["Top_Delay", "zzz"]);
    expect(a.pipeline).toHaveLength(8);
    expect(step(a, 7)).toMatchObject({ channels: [0, 1], names: ["Top_Delay"] });
    expect(addFilterStep(c, null, [], 1).pipeline![1]).toMatchObject({ type: "Filter", channels: null, names: [] });
    expect(addFilterStep(c, [], ["Top_Delay"])).toBe(c);
    const d = deleteStep(a, 7);
    expect(d.pipeline).toEqual(c.pipeline);
    expect(deleteStep(c, 20)).toBe(c);
  });

  it("riordino di step: pipeline ricostruita", () => {
    const c = sampleConfig();
    expect(planUpdate(c, moveStep(c, 1, 2)).kind).toBe("full");
  });
});
