import { describe, expect, it } from "vitest";
import {
  addFilterToGroup,
  crossoverFreqs,
  deleteRange,
  filterCategory,
  groupMagnitudeDb,
  groupPipeline,
  moveRange,
  setRangeBypass,
  setRangeChannels,
} from "../../src/pipeline/groups.ts";
import type { FilterRun, PipelineUnit } from "../../src/pipeline/groups.ts";
import type { CamillaConfig, Filter, FilterStep, PipelineStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const bell = (freq: number): Filter => ({ type: "Biquad", description: null, parameters: { type: "Peaking", freq, gain: -3, q: 2 } } as Filter);
const hp = (freq: number): Filter => ({ type: "BiquadCombo", description: null, parameters: { type: "LinkwitzRileyHighpass", freq, order: 4 } } as Filter);
const delay = (ms: number): Filter => ({ type: "Delay", description: null, parameters: { delay: ms, unit: "ms", subsample: false } } as Filter);
const fstep = (channels: number[] | null, names: string[], bypassed = false): PipelineStep =>
  ({ type: "Filter", channels, names, description: null, bypassed }) as FilterStep;

/** Come lo screenshot della issue: step 1..6 su Out 3+4 con campane, poi uno su Out 2. */
function issueConfig(): CamillaConfig {
  const c = sampleConfig();
  c.filters = {
    xo: hp(80),
    d3: delay(2.4),
    b1: bell(40), b2: bell(80), b3: bell(160), b4: bell(320), b5: bell(640), eq: bell(1000),
    e2: bell(50),
  };
  c.pipeline = [
    { type: "Mixer", name: "Mixer", description: null, bypassed: null },
    fstep([2, 3], ["xo", "d3"]),
    fstep([2, 3], ["b1"]),
    fstep([3, 2], ["b2", "b3"]),
    fstep([2, 3], ["b4"]),
    fstep([2, 3], ["b5", "eq"]),
    fstep([1], ["e2"]),
    fstep([2], ["b1"]),
  ];
  return c;
}

const runs = (units: PipelineUnit[]): FilterRun[] => units.flatMap((u) => (u.kind === "run" ? [u.run] : []));
const names = (run: FilterRun) => run.groups.map((g) => `${g.category}:${g.members.map((m) => m.name).join("+")}`);

describe("categorie", () => {
  it("crossover, eq, delay/gain, fir, altro", () => {
    expect(filterCategory(hp(80))).toBe("crossover");
    expect(filterCategory({ type: "Biquad", description: null, parameters: { type: "LowpassFO", freq: 80 } } as Filter)).toBe("crossover");
    expect(filterCategory(bell(100))).toBe("eq");
    expect(filterCategory({ type: "BiquadCombo", description: null, parameters: { type: "Tilt", gain: 1 } } as Filter)).toBe("eq");
    expect(filterCategory(delay(1))).toBe("dyn");
    expect(filterCategory(sampleConfig().filters!.Left_gain)).toBe("dyn");
    expect(filterCategory(sampleConfig().filters!.Left_fir)).toBe("fir");
    expect(filterCategory(undefined)).toBe("other");
  });
});

describe("groupPipeline", () => {
  it("unisce solo step consecutivi con lo stesso insieme esatto di canali", () => {
    const units = groupPipeline(issueConfig());
    expect(units[0]).toEqual({ kind: "step", index: 0 });
    const [main, out2, out3] = runs(units);
    expect(main).toMatchObject({ start: 1, end: 5, channels: [2, 3] });
    expect(names(main)).toEqual(["crossover:xo", "dyn:d3", "eq:b1+b2+b3+b4+b5+eq"]);
    expect(out2).toMatchObject({ start: 6, end: 6, channels: [1] });
    // stesso filtro su [2]: mai unito con lo step su [2, 3]
    expect(out3).toMatchObject({ start: 7, end: 7, channels: [2] });
  });

  it("step in bypass non si uniscono a quelli attivi", () => {
    const c = issueConfig();
    (c.pipeline![3] as FilterStep).bypassed = true;
    expect(runs(groupPipeline(c)).map((r) => [r.start, r.end])).toEqual([[1, 2], [3, 3], [4, 5], [6, 6], [7, 7]]);
  });

  it("un filtro separato fa gruppo da solo e spezza il gruppo", () => {
    const [main] = runs(groupPipeline(issueConfig(), new Set(["b3"])));
    expect(names(main)).toEqual(["crossover:xo", "dyn:d3", "eq:b1+b2", "eq:b3", "eq:b4+b5+eq"]);
  });

  it("posizioni reali nello step", () => {
    const [main] = runs(groupPipeline(issueConfig()));
    expect(main.groups[2].members.find((m) => m.name === "b3")).toEqual({ step: 3, position: 1, name: "b3" });
  });
});

describe("modifiche a una corsa", () => {
  it("canali e bypass per tutti gli step, in una config", () => {
    const c = issueConfig();
    const ch = setRangeChannels(c, 1, 5, [3]);
    expect(ch.pipeline!.slice(1, 6).every((s) => JSON.stringify((s as FilterStep).channels) === "[3]")).toBe(true);
    expect(ch.pipeline![6]).toEqual(c.pipeline![6]);
    expect(setRangeChannels(c, 1, 5, [])).toBe(c);
    const by = setRangeBypass(c, 1, 5, true);
    expect(runs(groupPipeline(by))[0]).toMatchObject({ start: 1, end: 5, bypassed: true });
  });

  it("elimina e sposta un intervallo di step", () => {
    const c = issueConfig();
    expect(deleteRange(c, 1, 5).pipeline!.length).toBe(3);
    const moved = moveRange(c, 6, 7, 1); // i due step finali prima del blocco principale
    expect((moved.pipeline![1] as FilterStep).names).toEqual(["e2"]);
    expect((moved.pipeline![2] as FilterStep).names).toEqual(["b1"]);
    expect((moved.pipeline![3] as FilterStep).names).toEqual(["xo", "d3"]);
    const back = moveRange(moved, 1, 2, 8);
    expect(back.pipeline).toEqual(c.pipeline);
    expect(moveRange(c, 1, 5, 3)).toBe(c);
  });
});

describe("filtro nuovo nel gruppo", () => {
  it("va subito dopo l'ultimo filtro del gruppo, con un nome non di Studio", () => {
    const c = issueConfig();
    const group = runs(groupPipeline(c))[0].groups[2];
    const r = addFilterToGroup(c, group, bell(2000))!;
    expect(r.name).toBe("PEQ_1");
    expect((r.config.pipeline![5] as FilterStep).names).toEqual(["b5", "eq", "PEQ_1"]);
    const again = addFilterToGroup(r.config, runs(groupPipeline(r.config))[0].groups[2], bell(3000))!;
    expect(again.name).toBe("PEQ_2");
  });
});

describe("anteprima", () => {
  it("risposta combinata dei soli filtri EQ", () => {
    const c = issueConfig();
    const freqs = [40, 1000, 10000];
    const db = groupMagnitudeDb(c, ["b1", "d3"], freqs)!;
    expect(db[0]).toBeCloseTo(-3, 1);
    expect(Math.abs(db[2])).toBeLessThan(0.1);
    expect(groupMagnitudeDb(c, ["d3"], freqs)).toBeNull();
    expect(crossoverFreqs(c, ["xo", "b1"])).toEqual([80]);
  });
});

describe("crossover ed EQ nello stesso blocco", () => {
  it("un passa-alto seguito da campane forma un solo blocco EQ", () => {
    const c = issueConfig();
    c.pipeline = [
      { type: "Mixer", name: "Mixer", description: null, bypassed: null },
      fstep([2, 3], ["xo"]),
      fstep([2, 3], ["b1", "b2"]),
      fstep([2, 3], ["d3"]),
    ];
    const [run] = runs(groupPipeline(c));
    expect(names(run)).toEqual(["eq:xo+b1+b2", "dyn:d3"]);
  });

  it("solo crossover: il blocco resta Crossover", () => {
    const c = issueConfig();
    c.filters!.lp = { type: "BiquadCombo", description: null, parameters: { type: "LinkwitzRileyLowpass", freq: 2000, order: 4 } } as Filter;
    c.pipeline = [fstep([2, 3], ["xo", "lp"])];
    expect(names(runs(groupPipeline(c))[0])).toEqual(["crossover:xo+lp"]);
  });
});
