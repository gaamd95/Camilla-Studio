import { describe, expect, it } from "vitest";
import {
  muteWhere,
  outputMixer,
  outputMute,
  ownGainOf,
  rowMuted,
  setOutputMute,
  setRowMute,
} from "../../src/channels/mute.ts";
import { isDestMuted, setMixerDestMute } from "../../src/pipeline/edit.ts";
import type { CamillaConfig, FilterStep, GainParameters } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const gainMute = (c: CamillaConfig, name: string) => (c.filters![name].parameters as GainParameters).mute;

function withGainMuted(c: CamillaConfig, name: string): CamillaConfig {
  const f = c.filters![name];
  return { ...c, filters: { ...c.filters, [name]: { ...f, parameters: { ...(f.parameters as GainParameters), mute: true } } as typeof f } };
}

/** Config senza il Gain proprio dell'uscita L. */
function withoutLeftGain(): CamillaConfig {
  const c = sampleConfig();
  const step = c.pipeline![1] as FilterStep;
  step.names = step.names.filter((n) => n !== "Left_gain");
  return c;
}

describe("outputMute", () => {
  it("nessun mute", () => {
    expect(outputMute(sampleConfig(), 0)).toEqual({ mixer: false, strip: false, muted: false });
  });

  it("muto solo nel mixer", () => {
    const c = setMixerDestMute(sampleConfig(), "Mixer", 0, true);
    const s = outputMute(c, 0);
    expect(s).toEqual({ mixer: true, strip: false, muted: true });
    expect(muteWhere(s)).toBe("mixer");
  });

  it("muto solo sul Gain del canale", () => {
    const s = outputMute(withGainMuted(sampleConfig(), "Left_gain"), 0);
    expect(s).toEqual({ mixer: false, strip: true, muted: true });
    expect(muteWhere(s)).toBe("strip");
  });

  it("muto in entrambi", () => {
    const c = setMixerDestMute(withGainMuted(sampleConfig(), "Left_gain"), "Mixer", 0, true);
    expect(muteWhere(outputMute(c, 0))).toBe("both");
  });

  it("un Gain condiviso tra più uscite non è il Gain del canale", () => {
    expect(ownGainOf(sampleConfig(), 2)).toBe("Sub_gain");
    const c = withGainMuted(sampleConfig(), "Sub_Tot_GAIN");
    expect(outputMute(c, 2).strip).toBe(false);
  });

  it("conta l'ultimo mixer attivo", () => {
    const c = sampleConfig();
    c.mixers!.Extra = { description: null, channels: { in: 4, out: 4 }, mapping: [0, 1, 2, 3].map((d) => ({ dest: d, sources: [{ channel: d, gain: 0, inverted: false, mute: false, scale: "dB" as const }], mute: true })), labels: null };
    c.pipeline!.push({ type: "Mixer", name: "Extra", description: null, bypassed: true });
    expect(outputMixer(c)).toBe("Mixer");
    expect(outputMute(c, 0).muted).toBe(false);
  });
});

describe("setOutputMute", () => {
  it("muta sul Gain del canale, il mixer non cambia", () => {
    const c = setOutputMute(sampleConfig(), 0, true);
    expect(gainMute(c, "Left_gain")).toBe(true);
    expect(c.mixers).toEqual(sampleConfig().mixers);
  });

  it("senza Gain lo crea muto, a 0 dB, solo per quel canale", () => {
    const c = setOutputMute(withoutLeftGain(), 0, true);
    const name = ownGainOf(c, 0);
    expect(name).toBe("gain_1");
    expect(c.filters![name!].parameters).toMatchObject({ gain: 0, mute: true });
    expect(outputMute(c, 0)).toEqual({ mixer: false, strip: true, muted: true });
  });

  it("riattiva toglie il mute da mixer e Gain insieme", () => {
    const muted = setMixerDestMute(withGainMuted(sampleConfig(), "Left_gain"), "Mixer", 0, true);
    const c = setOutputMute(muted, 0, false);
    expect(gainMute(c, "Left_gain")).toBe(false);
    expect(isDestMuted(c.mixers!.Mixer, 0)).toBe(false);
    expect(outputMute(c, 0).muted).toBe(false);
  });

  it("nessun cambiamento se lo stato è già quello", () => {
    const c = sampleConfig();
    expect(setOutputMute(c, 0, false)).toBe(c);
  });
});

describe("riga del mixer", () => {
  it("nel mixer d'uscita la riga segue il mute dell'uscita", () => {
    const c = withGainMuted(sampleConfig(), "Left_gain");
    expect(rowMuted(c, "Mixer", 0)).toBe(true);
    const back = setRowMute(c, "Mixer", 0, false);
    expect(gainMute(back, "Left_gain")).toBe(false);
  });

  it("un mixer intermedio usa il suo mute di riga", () => {
    const c = sampleConfig();
    c.mixers!.Pre = { description: null, channels: { in: 2, out: 2 }, mapping: [{ dest: 0, sources: [{ channel: 0, gain: 0, inverted: false, mute: false, scale: "dB" }], mute: false }], labels: null };
    c.pipeline!.unshift({ type: "Mixer", name: "Pre", description: null, bypassed: null });
    const next = setRowMute(c, "Pre", 0, true);
    expect(isDestMuted(next.mixers!.Pre, 0)).toBe(true);
    expect(rowMuted(next, "Pre", 0)).toBe(true);
    expect(next.filters).toEqual(c.filters);
  });
});
