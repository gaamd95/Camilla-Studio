// Issue #11: il bypass di un filtro dentro un'entità divide lo step, non lo scollega.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { bypassState, sameConfig, setNodeBypass, withStudioAppended } from "../../src/eq/edit.ts";
import { compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import { collapseGraph, entityFrames } from "../../src/graph/groups.ts";

import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";
import { applyEntityEdits, deleteEntity, entitySpan, isSplitEntity, mergeableRuns } from "../../src/pipeline/entities.ts";
import { addFilterToGroup, groupPipeline, setRangeChannels } from "../../src/pipeline/groups.ts";
import { insertIntoStep, removeFromStep } from "../../src/pipeline/pieces.ts";
import type { FilterRun } from "../../src/pipeline/groups.ts";

const demo = () => YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
const FRONT_R = 6;

describe("entità divisa dal bypass di un filtro", () => {
  it("nel grafo il filtro in bypass resta collegato e dentro la stessa cornice", () => {
    const config = demo();
    const off = setNodeBypass(config, "R_PEQ_1", true)!;
    expect(entitySpan(off, FRONT_R)).toEqual([6, 7, 8]);
    const graph = graphFromConfig(off);
    const node = graph.nodes.find((n) => n.filter === "R_PEQ_1")!;
    expect(node.bypassed).toBe(true);
    expect(graph.cables.some((c) => c.to.node === node.id)).toBe(true);
    expect(graph.cables.some((c) => c.from.node === node.id)).toBe(true);
    const frames = entityFrames(graph, collapseGraph(graph, off).graph, off);
    const front = frames.find((f) => f.name === "Front R")!;
    expect(front.steps).toEqual([6, 7, 8]);
    expect(front.names).toEqual(["R_HP", "R_PEQ_1", "R_Shelf", "R_Delay"]);
    expect(frames.filter((f) => f.name === "Front R")).toHaveLength(1);
  });

  it("ricompilare il grafo con il filtro in bypass non cambia la pipeline", () => {
    const off = setNodeBypass(demo(), "R_PEQ_1", true)!;
    const graph = graphFromConfig(off);
    const result = compileGraph(graph, off);
    expect(result.errors).toEqual([]);
    // stessi step, stessi filtri, stesso bypass (il compilatore scrive sempre `bypassed: false`)
    const shape = (p: CamillaConfig["pipeline"]) =>
      (p ?? []).map((s) => [s.type, s.type === "Filter" ? s.names : s.name, s.description ?? null, s.bypassed === true]);
    expect(shape(result.pipeline)).toEqual(shape(off.pipeline));
  });

  it("step separati con lo stesso bypass restano entità distinte", () => {
    const config = demo();
    expect(entitySpan(config, FRONT_R)).toEqual([FRONT_R]);
  });

  it("la finestra dell'entità rinomina tutti i pezzi; il bypass dell'entità li riunisce", () => {
    const off = setNodeBypass(demo(), "R_PEQ_1", true)!;
    const renamed = applyEntityEdits(off, FRONT_R, { name: "Destra", channels: [1], bypassed: false });
    expect([6, 7, 8].map((i) => renamed.pipeline![i].description)).toEqual(["Destra", "Destra", "Destra"]);
    expect(renamed.pipeline).toHaveLength(off.pipeline!.length);
    const all = applyEntityEdits(off, FRONT_R, { name: "Front R", channels: [1], bypassed: true });
    expect(all.pipeline).toHaveLength(demo().pipeline!.length);
    expect(all.pipeline![FRONT_R]).toMatchObject({ names: ["R_HP", "R_PEQ_1", "R_Shelf", "R_Delay"], bypassed: true });
  });

  it("eliminare l'entità toglie tutti i pezzi", () => {
    const off = setNodeBypass(demo(), "R_PEQ_1", true)!;
    const gone = deleteEntity(off, 7);
    expect(gone.pipeline).toHaveLength(demo().pipeline!.length - 1);
    expect(gone.pipeline!.some((s) => s.type === "Filter" && (s as FilterStep).names.includes("R_HP"))).toBe(false);
  });
});

describe("tagli ricordati (issue #11): si riunisce solo quello che il bypass ha diviso", () => {
  const f = { type: "Gain", description: null, parameters: { gain: 0, inverted: false, mute: false, scale: "dB" } };
  const base = (pipeline: unknown[]): CamillaConfig =>
    ({
      devices: { samplerate: 48000, chunksize: 1024, playback: { channels: 2 }, capture: { channels: 2 } },
      filters: { A: f, B: f, X: f, eq_0_1: f, eq_0_2: f, eq_0_3: f, eq_0_4: f },
      pipeline,
    }) as unknown as CamillaConfig;
  const toggle = (c: CamillaConfig, ...names: string[]) => names.reduce((acc, n) => setNodeBypass(acc, n, true)!, c);
  const back = (c: CamillaConfig, ...names: string[]) => names.reduce((acc, n) => setNodeBypass(acc, n, false)!, c);

  it("due step dell'utente senza nome sullo stesso canale restano separati", () => {
    const c = base([{ type: "Filter", channels: [0], names: ["A"] }, { type: "Filter", channels: [0], names: ["X"] }]);
    expect(sameConfig(back(toggle(c, "X"), "X"), c)).toBe(true);
  });

  it("due step con lo stesso nome restano separati", () => {
    const c = base([
      { type: "Filter", channels: [0], names: ["A", "X"], description: "L" },
      { type: "Filter", channels: [0], names: ["B"], description: "L" },
    ]);
    expect(sameConfig(back(toggle(c, "X"), "X"), c)).toBe(true);
  });

  it("step dell'utente con bypass diversi non sono una sola entità", () => {
    const c = base([
      { type: "Filter", channels: [0], names: ["A"], bypassed: true },
      { type: "Filter", channels: [0], names: ["B"] },
    ]);
    expect(entitySpan(c, 0)).toEqual([0]);
    expect(deleteEntity(c, 0).pipeline).toHaveLength(1);
  });

  it("gruppo spento e riacceso in un altro ordine: config identica, senza righe rimaste", () => {
    const c = base([{ type: "Filter", channels: [0], names: ["A", "X", "B"], description: "L" }]);
    const off = toggle(c, "A", "X", "B");
    expect(off.pipeline).toHaveLength(1);
    expect((off.pipeline![0] as FilterStep).bypassed).toBe(true);
    const mid = toggle(c, "X");
    expect(mid.pipeline).toHaveLength(3);
    expect(entitySpan(mid, 1)).toEqual([0, 1, 2]);
    expect(sameConfig(back(off, "B", "A", "X"), c)).toBe(true);
    expect(back(off, "B", "A", "X").description ?? null).toBeNull();
  });

  it("un filtro che compare due volte nello step va in bypass tutto", () => {
    const c = base([{ type: "Filter", channels: [0], names: ["X", "A", "X"] }]);
    const off = toggle(c, "X");
    expect(bypassState(off, "X")).toBe("bypassed");
    expect(sameConfig(back(off, "X"), c)).toBe(true);
  });

  it("un filtro EQ nuovo non finisce in un pezzo in bypass", () => {
    const c = base([{ type: "Filter", channels: [0], names: ["eq_0_1", "eq_0_2", "eq_0_3"], description: "Camilla Studio EQ", bypassed: null }]);
    const off = toggle(c, "eq_0_3");
    const next = withStudioAppended(off, [0], "eq_0_4");
    const step = next.pipeline!.find((s) => s.type === "Filter" && s.names.includes("eq_0_4")) as FilterStep;
    expect(step.bypassed).toBeFalsy();
    expect(entitySpan(next, 0)).toEqual([0, 1, 2]);
    expect(sameConfig(back(next, "eq_0_3"), { ...c, pipeline: [{ ...(c.pipeline![0] as FilterStep), names: ["eq_0_1", "eq_0_2", "eq_0_3", "eq_0_4"] }] })).toBe(true);
  });

  it("rinominare l'entità divisa la tiene insieme", () => {
    const c = base([{ type: "Filter", channels: [0], names: ["A", "X", "B"], description: "L" }]);
    const renamed = applyEntityEdits(toggle(c, "X"), 0, { name: "Left", channels: [1], bypassed: false });
    expect(entitySpan(renamed, 2)).toEqual([0, 1, 2]);
    const again = back(renamed, "X");
    expect(again.pipeline).toHaveLength(1);
  });

  it("la riga dei tagli non tocca il testo dell'utente né le coppie stereo", () => {
    const c = { ...base([{ type: "Filter", channels: [0], names: ["A", "X", "B"] }]), description: "My room\nstudio-stereo: out 1+2" };
    const off = toggle(c, "X");
    expect(off.description).toContain("My room");
    expect(off.description).toContain("studio-stereo: out 1+2");
    expect(off.description).toContain("studio-split:");
    expect(back(off, "X").description).toBe("My room\nstudio-stereo: out 1+2");
  });
});

// Issue #15: un'entità con filtri in bypass resta un solo blocco nel grafo.
describe("gruppo del grafo con filtri in bypass", () => {
  const bell = (freq: number) => ({ type: "Biquad", description: null, parameters: { type: "Peaking", freq, gain: -3, q: 2 } });
  const names = ["pa_1", "pa_2", "pa_3", "pa_4", "pa_5", "pa_6", "pa_7"];
  const entityConfig = (): CamillaConfig => {
    const c = demo();
    c.filters = Object.fromEntries(names.map((n, i) => [n, bell(100 * (i + 1))])) as CamillaConfig["filters"];
    c.pipeline = [
      c.pipeline!.find((s) => s.type === "Mixer")!,
      { type: "Filter", channels: [0, 1], names: [...names], description: "LR", bypassed: false } as FilterStep,
    ];
    return c;
  };
  const off = (c: CamillaConfig, ...which: string[]) => which.reduce((acc, n) => setNodeBypass(acc, n, true)!, c);
  const groupsOf = (c: CamillaConfig) => [...collapseGraph(graphFromConfig(c), c).groups.values()];

  for (const which of [["pa_1"], ["pa_4"], ["pa_1", "pa_3"], ["pa_1", "pa_3", "pa_6"], ["pa_2", "pa_4", "pa_6"]]) {
    it(`bypass di ${which.join(", ")}: un solo gruppo con tutti i filtri, in ordine`, () => {
      const c = off(entityConfig(), ...which);
      expect(which.every((n) => bypassState(c, n) === "bypassed")).toBe(true);
      const groups = groupsOf(c);
      expect(groups).toHaveLength(1);
      expect(groups[0].names).toEqual(names);
      expect(groups[0].bypassedNames).toEqual(which);
      expect(groups[0].bypassed).toBe(false);
      const graph = graphFromConfig(c);
      const frames = entityFrames(graph, collapseGraph(graph, c).graph, c);
      expect(frames).toHaveLength(1);
      expect(frames[0].nodes).toHaveLength(1);
    });
  }

  it("tutti in bypass: il gruppo è in bypass", () => {
    const c = off(entityConfig(), ...names);
    const groups = groupsOf(c);
    expect(groups).toHaveLength(1);
    expect(groups[0].bypassed).toBe(true);
  });

  it("riattivando tutto torna lo step di partenza", () => {
    const start = entityConfig();
    const which = ["pa_1", "pa_3", "pa_6"];
    const back = which.reduce((acc, n) => setNodeBypass(acc, n, false)!, off(start, ...which));
    expect(back.pipeline).toEqual(start.pipeline);
  });

  it("due step distinti con bypass diverso restano due gruppi", () => {
    const c = entityConfig();
    c.pipeline = [
      c.pipeline![0],
      { type: "Filter", channels: [0, 1], names: ["pa_1", "pa_2"], description: null, bypassed: false } as FilterStep,
      { type: "Filter", channels: [0, 1], names: ["pa_3"], description: null, bypassed: true } as FilterStep,
    ];
    expect(groupsOf(c)).toHaveLength(2);
  });
});

describe("vista elenco con filtri in bypass (issue #15)", () => {
  const bell = (freq: number) => ({ type: "Biquad", description: null, parameters: { type: "Peaking", freq, gain: -3, q: 2 } });
  const names = ["pa_1", "pa_2", "pa_3", "pa_4", "pa_5", "pa_6", "pa_7"];
  const entityConfig = (): CamillaConfig => {
    const c = demo();
    c.filters = Object.fromEntries(names.map((n, i) => [n, bell(100 * (i + 1))])) as CamillaConfig["filters"];
    c.pipeline = [
      c.pipeline!.find((s) => s.type === "Mixer")!,
      { type: "Filter", channels: [0, 1], names: [...names], description: "LR", bypassed: false } as FilterStep,
    ];
    return c;
  };
  const off = (c: CamillaConfig, ...which: string[]) => which.reduce((acc, n) => setNodeBypass(acc, n, true)!, c);
  const runs = (c: CamillaConfig) => groupPipeline(c).filter((u) => u.kind === "run");

  it("l'entità divisa resta una sola corsa, con un solo blocco EQ", () => {
    const c = off(entityConfig(), "pa_1", "pa_3", "pa_6");
    const list = runs(c);
    expect(list).toHaveLength(1);
    const run = (list[0] as { run: FilterRun }).run;
    expect(run.mixed).toBe(true);
    expect(run.bypassed).toBe(false);
    expect(run.groups).toHaveLength(1);
    expect(run.groups[0].members.map((m) => m.name)).toEqual(names);
    expect(isSplitEntity(c, run.start, run.end)).toBe(true);
  });

  it("una corsa con pezzi in bypass non si può «unire» (cambierebbe il suono)", () => {
    const c = off(entityConfig(), "pa_3");
    expect(mergeableRuns(c)).toEqual([]);
  });
});

describe("aggiungere, togliere e cambiare canali nei pezzi in bypass (issue #15)", () => {
  const f = { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 100, gain: -3, q: 2 } };
  const base = (pipeline: unknown[]): CamillaConfig =>
    ({
      devices: { samplerate: 48000, chunksize: 1024, playback: { channels: 2 }, capture: { channels: 2 } },
      filters: Object.fromEntries(["a1", "a2", "a3", "b1", "b2", "n"].map((k) => [k, f])),
      pipeline,
    }) as unknown as CamillaConfig;
  const off = (c: CamillaConfig, ...names: string[]) => names.reduce((acc, n) => setNodeBypass(acc, n, true)!, c);
  const on = (c: CamillaConfig, ...names: string[]) => names.reduce((acc, n) => setNodeBypass(acc, n, false)!, c);
  const shape = (c: CamillaConfig) =>
    (c.pipeline ?? []).map((s) => `${(s as FilterStep).names.join(",")}${s.bypassed === true ? "(off)" : ""}@${(s as FilterStep).channels}`);
  const entity = () => base([{ type: "Filter", channels: [0], names: ["a1", "a2", "a3"], description: "L" }]);

  it("un filtro aggiunto in coda a una scheda il cui ultimo filtro è in bypass nasce acceso", () => {
    const c = off(entity(), "a3");
    const run = (groupPipeline(c).find((u) => u.kind === "run") as { run: FilterRun }).run;
    const next = insertIntoStep(c, run.end, "n");
    expect(shape(next)).toEqual(["a1,a2@0", "a3(off)@0", "n@0"]);
    expect(entitySpan(next, 0)).toEqual([0, 1, 2]);
    expect(shape(on(next, "a3"))).toEqual(["a1,a2,a3,n@0"]);
  });

  it("anche dal dialogo EQ del blocco (addFilterToGroup)", () => {
    const c = off(entity(), "a3");
    const run = (groupPipeline(c).find((u) => u.kind === "run") as { run: FilterRun }).run;
    const added = addFilterToGroup(c, run.groups[0], f as never)!;
    expect(shape(added.config)).toEqual(["a1,a2@0", "a3(off)@0", "PEQ_1@0"]);
    expect(shape(on(added.config, "a3"))).toEqual(["a1,a2,a3,PEQ_1@0"]);
  });

  it("un filtro aggiunto in mezzo a un pezzo in bypass lo divide e resta acceso", () => {
    const c = off(entity(), "a2", "a3");
    expect(shape(c)).toEqual(["a1@0", "a2,a3(off)@0"]);
    const next = insertIntoStep(c, 1, "n", 1);
    expect(shape(next)).toEqual(["a1@0", "a2(off)@0", "n@0", "a3(off)@0"]);
    expect(shape(on(next, "a2", "a3"))).toEqual(["a1,a2,n,a3@0"]);
  });

  it("togliere l'unico filtro di un pezzo in bypass non lascia step vuoti", () => {
    const c = off(entity(), "a2");
    const next = removeFromStep(c, 1, "a2");
    expect(shape(next)).toEqual(["a1,a3@0"]);
  });

  it("cambiare i canali di una corsa con un'entità divisa e uno step vicino tiene insieme i pezzi", () => {
    const c = off(
      base([
        { type: "Filter", channels: [0], names: ["a1", "a2", "a3"], description: "L" },
        { type: "Filter", channels: [0], names: ["b1", "b2"], description: "L" },
      ]),
      "a1",
    );
    expect(shape(c)).toEqual(["a1(off)@0", "a2,a3@0", "b1,b2@0"]);
    const moved = setRangeChannels(c, 0, 2, [1]);
    expect(entitySpan(moved, 0)).toEqual([0, 1]);
    expect(shape(on(moved, "a1"))).toEqual(["a1,a2,a3@1", "b1,b2@1"]);
  });
});
