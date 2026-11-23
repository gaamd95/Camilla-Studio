import { describe, expect, it } from "vitest";
import {
  deleteUnusedFilters,
  filterInventory,
  filterState,
  moveFilterBetweenSteps,
  stepsAccepting,
  unusedFilters,
} from "../../src/filters/usage.ts";
import { removeFilterFromStep } from "../../src/pipeline/edit.ts";
import { addStudioNode } from "../../src/eq/edit.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const names = (c: CamillaConfig, i: number) => (c.pipeline![i] as FilterStep).names;
const peaking = { type: "Peaking", freq: 1000, gain: 3, q: 1 };

/** Config d'esempio con un filtro orfano e un EQ di Studio in bypass. */
function withOrphanAndParked(): CamillaConfig {
  let c = sampleConfig();
  c = removeFilterFromStep(c, 4, "Aux_delay"); // orfano
  const added = addStudioNode(c, [0], peaking as never);
  // eq_0_1 in bypass come nelle versioni precedenti: definito ma tolto dal suo step
  return { ...added.config, pipeline: added.config.pipeline!.slice(0, -1) };
}

describe("inventario dei filtri", () => {
  it("distingue usati, non usati e EQ di Studio in bypass", () => {
    const c = withOrphanAndParked();
    expect(filterState(c, "Left_fir")).toBe("used");
    expect(filterState(c, "Aux_delay")).toBe("unused");
    expect(filterState(c, "eq_0_1")).toBe("parked");
    expect(unusedFilters(c)).toEqual(["Aux_delay"]);
  });

  it("elenca step e uscite di ogni filtro, in ordine alfabetico", () => {
    const inv = filterInventory(sampleConfig());
    expect(inv.map((f) => f.name)).toEqual([...inv.map((f) => f.name)].sort((a, b) => a.localeCompare(b)));
    const top = inv.find((f) => f.name === "Top_Delay")!;
    expect(top.steps).toEqual([1, 2]);
    expect(top.outputs).toEqual([0, 1]);
    const boost = inv.find((f) => f.name === "low_Boost")!;
    expect(boost.outputs).toEqual([0, 1, 2, 3]);
  });

  it("'elimina i non usati' lascia gli EQ di Studio in bypass", () => {
    const c = withOrphanAndParked();
    const next = deleteUnusedFilters(c);
    expect(next.filters!.Aux_delay).toBeUndefined();
    expect(next.filters!.eq_0_1).toBeDefined();
    expect(next.pipeline).toEqual(c.pipeline);
    expect(deleteUnusedFilters(sampleConfig())).toEqual(sampleConfig());
  });
});

describe("spostare un filtro tra step", () => {
  it("toglie dallo step di partenza e aggiunge in quello di arrivo, in una modifica", () => {
    const c = sampleConfig();
    const next = moveFilterBetweenSteps(c, 4, 3, "Aux_delay");
    expect(names(next, 4)).toEqual(["Aux_gain", "Aux_Fir"]);
    expect(names(next, 3)).toEqual(["Sub_Fir", "Sub_gain", "Aux_delay"]);
    expect(next.filters).toEqual(c.filters);
    expect(names(moveFilterBetweenSteps(c, 4, 3, "Aux_delay", 0), 3)[0]).toBe("Aux_delay");
  });

  it("non fa nulla se non è possibile", () => {
    const c = sampleConfig();
    expect(moveFilterBetweenSteps(c, 1, 2, "Top_Delay")).toBe(c); // già nello step di arrivo
    expect(moveFilterBetweenSteps(c, 3, 2, "Top_Delay")).toBe(c); // non nello step di partenza
    expect(moveFilterBetweenSteps(c, 0, 2, "Left_fir")).toBe(c); // step 0 è un mixer
    expect(moveFilterBetweenSteps(c, 1, 1, "Left_fir")).toBe(c);
  });

  it("step che possono accogliere il filtro", () => {
    expect(stepsAccepting(sampleConfig(), "Top_Delay")).toEqual([3, 4, 5, 6]);
  });
});
