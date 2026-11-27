// Issue #11: il bypass di un filtro dentro un'entità divide lo step, non lo scollega.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { bypassState, sameConfig, setNodeBypass, withStudioAppended } from "../../src/eq/edit.ts";
import { compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import { collapseGraph, entityFrames } from "../../src/graph/groups.ts";

import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";
import { applyEntityEdits, deleteEntity, entitySpan } from "../../src/pipeline/entities.ts";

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
