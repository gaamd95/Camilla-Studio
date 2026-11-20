import { describe, expect, it } from "vitest";
import { graphFromConfig } from "../../src/graph/compile.ts";
import { collapseGraph, layoutWithEntities } from "../../src/graph/groups.ts";
import type { CamillaConfig, Filter } from "../../src/types/camilla.ts";

const gain = (g: number): Filter => ({ type: "Gain", parameters: { gain: g, scale: "dB" } }) as unknown as Filter;
const peak = (f: number): Filter => ({ type: "Biquad", parameters: { type: "Peaking", freq: f, gain: 2, q: 1 } }) as unknown as Filter;

// 2 ingressi, 4 uscite: L, R, due sub. Un filtro su tutte le uscite e, dopo, uno solo sui due sub
// (in un'altra colonna, più in basso): le porte dei sub finivano sopra quella di R.
const config = {
  devices: { samplerate: 48000, chunksize: 1024, capture: { type: "Wasapi", channels: 2 }, playback: { type: "Wasapi", channels: 4 } },
  mixers: {
    Mixer: {
      channels: { in: 2, out: 4 },
      mapping: [
        { dest: 0, sources: [{ channel: 0, gain: 0 }] },
        { dest: 1, sources: [{ channel: 1, gain: 0 }] },
        { dest: 3, sources: [{ channel: 0, gain: -3 }, { channel: 1, gain: -3 }] },
        { dest: 2, sources: [{ channel: 1, gain: -3 }, { channel: 0, gain: -3 }] },
      ],
    },
  },
  filters: { L_gain: gain(0), R_gain: gain(0), S1_gain: gain(0), S2_gain: gain(0), boost: peak(40), sub_tot: gain(-2) },
  pipeline: [
    { type: "Mixer", name: "Mixer" },
    { type: "Filter", channels: [0], names: ["L_gain"] },
    { type: "Filter", channels: [1], names: ["R_gain"] },
    { type: "Filter", channels: [2], names: ["S1_gain"] },
    { type: "Filter", channels: [3], names: ["S2_gain"] },
    { type: "Filter", channels: null, names: ["boost"], description: "Boost" },
    { type: "Filter", channels: [2, 3], names: ["sub_tot"] },
  ],
} as unknown as CamillaConfig;

describe("disposizione automatica: uscite", () => {
  it("restano in ordine di canale dall'alto in basso, anche se le porte che le alimentano sono in un altro ordine", () => {
    const real = graphFromConfig(config);
    const view = collapseGraph(real, config, new Set()).graph;
    const layout = layoutWithEntities(view, real, config);
    const outs = view.nodes.filter((n) => n.kind === "output").sort((a, b) => layout[a.id].y - layout[b.id].y);
    expect(outs.map((n) => n.channel)).toEqual([0, 1, 2, 3]);
  });
});

// Mixer che incrocia i canali (uscita 1 dall'ingresso 2 e viceversa), senza entità: la disposizione
// semplice potrebbe raddrizzare i cavi scambiando ingressi o uscite.
const crossed = {
  devices: { samplerate: 48000, chunksize: 1024, capture: { type: "Wasapi", channels: 3 }, playback: { type: "Wasapi", channels: 3 } },
  mixers: {
    X: {
      channels: { in: 3, out: 3 },
      mapping: [
        { dest: 0, sources: [{ channel: 2, gain: 0 }] },
        { dest: 1, sources: [{ channel: 1, gain: 0 }] },
        { dest: 2, sources: [{ channel: 0, gain: 0 }] },
      ],
    },
  },
  filters: { a: gain(0), b: gain(0), c: gain(0) },
  pipeline: [
    { type: "Filter", channels: [2], names: ["a"] },
    { type: "Mixer", name: "X" },
    { type: "Filter", channels: [0], names: ["b"] },
    { type: "Filter", channels: [2], names: ["c"] },
  ],
} as unknown as CamillaConfig;

describe("disposizione automatica: ingressi e uscite sempre dall'1 in giù", () => {
  for (const [name, cfg] of [["con entità", config], ["canali incrociati, senza entità", crossed]] as const) {
    it(name, () => {
      const real = graphFromConfig(cfg);
      const view = collapseGraph(real, cfg, new Set()).graph;
      const layout = layoutWithEntities(view, real, cfg);
      for (const kind of ["input", "output"] as const) {
        const nodes = view.nodes.filter((n) => n.kind === kind).sort((a, b) => layout[a.id].y - layout[b.id].y);
        expect(nodes.map((n) => n.channel)).toEqual(nodes.map((_, i) => i));
      }
    });
  }
});

describe("disposizione automatica: blocchi davanti alle porte che li alimentano", () => {
  it("un blocco sui soli sub si allinea alle porte 3-4 del blocco precedente, non al suo centro", async () => {
    const { portPoint } = await import("../../src/graph/model.ts");
    const real = graphFromConfig(config);
    const view = collapseGraph(real, config, new Set()).graph;
    const layout = layoutWithEntities(view, real, config);
    const by = new Map(view.nodes.map((n) => [n.id, n]));
    const subTot = view.nodes.find((n) => n.members?.some((m) => m.includes("sub_tot")) || n.id.includes("sub_tot"))!;
    const into = view.cables.filter((c) => c.to.node === subTot.id);
    expect(into.length).toBe(2);
    for (const c of into) {
      const a = portPoint(by.get(c.from.node)!, config, layout[c.from.node], "out", c.from.port).y;
      const b = portPoint(subTot, config, layout[subTot.id], "in", c.to.port).y;
      expect(Math.abs(b - a)).toBeLessThanOrEqual(20); // entro un passo di griglia
    }
  });
});
