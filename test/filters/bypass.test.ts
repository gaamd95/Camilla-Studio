import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { bypassState, parkedStudioFilters, setNodeBypass } from "../../src/eq/edit.ts";
import { isParked, parkFilter, parkedInStep, readMarker, unparkFilter } from "../../src/filters/bypass.ts";
import { deleteUnusedFilters, filterState } from "../../src/filters/usage.ts";
import { processingPerChannel } from "../../src/pipeline/entities.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const demo = (): CamillaConfig => YAML.parse(readFileSync(path.join(ROOT, "scripts/demo/demo.yml"), "utf8")) as CamillaConfig;
const names = (c: CamillaConfig, i: number) => (c.pipeline![i] as FilterStep).names;

describe("bypass di un filtro dentro un'entità", () => {
  it("spento: tolto dallo step, promemoria nella description, il resto dell'entità invariato", () => {
    const c = demo();
    const off = parkFilter(c, "R_PEQ_1")!;
    expect(names(off, 6)).toEqual(["R_HP", "R_Shelf", "R_Delay"]);
    expect((off.pipeline![6] as FilterStep).description).toBe("Front R");
    expect(isParked(off, "R_PEQ_1")).toBe(true);
    expect(readMarker(off.filters!.R_PEQ_1)).toMatchObject({ outputs: [1], locations: [{ entity: "Front R", before: "R_HP", after: "R_Shelf" }] });
    expect(filterState(off, "R_PEQ_1")).toBe("parked");
    // il canale 1 non passa più dal filtro, gli altri non cambiano
    const before = processingPerChannel(c, 4);
    const after = processingPerChannel(off, 4);
    expect(after[1]).toEqual(before[1].filter((n) => n !== "R_PEQ_1"));
    expect(after[2]).toEqual(before[2]);
  });

  it("riacceso: la config torna identica a prima", () => {
    const c = demo();
    expect(unparkFilter(parkFilter(c, "R_PEQ_1")!, "R_PEQ_1")).toEqual(c);
    expect(unparkFilter(parkFilter(c, "Sub_PEQ_2")!, "Sub_PEQ_2")).toEqual(c); // ultimo dello step
    expect(unparkFilter(parkFilter(c, "R_HP")!, "R_HP")).toEqual(c); // primo dello step
  });

  it("la description originale del filtro torna com'era", () => {
    const c = demo();
    c.filters!.R_PEQ_1.description = "nota mia";
    const back = unparkFilter(parkFilter(c, "R_PEQ_1")!, "R_PEQ_1")!;
    expect(back.filters!.R_PEQ_1.description).toBe("nota mia");
  });

  it("filtro condiviso da due entità: spento in entrambe, riacceso in entrambe", () => {
    const c = demo();
    (c.pipeline![8] as FilterStep).names.push("Sub_PEQ_1");
    const off = parkFilter(c, "Sub_PEQ_1")!;
    expect(names(off, 7)).not.toContain("Sub_PEQ_1");
    expect(names(off, 8)).toEqual(["Aux_FIR", "Aux_Gain"]);
    expect(readMarker(off.filters!.Sub_PEQ_1)!.outputs).toEqual([2, 3]);
    expect(unparkFilter(off, "Sub_PEQ_1")).toEqual(c);
  });

  it("se nel frattempo l'entità è cambiata, torna dopo il filtro che lo precedeva", () => {
    const c = demo();
    let off = parkFilter(c, "R_PEQ_1")!;
    (off.pipeline![6] as FilterStep).names = ["R_HP", "R_Delay", "R_Shelf"]; // riordinata
    off = unparkFilter(off, "R_PEQ_1")!;
    expect(names(off, 6)).toEqual(["R_HP", "R_PEQ_1", "R_Delay", "R_Shelf"]);
  });

  it("uno step che resta vuoto sparisce e viene ricreato al suo posto", () => {
    const c = demo();
    const a = parkFilter(c, "Aux_FIR")!;
    const b = parkFilter(a, "Aux_Gain")!;
    expect(b.pipeline).toHaveLength(c.pipeline!.length - 1);
    const back = unparkFilter(unparkFilter(b, "Aux_Gain")!, "Aux_FIR")!;
    expect(back.pipeline![8]).toMatchObject({ type: "Filter", channels: [3], names: ["Aux_FIR", "Aux_Gain"], description: "Aux" });
  });

  it("parkedInStep: i filtri spenti di una scheda", () => {
    const off = parkFilter(demo(), "R_PEQ_1")!;
    expect(parkedInStep(off, 6)).toEqual(["R_PEQ_1"]);
    expect(parkedInStep(off, 7)).toEqual([]);
  });

  it("i filtri spenti non contano tra i «non usati» da eliminare", () => {
    const off = parkFilter(demo(), "R_PEQ_1")!;
    expect(deleteUnusedFilters(off).filters!.R_PEQ_1).toBeDefined();
  });
});

describe("bypass dalla pagina EQ (setNodeBypass)", () => {
  it("un filtro di un'entità va in bypass restando nella pipeline, e si riattiva (issue #11)", () => {
    const c = demo();
    expect(bypassState(c, "R_PEQ_1")).toBe("active");
    const off = setNodeBypass(c, "R_PEQ_1", true)!;
    expect(bypassState(off, "R_PEQ_1")).toBe("bypassed");
    expect(off.pipeline!.some((s) => s.type === "Filter" && s.names.length === 1 && s.names[0] === "R_PEQ_1" && s.bypassed === true)).toBe(true);
    expect(isParked(off, "R_PEQ_1")).toBe(false);
    expect(parkedStudioFilters(off, 1)).not.toContain("R_PEQ_1");
    expect(setNodeBypass(off, "R_PEQ_1", false)).toEqual(c);
  });

  it("un filtro da solo nel suo step usa ancora il bypass dello step", () => {
    const c = demo();
    const off = setNodeBypass(c, "L_PEQ_1", true)!;
    expect(off.pipeline![2]).toMatchObject({ names: ["L_PEQ_1"], bypassed: true });
  });
});
