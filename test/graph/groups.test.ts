import { describe, expect, it } from "vitest";
import { compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import { collapseGraph, isGroupId } from "../../src/graph/groups.ts";
import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const bell = (freq: number): Filter => ({ type: "Biquad", description: null, parameters: { type: "Peaking", freq, gain: -3, q: 2 } } as Filter);
const hp = (freq: number): Filter => ({ type: "BiquadCombo", description: null, parameters: { type: "LinkwitzRileyHighpass", freq, order: 4 } } as Filter);
const delay = (ms: number): Filter => ({ type: "Delay", description: null, parameters: { delay: ms, unit: "ms", subsample: false } } as Filter);
const fstep = (channels: number[] | null, names: string[], bypassed = false): PipelineStep =>
  ({ type: "Filter", channels, names, description: null, bypassed }) as FilterStep;

function issueConfig(): CamillaConfig {
  const c = sampleConfig();
  c.filters = {
    xo: hp(80),
    d3: delay(2.4),
    b1: bell(40), b2: bell(80), b3: bell(160), b4: bell(320), b5: bell(640), eq: bell(1000),
    e2: bell(50), e3: bell(60),
  };
  c.pipeline = [
    { type: "Mixer", name: "Mixer", description: null, bypassed: null },
    fstep([2, 3], ["xo", "d3"]),
    fstep([2, 3], ["b1"]),
    fstep([3, 2], ["b2", "b3"]),
    fstep([2, 3], ["b4"]),
    fstep([2, 3], ["b5", "eq"]),
    fstep([1], ["e2"]),
    fstep([1], ["e3"]),
    fstep([2], ["b1"]),
  ];
  return c;
}

const summary = (c: CamillaConfig, separated?: Set<string>) =>
  [...collapseGraph(graphFromConfig(c), c, separated).groups.values()].map((g) => `${g.category}:${g.names.join("+")}@${g.channels.join(",")}`);

describe("collapseGraph", () => {
  it("raggruppa le catene della stessa categoria sugli stessi canali", () => {
    expect(summary(issueConfig())).toEqual(["eq:b1+b2+b3+b4+b5+eq@2,3", "eq:e2+e3@1"]);
  });

  it("crossover e ritardo restano da soli; lo stesso filtro su [2] non entra nel gruppo", () => {
    const c = issueConfig();
    const { graph } = collapseGraph(graphFromConfig(c), c);
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain("f:xo");
    expect(ids).toContain("f:d3");
    expect(ids).toContain("f:b1#2");
    expect(ids.filter(isGroupId)).toHaveLength(2);
  });

  it("i cavi esterni restano quelli dei blocchi veri, quelli interni spariscono", () => {
    const c = issueConfig();
    const full = graphFromConfig(c);
    const { graph, groups } = collapseGraph(full, c);
    const g = [...groups.values()][0];
    const first = g.members[0];
    const last = g.members[g.members.length - 1];
    const real = new Map(full.cables.map((c) => [c.id, c]));
    for (const cable of graph.cables) {
      const orig = real.get(cable.id)!;
      expect(orig).toBeDefined();
      if (cable.to.node === g.id) expect(orig.to.node).toBe(first);
      if (cable.from.node === g.id) expect(orig.from.node).toBe(last);
      expect(g.members).not.toContain(cable.to.node);
      expect(g.members).not.toContain(cable.from.node);
    }
    expect(graph.cables.length).toBe(full.cables.length - (g.members.length - 1) * 2 - 1);
    const node = graph.nodes.find((n) => n.id === g.id)!;
    expect(node).toMatchObject({ kind: "group", ports: 2, members: g.members });
  });

  it("un filtro separato spezza la catena", () => {
    expect(summary(issueConfig(), new Set(["b3"]))).toEqual(["eq:b1+b2@2,3", "eq:b4+b5+eq@2,3", "eq:e2+e3@1"]);
  });

  it("bypass diverso: niente gruppo", () => {
    const c = issueConfig();
    c.pipeline![7] = fstep([1], ["e3"], true);
    expect(summary(c)).toEqual(["eq:b1+b2+b3+b4+b5+eq@2,3"]);
  });

  it("il grafo vero resta intatto e si compila come prima", () => {
    const c = issueConfig();
    const full = graphFromConfig(c);
    const before = JSON.stringify(full);
    collapseGraph(full, c);
    expect(JSON.stringify(full)).toBe(before);
    expect(compileGraph(full, c).ok).toBe(true);
  });

  it("passa-alto e campane sugli stessi canali: un solo blocco EQ", () => {
    const c = issueConfig();
    c.pipeline = [
      { type: "Mixer", name: "Mixer", description: null, bypassed: null },
      fstep([2, 3], ["xo"]),
      fstep([2, 3], ["b1", "b2"]),
    ];
    expect(summary(c)).toEqual(["eq:xo+b1+b2@2,3"]);
  });
});
