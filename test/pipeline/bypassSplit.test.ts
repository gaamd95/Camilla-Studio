// Issue #11: il bypass di un filtro dentro un'entità divide lo step, non lo scollega.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { setNodeBypass } from "../../src/eq/edit.ts";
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
