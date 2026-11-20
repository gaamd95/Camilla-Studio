import { describe, expect, it } from "vitest";
import { compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import { collapseGraph, entityFrames, isGroupId } from "../../src/graph/groups.ts";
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
    expect(summary(issueConfig())).toEqual(["crossover:xo@2,3", "dyn:d3@2,3", "eq:b1+b2+b3+b4+b5+eq@2,3", "eq:e2+e3@1", "eq:b1@2"]);
  });

  it("un filtro da solo è un blocco del suo tipo; lo stesso filtro su [2] non entra nel gruppo grande", () => {
    const c = issueConfig();
    const { graph, groups } = collapseGraph(graphFromConfig(c), c);
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain("grp:f:xo");
    expect(ids).toContain("grp:f:d3");
    expect(ids).toContain("grp:f:b1#2");
    expect(groups.get("grp:f:b1#2")!.members).toEqual(["f:b1#2"]);
    expect(ids.filter(isGroupId)).toHaveLength(5);
  });

  it("un filtro da solo non collegato (libero) resta un blocco semplice", () => {
    const c = issueConfig();
    c.filters!.free = bell(500);
    const { graph } = collapseGraph(graphFromConfig(c), c);
    expect(graph.nodes.map((n) => n.id)).toContain("f:free");
  });

  it("i cavi esterni restano quelli dei blocchi veri, quelli interni spariscono", () => {
    const c = issueConfig();
    const full = graphFromConfig(c);
    const { graph, groups } = collapseGraph(full, c);
    const g = [...groups.values()].sort((a, b) => b.members.length - a.members.length)[0];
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
    // b3 separato a mano resta un blocco semplice (non un blocco da uno)
    expect(summary(issueConfig(), new Set(["b3"]))).toEqual(["crossover:xo@2,3", "dyn:d3@2,3", "eq:b1+b2@2,3", "eq:b4+b5+eq@2,3", "eq:e2+e3@1", "eq:b1@2"]);
  });

  it("bypass diverso: due blocchi separati invece di uno", () => {
    const c = issueConfig();
    c.pipeline![7] = fstep([1], ["e3"], true);
    expect(summary(c)).toEqual(["crossover:xo@2,3", "dyn:d3@2,3", "eq:b1+b2+b3+b4+b5+eq@2,3", "eq:e2@1", "eq:e3@1", "eq:b1@2"]);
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


describe("disposizione automatica con le entità come blocchi fisici", () => {
  const demo = async () => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    return YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
  };
  const check = async (config: CamillaConfig) => {
    const { nodeSize } = await import("../../src/graph/model.ts");
    const { layoutWithEntities, FRAME_PAD } = await import("../../src/graph/groups.ts");
    const real = graphFromConfig(config);
    const view = collapseGraph(real, config).graph;
    const layout = layoutWithEntities(view, real, config);
    const frames = entityFrames(real, view, config);
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const box = (id: string) => {
      const s = nodeSize(byId.get(id)!, config);
      return { x: layout[id].x, y: layout[id].y, r: layout[id].x + s.w, b: layout[id].y + s.h };
    };
    // ogni entità su una riga: stesso centro verticale
    for (const f of frames) {
      const centers = f.nodes.map((id) => (box(id).y + box(id).b) / 2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(20);
    }
    // nessun riquadro si sovrappone a un altro riquadro o a un nodo fuori dall'entità
    const rects = frames.map((f) => {
      const b = f.nodes.map(box);
      return { f, x: Math.min(...b.map((v) => v.x)) - FRAME_PAD, y: Math.min(...b.map((v) => v.y)) - FRAME_PAD - 10, r: Math.max(...b.map((v) => v.r)) + FRAME_PAD, b: Math.max(...b.map((v) => v.b)) + FRAME_PAD };
    });
    const overlap = (a: { x: number; y: number; r: number; b: number }, c: { x: number; y: number; r: number; b: number }) => a.x < c.r && a.r > c.x && a.y < c.b && a.b > c.y;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i], rects[j])).toBe(false);
      for (const n of view.nodes) {
        if (rects[i].f.nodes.includes(n.id) || !layout[n.id]) continue;
        expect(overlap(rects[i], box(n.id)), `${rects[i].f.name} / ${n.id}`).toBe(false);
      }
    }
    return frames.length;
  };

  it("config demo: Front R, Sub e Aux su righe proprie, senza sovrapposizioni", async () => {
    expect(await check(await demo())).toBe(3);
  });

  it("tutte le entità unite (anche Front L): nessuna sovrapposizione", async () => {
    const { mergeAllRuns, setStepName } = await import("../../src/pipeline/entities.ts");
    const config = setStepName(mergeAllRuns(await demo()), 1, "Front L");
    expect(await check(config)).toBe(4);
  });
});

describe("disposizione automatica centrata (EVO 16)", () => {
  it("mixer al centro delle entità, Main out al centro di ciò che riceve, uscite centrate", async () => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    const { nodeSize } = await import("../../src/graph/model.ts");
    const { layoutWithEntities } = await import("../../src/graph/groups.ts");
    const config = YAML.parse(readFileSync(new URL("../../scripts/demo/evo16.yml", import.meta.url), "utf8")) as CamillaConfig;
    const real = graphFromConfig(config);
    const view = collapseGraph(real, config).graph;
    const layout = layoutWithEntities(view, real, config);
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const mid = (id: string) => layout[id].y + nodeSize(byId.get(id)!, config).h / 2;
    const frames = entityFrames(real, view, config);
    const perOutput = frames.filter((f) => !["Subs", "Main out"].includes(f.name));
    const entityMids = perOutput.map((f) => mid(f.nodes[0]));
    const stackMid = (Math.min(...entityMids) + Math.max(...entityMids)) / 2;
    const mixer = view.nodes.find((n) => n.kind === "mixer")!;
    expect(Math.abs(mid(mixer.id) - stackMid)).toBeLessThan(60);
    const mainOut = frames.find((f) => f.name === "Main out")!;
    expect(Math.abs(mid(mainOut.nodes[0]) - stackMid)).toBeLessThan(60);
    const outs = view.nodes.filter((n) => n.kind === "output").map((n) => mid(n.id));
    const outsMid = (Math.min(...outs) + Math.max(...outs)) / 2;
    expect(Math.abs(outsMid - mid(mainOut.nodes[mainOut.nodes.length - 1]))).toBeLessThan(40);
  });
});
