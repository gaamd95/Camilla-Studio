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
