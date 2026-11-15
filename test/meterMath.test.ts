import { describe, expect, it } from "vitest";
import { PeakHold, channelLabel, dbToFraction, formatDb } from "../src/lib/meterMath.ts";

describe("dbToFraction", () => {
  it("mappa -100…0 dB su 0…1", () => {
    expect(dbToFraction(0)).toBe(1);
    expect(dbToFraction(-50)).toBe(0.5);
    expect(dbToFraction(-100)).toBe(0);
  });

  it("satura fuori scala, silenzio compreso", () => {
    expect(dbToFraction(3)).toBe(1);
    expect(dbToFraction(-1000)).toBe(0);
    expect(dbToFraction(-Infinity)).toBe(0);
    expect(dbToFraction(NaN)).toBe(0);
  });
});

describe("formatDb", () => {
  it("mostra il silenzio di CamillaDSP (-1000) come -∞", () => {
    expect(formatDb(-1000)).toBe("-∞");
    expect(formatDb(-Infinity)).toBe("-∞");
    expect(formatDb(-46.9)).toBe("-46.9");
    expect(formatDb(0)).toBe("0.0");
  });
});

describe("PeakHold", () => {
  it("tiene il massimo, poi scende alla velocità indicata", () => {
    const hold = new PeakHold(1000, 20);
    expect(hold.update(-10, 0)).toBe(-10);
    expect(hold.update(-40, 500)).toBe(-10);
    expect(hold.update(-40, 1000)).toBe(-10);
    // 500 ms oltre la tenuta a 20 dB/s
    expect(hold.update(-40, 1500)).toBeCloseTo(-20);
    expect(hold.update(-40, 2000)).toBeCloseTo(-30);
    // non scende sotto il livello attuale
    expect(hold.update(-40, 5000)).toBe(-40);
  });

  it("un picco più alto fa ripartire la tenuta", () => {
    const hold = new PeakHold(1000, 20);
    hold.update(-10, 0);
    expect(hold.update(-5, 900)).toBe(-5);
    expect(hold.update(-50, 1800)).toBe(-5);
  });
});

describe("channelLabel", () => {
  it("usa l'etichetta della config o un nome generico", () => {
    expect(channelLabel(["Left", null, ""], 0, "Out")).toBe("Left");
    expect(channelLabel(["Left", null, ""], 1, "Out")).toBe("Out 2");
    expect(channelLabel(["Left", null, ""], 2, "Out")).toBe("Out 3");
    expect(channelLabel(null, 3, "In")).toBe("In 4");
  });
});
