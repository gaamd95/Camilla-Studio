import { describe, expect, it } from "vitest";
import { inputMuted, setInputMute } from "../../src/channels/inputs.ts";
import {
  linkChannels,
  mirrorCell,
  setMixerSourceGainLinked,
  setMixerSourceMuteLinked,
  stripGainOf,
  toggleMixerSourceLinked,
} from "../../src/channels/linked.ts";
import { outputMute, setOutputMute } from "../../src/channels/mute.ts";
import { formatStereo, linkStereo, parseStereo, partnerOf, stereoPairs, unlinkStereo } from "../../src/channels/stereo.ts";
import { userText, withUserText } from "../../src/config/descriptionMarkers.ts";
import { findSource, setMixerSourceGain } from "../../src/pipeline/edit.ts";
import type { CamillaConfig, GainParameters } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const gainOf = (c: CamillaConfig, name: string) => c.filters![name].parameters as GainParameters;

describe("coppie nella description", () => {
  it("legge e scrive la riga, canali contati da 1", () => {
    const pairs = parseStereo("Sala grande\nstudio-stereo: in 1+2; out 5+1, 3+9");
    expect(pairs).toEqual({ capture: [[0, 1]], playback: [[0, 4], [2, 8]] });
    expect(formatStereo(pairs)).toBe("studio-stereo: in 1+2; out 1+5, 3+9");
  });

  it("il testo dell'utente resta separato dalla riga delle coppie", () => {
    const d = "Sala grande\nstudio-stereo: out 1+2";
    expect(userText(d)).toBe("Sala grande");
    expect(withUserText(d, "Sala piccola")).toBe("Sala piccola\nstudio-stereo: out 1+2");
    expect(withUserText(d, "")).toBe("studio-stereo: out 1+2");
    expect(userText("studio-stereo: out 1+2")).toBeNull();
    expect(withUserText(null, "solo testo")).toBe("solo testo");
  });

  it("un canale sta in una sola coppia; due canali qualsiasi", () => {
    let c = linkStereo(sampleConfig(), "playback", 0, 3);
    c = linkStereo(c, "playback", 3, 1);
    expect(stereoPairs(c).playback).toEqual([[1, 3]]);
    expect(partnerOf(c, "playback", 0)).toBeNull();
    expect(partnerOf(c, "playback", 1)).toBe(3);
    expect(unlinkStereo(c, "playback", 3).description).toBeNull();
  });
});

describe("collegare due canali", () => {
  it("l'altro canale prende guadagno e mute di quello da cui parti", () => {
    let c = sampleConfig();
    c = setOutputMute(c, 3, true); // Aux muto, Aux_gain −25 dB
    c = linkChannels(c, "playback", 3, 2); // Sub prende da Aux
    expect(gainOf(c, "Sub_gain").gain).toBe(-25);
    expect(outputMute(c, 2).muted).toBe(true);
    expect(outputMute(c, 3).muted).toBe(true);
  });

  it("mute delle uscite e degli ingressi valgono per la coppia", () => {
    let c = linkChannels(sampleConfig(), "playback", 0, 1);
    c = setOutputMute(c, 1, true);
    expect([outputMute(c, 0).muted, outputMute(c, 1).muted]).toEqual([true, true]);
    c = setOutputMute(c, 0, false);
    expect([outputMute(c, 0).muted, outputMute(c, 1).muted]).toEqual([false, false]);

    let i = linkChannels(sampleConfig(), "capture", 0, 1);
    i = setInputMute(i, 1, true);
    expect([inputMuted(i, 0), inputMuted(i, 1)]).toEqual([true, true]);
  });

  it("il Gain di striscia dell'altro canale esiste dopo il collegamento", () => {
    const c = linkChannels(sampleConfig(), "capture", 0, 1);
    expect(stripGainOf(c, "capture", 0)).toBe("in_gain_1");
    expect(stripGainOf(c, "capture", 1)).toBe("in_gain_2");
  });
});

describe("mixer con le coppie", () => {
  it("uscite collegate: L→Out1 si specchia su L→Out2", () => {
    const c = linkStereo(sampleConfig(), "playback", 0, 1);
    expect(mirrorCell(c, "Mixer", 0, 0)).toEqual({ dest: 1, channel: 0 });
  });

  it("ingressi e uscite collegati: L→Out1 si specchia su R→Out2", () => {
    let c = linkStereo(sampleConfig(), "playback", 0, 1);
    c = linkStereo(c, "capture", 0, 1);
    expect(mirrorCell(c, "Mixer", 0, 0)).toEqual({ dest: 1, channel: 1 });
    const next = setMixerSourceGainLinked(c, "Mixer", 0, 0, -6);
    expect(findSource(next.mixers!.Mixer, 0, 0)!.gain).toBe(-6);
    expect(findSource(next.mixers!.Mixer, 1, 1)!.gain).toBe(-6);
    const muted = setMixerSourceMuteLinked(c, "Mixer", 1, 1, true);
    expect(findSource(muted.mixers!.Mixer, 0, 0)!.mute).toBe(true);
  });

  it("con i soli ingressi collegati lo specchio si sposta della stessa quantità: il crossfeed resta", () => {
    let c = linkStereo(sampleConfig(), "capture", 0, 1);
    // Out1 = L a 0 dB + R a −20 dB (crossfeed)
    c = toggleMixerSourceLinked(c, "Mixer", 0, 1);
    c = setMixerSourceGain(c, "Mixer", 0, 1, -20);
    const next = setMixerSourceGainLinked(c, "Mixer", 0, 0, -3);
    expect(findSource(next.mixers!.Mixer, 0, 0)!.gain).toBe(-3);
    expect(findSource(next.mixers!.Mixer, 0, 1)!.gain).toBe(-23);
  });

  it("senza coppie gli incroci restano indipendenti", () => {
    const c = sampleConfig();
    expect(mirrorCell(c, "Mixer", 0, 0)).toBeNull();
    const next = setMixerSourceGainLinked(c, "Mixer", 0, 0, -6);
    expect(findSource(next.mixers!.Mixer, 1, 1)!.gain).toBe(0);
  });

  it("collegare un incrocio collega anche lo specchio, se era nello stesso stato", () => {
    let c = linkStereo(sampleConfig(), "playback", 0, 1);
    c = linkStereo(c, "capture", 0, 1);
    // R→Out1 e L→Out2 non sono collegati: si collegano insieme
    const next = toggleMixerSourceLinked(c, "Mixer", 0, 1);
    expect(findSource(next.mixers!.Mixer, 0, 1)).toBeDefined();
    expect(findSource(next.mixers!.Mixer, 1, 0)).toBeDefined();
  });
});

describe("coppie con canali che il dispositivo non ha", () => {
  it("non creano step su canali inesistenti", () => {
    const c = { ...sampleConfig(), description: "studio-stereo: in 1+5; out 1+8" };
    expect(partnerOf(c, "playback", 0)).toBeNull();
    expect(partnerOf(c, "capture", 0)).toBeNull();
    const muted = setOutputMute(setInputMute(c, 0, true), 0, true);
    const channels = (muted.pipeline ?? []).flatMap((s) => (s.type === "Filter" ? (s.channels ?? []) : []));
    expect(Math.max(...channels)).toBeLessThan(c.devices.playback.channels);
  });
});
