import { describe, expect, it } from "vitest";
import { formatGain, gainBrightness, gainFraction, patchCells } from "../../src/mixer/patch.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

describe("patchCells", () => {
  const cells = patchCells(sampleConfig().mixers!.Mixer);
  it("ha forma uscite x ingressi", () => {
    expect(cells).toHaveLength(4);
    expect(cells.every((r) => r.length === 2)).toBe(true);
  });
  it("Out1<-In1 e Out2<-In2 a 0 dB", () => {
    expect(cells[0][0]).toMatchObject({ connected: true, db: 0 });
    expect(cells[0][1].connected).toBe(false);
    expect(cells[1][1]).toMatchObject({ connected: true, db: 0 });
    expect(cells[1][0].connected).toBe(false);
  });
  it("Out3 e Out4 sommano In1+In2 a -3 dB", () => {
    for (const d of [2, 3]) for (const c of [0, 1]) expect(cells[d][c]).toMatchObject({ connected: true, db: -3 });
  });
});

describe("mappatura visiva", () => {
  it("frazione sulla scala -60..+12", () => {
    expect(gainFraction(-60)).toBe(0);
    expect(gainFraction(12)).toBe(1);
    expect(gainFraction(-Infinity)).toBe(0);
    expect(gainFraction(0)).toBeCloseTo(60 / 72);
  });
  it("luminosita piena da 0 dB in su", () => {
    expect(gainBrightness(0)).toBe(1);
    expect(gainBrightness(6)).toBe(1);
    expect(gainBrightness(-60)).toBeCloseTo(0.3);
    expect(gainBrightness(-3)).toBeLessThan(1);
  });
  it("formatta il guadagno", () => {
    expect(formatGain(0)).toBe("0");
    expect(formatGain(-3)).toBe("−3");
    expect(formatGain(-3.54)).toBe("−3.5");
    expect(formatGain(2)).toBe("+2");
    expect(formatGain(-Infinity)).toBe("−∞");
  });
});
