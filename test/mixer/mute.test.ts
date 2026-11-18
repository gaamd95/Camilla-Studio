import { describe, expect, it } from "vitest";
import { cableList } from "../../src/mixer/cables.ts";
import { mutedOutputs, patchCells } from "../../src/mixer/patch.ts";
import {
  findSource,
  isDestMuted,
  mixerMuteState,
  setMixerDestMute,
  setMixerSourceGain,
  setMixerSourceMute,
  toggleMixerSource,
} from "../../src/pipeline/edit.ts";
import type { CamillaConfig, Mixer } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const src = (channel: number, mute = false) => ({ channel, gain: 0, inverted: false, mute, scale: "dB" as const });

/** Mixer 2→3 in cui l'uscita 1 compare in due voci di `mapping` (CamillaDSP somma le loro sorgenti). */
function splitConfig(): CamillaConfig {
  const c = sampleConfig();
  c.mixers = {
    Split: {
      description: null,
      channels: { in: 2, out: 3 },
      mapping: [
        { dest: 0, sources: [src(0)], mute: false },
        { dest: 1, sources: [src(0)], mute: false },
        { dest: 1, sources: [src(1)], mute: true },
        { dest: 2, sources: [src(0, true), src(1)], mute: false },
      ],
      labels: null,
    },
  };
  return c;
}

const mixerOf = (c: CamillaConfig, name = "Split"): Mixer => c.mixers![name];

describe("mixerMuteState", () => {
  it("distingue mute della sorgente e dell'uscita", () => {
    const m = mixerOf(splitConfig());
    expect(mixerMuteState(m, 0, 0)).toEqual({ source: false, dest: false, muted: false });
    expect(mixerMuteState(m, 2, 0)).toEqual({ source: true, dest: false, muted: true });
    expect(mixerMuteState(m, 2, 1)).toEqual({ source: false, dest: false, muted: false });
  });

  it("legge il mute della voce che contiene davvero la sorgente", () => {
    const m = mixerOf(splitConfig());
    // In 1 è nella seconda voce (muta) dell'uscita 1, In 0 nella prima (non muta)
    expect(mixerMuteState(m, 1, 0)).toEqual({ source: false, dest: false, muted: false });
    expect(mixerMuteState(m, 1, 1)).toEqual({ source: false, dest: true, muted: true });
    expect(findSource(m, 1, 1)).toBeDefined();
  });

  it("un'uscita è muta solo se tutte le sue voci lo sono", () => {
    const m = mixerOf(splitConfig());
    expect(isDestMuted(m, 1)).toBe(false);
    expect(mutedOutputs(m)).toEqual([false, false, false]);
    const muted = setMixerDestMute(splitConfig(), "Split", 1, true);
    expect(isDestMuted(mixerOf(muted), 1)).toBe(true);
    expect(mixerOf(muted).mapping.filter((e) => e.dest === 1).every((e) => e.mute === true)).toBe(true);
  });
});

describe("Matrice e Pipeline leggono lo stesso stato", () => {
  it("patchCells e cableList usano mixerMuteState", () => {
    const m = mixerOf(splitConfig());
    const cells = patchCells(m);
    for (const row of cells) {
      for (const cell of row) {
        if (!cell.connected) continue;
        const s = mixerMuteState(m, cell.dest, cell.channel);
        expect({ source: cell.mute, dest: cell.rowMute, muted: cell.muted }).toEqual(s);
      }
    }
    for (const cable of cableList(m)) {
      expect(cable.muted).toBe(mixerMuteState(m, cable.dest, cable.channel).muted);
    }
  });

  it("il mute dell'uscita cambiato da una vista si vede nell'altra", () => {
    // dalla Matrice: pulsante M della riga
    let c = setMixerDestMute(sampleConfig(), "Mixer", 2, true);
    let m = mixerOf(c, "Mixer");
    expect(mutedOutputs(m)[2]).toBe(true);
    // la Pipeline (editor della casella) vede lo stesso stato
    expect(mixerMuteState(m, 2, 0)).toEqual({ source: false, dest: true, muted: true });
    expect(patchCells(m)[2].every((cell) => cell.muted)).toBe(true);
    // dalla Pipeline: casella "Mute uscita"
    c = setMixerDestMute(c, "Mixer", 2, false);
    m = mixerOf(c, "Mixer");
    expect(mutedOutputs(m)[2]).toBe(false);
    expect(patchCells(m)[2].some((cell) => cell.muted)).toBe(false);
  });

  it("il mute della sorgente non tocca l'uscita", () => {
    const c = setMixerSourceMute(sampleConfig(), "Mixer", 3, 1, true);
    const m = mixerOf(c, "Mixer");
    expect(mixerMuteState(m, 3, 1)).toEqual({ source: true, dest: false, muted: true });
    expect(mixerMuteState(m, 3, 0).muted).toBe(false);
    expect(mutedOutputs(m)[3]).toBe(false);
  });
});

describe("modifiche con l'uscita in più voci", () => {
  it("mute e guadagno di una sorgente vanno sulla sua voce", () => {
    let c = setMixerSourceMute(splitConfig(), "Split", 1, 1, true);
    let m = mixerOf(c);
    expect(m.mapping[2].sources[0].mute).toBe(true);
    expect(m.mapping[1].sources[0].mute).toBe(false);
    c = setMixerSourceGain(c, "Split", 1, 1, -6);
    m = mixerOf(c);
    expect(m.mapping[2].sources[0].gain).toBe(-6);
    expect(m.mapping[1].sources[0].gain).toBe(0);
  });

  it("scollegare toglie la sorgente dalla sua voce", () => {
    const c = toggleMixerSource(splitConfig(), "Split", 1, 1);
    const m = mixerOf(c);
    expect(findSource(m, 1, 1)).toBeUndefined();
    expect(findSource(m, 1, 0)).toBeDefined();
    // la voce resta perché è muta (il mute dell'uscita non si perde)
    expect(m.mapping.filter((e) => e.dest === 1)).toHaveLength(2);
  });
});
