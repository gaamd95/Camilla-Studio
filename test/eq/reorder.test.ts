import { describe, expect, it } from "vitest";
import { canReorder, reorderFilter, slotFromItemId } from "../../src/eq/reorder.ts";
import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "./sampleConfig.ts";

const bell = (freq: number): Filter => ({ type: "Biquad", description: null, parameters: { type: "Peaking", freq, gain: -3, q: 2 } } as Filter);
const fstep = (channels: number[] | null, names: string[], bypassed = false): PipelineStep =>
  ({ type: "Filter", channels, names, description: null, bypassed }) as FilterStep;

function config(): CamillaConfig {
  const c = sampleConfig();
  c.filters = { a: bell(100), b: bell(200), c: bell(300), d: bell(400), m: bell(500) };
  c.pipeline = [fstep([0], ["a", "b", "c"]), fstep([0], ["d"]), fstep([0, 1], ["m"])];
  return c;
}
const names = (c: CamillaConfig) => (c.pipeline ?? []).map((s) => (s as FilterStep).names.join(","));

describe("reorderFilter", () => {
  it("dentro lo stesso step, prima e dopo", () => {
    expect(names(reorderFilter(config(), { step: 0, name: "a" }, { step: 0, name: "c" }, true))).toEqual(["b,c,a", "d", "m"]);
    expect(names(reorderFilter(config(), { step: 0, name: "c" }, { step: 0, name: "a" }, false))).toEqual(["c,a,b", "d", "m"]);
  });

  it("tra step sugli stessi canali; lo step rimasto vuoto sparisce", () => {
    expect(names(reorderFilter(config(), { step: 0, name: "b" }, { step: 1, name: "d" }, false))).toEqual(["a,c", "b,d", "m"]);
    expect(names(reorderFilter(config(), { step: 1, name: "d" }, { step: 0, name: "a" }, false))).toEqual(["d,a,b,c", "m"]);
  });

  it("mai verso step su altri canali (cambierebbe il suono)", () => {
    const c = config();
    expect(canReorder(c, { step: 0, name: "a" }, { step: 2, name: "m" })).toBe(false);
    expect(reorderFilter(c, { step: 0, name: "a" }, { step: 2, name: "m" }, false)).toBe(c);
  });

  it("id della catena", () => {
    expect(slotFromItemId("12:eq_0_1")).toEqual({ step: 12, name: "eq_0_1" });
    expect(slotFromItemId("3:a:b")).toEqual({ step: 3, name: "a:b" });
    expect(slotFromItemId(null)).toBeNull();
  });
});
