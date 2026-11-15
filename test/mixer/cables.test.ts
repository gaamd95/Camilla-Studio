import { describe, expect, it } from "vitest";
import { CABLE_OPTS, activeCables, badgeSeparation, cableLayout, cableList, hitOutput } from "../../src/mixer/cables.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const mixer = () => sampleConfig().mixers!.Mixer!;

describe("cavi mixer", () => {
  it("elenca i 6 cavi con guadagni e flag", () => {
    const list = cableList(mixer());
    expect(list).toHaveLength(6);
    const c = list.find((x) => x.dest === 3 && x.channel === 1)!;
    expect(c.db).toBeCloseTo(-3);
    expect(c.muted).toBe(false);
    expect(list.find((x) => x.dest === 0)!.db).toBeCloseTo(0);
  });

  it("posiziona i nodi su due colonne e alza l'altezza con i canali", () => {
    const l = cableLayout(mixer());
    expect(l.inputs).toHaveLength(2);
    expect(l.outputs).toHaveLength(4);
    expect(l.inputs[0]!.x).toBe(0);
    expect(l.outputs[0]!.x).toBe(l.width - CABLE_OPTS.nodeW);
    expect(l.height).toBeGreaterThanOrEqual(4 * CABLE_OPTS.nodeH);
    const big = { ...mixer(), channels: { in: 8, out: 8 }, mapping: [] };
    expect(cableLayout(big).height).toBeGreaterThan(l.height);
  });

  it("i badge non si sovrappongono", () => {
    const l = cableLayout(mixer());
    for (let i = 0; i < l.cables.length; i++) {
      for (let j = i + 1; j < l.cables.length; j++) {
        expect(badgeSeparation(l.cables[i]!.badge, l.cables[j]!.badge, CABLE_OPTS)).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("l'hover filtra solo i cavi del nodo", () => {
    const { cables } = cableLayout(mixer());
    expect(activeCables(cables, null)).toHaveLength(6);
    expect(activeCables(cables, { side: "in", index: 0 })).toHaveLength(3);
    expect(activeCables(cables, { side: "out", index: 3 })).toHaveLength(2);
    expect(activeCables(cables, { side: "out", index: 3 }).every((c) => c.dest === 3)).toBe(true);
  });

  it("hitOutput trova l'uscita sotto il puntatore", () => {
    const l = cableLayout(mixer());
    const o = l.outputs[2]!;
    expect(hitOutput(l, { x: o.x + 10, y: o.y + 5 })).toBe(2);
    expect(hitOutput(l, { x: 5, y: o.y })).toBe(-1);
  });
});
