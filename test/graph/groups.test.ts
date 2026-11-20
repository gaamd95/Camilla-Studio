import { describe, expect, it } from "vitest";
import { compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import { bypassTargets, collapseGraph, entityFrames, isGroupId } from "../../src/graph/groups.ts";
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

describe("entità nel grafo: gruppi e riquadri (issue #8)", () => {
  const demo = async () => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    return YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
  };

  it("i passi vecchio stile (un filtro per step) si raggruppano come prima", async () => {
    const config = await demo();
    const { groups } = collapseGraph(graphFromConfig(config), config);
    const names = [...groups.values()].map((g) => g.names);
    expect(names).toContainEqual(["L_HP", "L_PEQ_1", "L_PEQ_2"]);
    expect(names).toContainEqual(["L_Delay", "L_Gain"]);
  });

  it("due entità vicine sugli stessi canali: riquadri separati se nessun gruppo le unisce", async () => {
    const config = await demo();
    (config.pipeline![7] as { channels: number[] }).channels = [1]; // Sub subito dopo Front R, sul canale 1
    const graph = graphFromConfig(config);
    const collapsed = collapseGraph(graph, config);
    const frames = entityFrames(graph, collapsed.graph, config);
    expect(frames.map((f) => f.name)).toEqual(["Front R", "Sub", "Aux"]);
    const all = frames.flatMap((f) => f.nodes);
    expect(new Set(all).size).toBe(all.length);
  });

  it("un gruppo che unisce filtri di due entità: nessun riquadro per quelle due", async () => {
    const config = await demo();
    // Front R finisce con un EQ e Sub comincia con un EQ, sullo stesso canale: un gruppo le unisce
    (config.pipeline![6] as { names: string[] }).names = ["R_HP", "R_Delay", "R_PEQ_1", "R_Shelf"];
    (config.pipeline![7] as { channels: number[] }).channels = [1];
    const graph = graphFromConfig(config);
    const collapsed = collapseGraph(graph, config);
    expect(entityFrames(graph, collapsed.graph, config).map((f) => f.name)).toEqual(["Aux"]);
  });

  it("entityFrames: un riquadro per ogni entità con nome o con più filtri, col nome dalla config", async () => {
    const config = await demo();
    const graph = graphFromConfig(config);
    const collapsed = collapseGraph(graph, config);
    const frames = entityFrames(graph, collapsed.graph, config);
    expect(frames.map((f) => [f.name, f.step, f.names])).toEqual([
      ["Front R", 6, ["R_HP", "R_PEQ_1", "R_Shelf", "R_Delay"]],
      ["Sub", 7, ["Sub_LP", "Sub_PEQ_1", "Sub_Delay", "Sub_Gain", "Sub_PEQ_2"]],
      ["Aux", 8, ["Aux_FIR", "Aux_Gain"]],
    ]);
    // Front R: un gruppo Crossover + EQ e il ritardo da solo
    expect(frames[0].nodes).toHaveLength(2);
  });
});

describe("bypass di un blocco di un'entità (issue #10)", () => {
  it("bypassTargets porta con sé tutti i blocchi della stessa entità", async () => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    const config = YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
    const graph = graphFromConfig(config);
    const id = (name: string) => graph.nodes.find((n) => n.filter === name)!.id;
    expect(bypassTargets(graph, [id("Sub_Delay")]).map((x) => graph.nodes.find((n) => n.id === x)!.filter).sort()).toEqual(
      ["Sub_Delay", "Sub_Gain", "Sub_LP", "Sub_PEQ_1", "Sub_PEQ_2"],
    );
    // passo vecchio stile da un filtro: solo lui
    expect(bypassTargets(graph, [id("L_PEQ_1")])).toEqual([id("L_PEQ_1")]);
  });

  it("bypass di tutta l'entità: alla compilazione resta un solo step, in bypass", async () => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    const config = YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
    let graph = graphFromConfig(config);
    const targets = bypassTargets(graph, [graph.nodes.find((n) => n.filter === "R_PEQ_1")!.id]);
    graph = { ...graph, nodes: graph.nodes.map((n) => (targets.includes(n.id) ? { ...n, bypassed: true } : n)) };
    const pipeline = compileGraph(graph, config).pipeline;
    const r = pipeline.filter((s) => s.type === "Filter" && s.names.some((n) => n.startsWith("R_")));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ bypassed: true, description: "Front R" });
  });
});
