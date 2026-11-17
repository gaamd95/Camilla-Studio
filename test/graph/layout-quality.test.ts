import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { graphFromConfig } from "../../src/graph/compile.ts";
import { autoLayout, nodeSize, portPoint } from "../../src/graph/model.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";

function sample(IN: number, OUT: number): CamillaConfig {
  const cfg = YAML.parse(readFileSync("test/fixtures/sample-config.yml", "utf8"));
  cfg.filters.peq_60 = { type: "Biquad", parameters: { type: "Peaking", freq: 60, gain: 4.5, q: 1.4 } };
  for (const step of cfg.pipeline) if (step.type === "Filter" && step.names?.includes("low_Boost")) step.names.push("peq_60");
  if (IN !== 2 || OUT !== 4) {
    cfg.devices.capture.channels = IN;
    cfg.devices.playback.channels = OUT;
    cfg.mixers.Mixer.channels = { in: IN, out: OUT };
    cfg.mixers.Mixer.mapping = Array.from({ length: OUT }, (_, d) => ({ dest: d, mute: false, sources: [{ channel: d % IN, gain: 0, inverted: false, mute: false, scale: "dB" }] }));
  }
  return cfg;
}

function crossings(cfg: CamillaConfig) {
  const g = graphFromConfig(cfg);
  const L = autoLayout(g, cfg);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const segs = g.cables.flatMap((c) => {
    const a = byId.get(c.from.node), b = byId.get(c.to.node);
    if (!a || !b || !L[a.id] || !L[b.id]) return [];
    return [[portPoint(a, cfg, L[a.id], "out", c.from.port), portPoint(b, cfg, L[b.id], "in", c.to.port)]];
  });
  const cross = (p: any, q: any, r: any, s: any) => {
    const d = (a: any, b: any, c: any) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const d1 = d(r, s, p), d2 = d(r, s, q), d3 = d(p, q, r), d4 = d(p, q, s);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  let n = 0;
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (cross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) n++;
  // cavi che passano dietro a un blocco che non è né la partenza né l'arrivo (campionati lungo il segmento)
  let behind = 0;
  const sizes = new Map(g.nodes.map((nd) => [nd.id, nodeSize(nd, cfg)]));
  g.cables.forEach((c, k) => {
    const sg = segs[k]; if (!sg) return;
    const hit = g.nodes.some((nd) => {
      if (nd.id === c.from.node || nd.id === c.to.node || !L[nd.id]) return false;
      const { w, h } = sizes.get(nd.id)!; const r = L[nd.id];
      for (let t = 0.05; t < 1; t += 0.05) { const x = sg[0].x + (sg[1].x - sg[0].x) * t, y = sg[0].y + (sg[1].y - sg[0].y) * t; if (x > r.x && x < r.x + w && y > r.y && y < r.y + h) return true; }
      return false;
    });
    if (hit) behind++;
  });
  const H = Math.max(...g.nodes.filter((nd) => L[nd.id]).map((nd) => L[nd.id].y + sizes.get(nd.id)!.h));
  return { cables: segs.length, crossings: n, behindBlocks: behind, height: Math.round(H) };
}

// Qualità della disposizione automatica: soglie misurate quando è stata introdotta
// l'allineamento ai cavi in arrivo (prima: 2x4 → 1 incrocio, 2x16 → 24 incroci e 11 cavi dietro ai blocchi).
describe("disposizione automatica: cavi leggibili", () => {
  it("config di esempio 2x4: nessun incrocio e nessun cavo dietro ai blocchi", () => {
    const r = crossings(sample(2, 4));
    expect(r.crossings).toBe(0);
    expect(r.behindBlocks).toBe(0);
  });
  it("2x16: pochi incroci e pochi cavi dietro ai blocchi", () => {
    const r = crossings(sample(2, 16));
    expect(r.crossings).toBeLessThanOrEqual(10);
    expect(r.behindBlocks).toBeLessThanOrEqual(5);
  });
  it("le uscite restano in ordine di canale dall'alto in basso", () => {
    const cfg = sample(2, 16);
    const g = graphFromConfig(cfg);
    const L = autoLayout(g, cfg);
    const ys = g.nodes.filter((n) => n.kind === "output").sort((a, b) => (a.channel ?? 0) - (b.channel ?? 0)).map((n) => L[n.id].y);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThan(ys[i - 1]);
  });
});
