import { describe, expect, it } from "vitest";
import { deviceFit, fitPipelineToDevices } from "../src/pipeline/edit.ts";
import type { CamillaConfig } from "../src/types/camilla.ts";

const base = (capture: number, playback: number, mixer?: { in: number; out: number }): CamillaConfig =>
  ({
    devices: {
      samplerate: 48000,
      chunksize: 1024,
      capture: { type: "Wasapi", channels: capture, device: null },
      playback: { type: "Wasapi", channels: playback, device: null },
    },
    filters: { g: { type: "Gain", parameters: { gain: 0 } } },
    mixers: mixer
      ? {
          Mixer: {
            channels: mixer,
            mapping: Array.from({ length: Math.min(mixer.in, mixer.out) }, (_, d) => ({
              dest: d,
              mute: false,
              sources: [{ channel: d, gain: 0, inverted: false, mute: false, scale: "dB" }],
            })),
          },
        }
      : {},
    pipeline: [
      ...(mixer ? [{ type: "Mixer", name: "Mixer" }] : []),
      { type: "Filter", channels: [3], names: ["g"] },
      { type: "Filter", channels: [0, 1], names: ["g"] },
    ],
  }) as unknown as CamillaConfig;

describe("pipeline adattata ai dispositivi", () => {
  it("riconosce quando mixer e dispositivi non corrispondono", () => {
    expect(deviceFit(base(2, 4, { in: 2, out: 4 })).mismatch).toBe(false);
    expect(deviceFit(base(4, 8, { in: 2, out: 4 })).mismatch).toBe(true);
    expect(deviceFit(base(2, 2)).mismatch).toBe(false);
    expect(deviceFit(base(2, 4)).mismatch).toBe(true);
  });

  it("allarga il mixer e collega ogni ingresso nuovo a un'uscita libera", () => {
    const next = fitPipelineToDevices(base(4, 8, { in: 2, out: 4 }));
    const mx = next.mixers!.Mixer;
    expect(mx.channels).toEqual({ in: 4, out: 8 });
    const src = (d: number) => mx.mapping.find((m) => m.dest === d)?.sources.map((s) => s.channel);
    expect(src(0)).toEqual([0]);
    expect(src(2)).toEqual([2]); // uscita omonima libera
    expect(src(3)).toEqual([3]);
    expect(src(5)).toBeUndefined();
    expect(deviceFit(next).mismatch).toBe(false);
  });

  it("se l'uscita omonima è occupata usa la prima libera", () => {
    const cfg = base(2, 4, { in: 2, out: 4 });
    // uscite 2 e 3 già usate (somma degli ingressi), come nella config di esempio
    cfg.mixers!.Mixer.mapping.push(
      { dest: 2, mute: false, sources: [{ channel: 0, gain: -3, inverted: false, mute: false, scale: "dB" }] },
      { dest: 3, mute: false, sources: [{ channel: 1, gain: -3, inverted: false, mute: false, scale: "dB" }] },
    );
    cfg.devices.capture.channels = 4;
    cfg.devices.playback.channels = 6;
    const mx = fitPipelineToDevices(cfg).mixers!.Mixer;
    const src = (d: number) => mx.mapping.find((m) => m.dest === d)?.sources.map((s) => s.channel);
    expect(src(4)).toEqual([2]);
    expect(src(5)).toEqual([3]);
  });

  it("restringe il mixer e toglie i filtri su canali spariti", () => {
    const next = fitPipelineToDevices(base(2, 2, { in: 2, out: 4 }));
    expect(next.mixers!.Mixer.channels).toEqual({ in: 2, out: 2 });
    const filters = next.pipeline!.filter((s) => s.type === "Filter");
    expect(filters).toHaveLength(1); // il passo sul canale 3 non ha più senso
  });

  it("senza mixer e con canali diversi ne crea uno in fondo (i passi esistenti non cambiano canali)", () => {
    const next = fitPipelineToDevices(base(2, 4));
    const last = next.pipeline![next.pipeline!.length - 1];
    expect(last).toMatchObject({ type: "Mixer" });
    const name = (last as { name: string }).name;
    expect(next.mixers![name].channels).toEqual({ in: 2, out: 4 });
  });

  it("i mixer bypassati non contano (CamillaDSP li salta)", () => {
    const cfg = base(2, 2, { in: 2, out: 2 });
    cfg.mixers!.Mono = { channels: { in: 2, out: 1 }, mapping: [] } as never;
    cfg.pipeline!.push({ type: "Mixer", name: "Mono", bypassed: true } as never);
    cfg.pipeline!.push({ type: "Filter", channels: [1], names: ["g"] } as never);
    expect(deviceFit(cfg).mismatch).toBe(false);
    expect(fitPipelineToDevices(cfg)).toBe(cfg);
  });

  it("se è già tutto coerente restituisce la stessa config", () => {
    const cfg = base(2, 4, { in: 2, out: 4 });
    expect(fitPipelineToDevices(cfg)).toBe(cfg);
  });
});
