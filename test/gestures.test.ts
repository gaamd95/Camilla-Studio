import { describe, expect, it } from "vitest";
import { classifyRelease, createTapTracker, dist, isDoubleTap, midpoint, pinchStart, pinchView, tapEmpty, tapPort } from "../src/lib/gestures.ts";

describe("pinch", () => {
  const view = { x: 10, y: 20, k: 1 };
  it("raddoppiare la distanza raddoppia lo zoom attorno al baricentro", () => {
    const s = pinchStart({ x: 100, y: 100 }, { x: 200, y: 100 }, view);
    const v = pinchView(s, { x: 50, y: 100 }, { x: 250, y: 100 }, 0.25, 2);
    expect(v.k).toBe(2);
    // il punto sotto il baricentro resta fermo (150,100)
    const wx = (150 - view.x) / view.k;
    expect(v.x + wx * v.k).toBeCloseTo(150);
  });
  it("traslando il baricentro si fa pan", () => {
    const s = pinchStart({ x: 100, y: 100 }, { x: 200, y: 100 }, view);
    const v = pinchView(s, { x: 130, y: 120 }, { x: 230, y: 120 }, 0.25, 2);
    expect(v.k).toBe(1);
    expect(v.x).toBeCloseTo(40);
    expect(v.y).toBeCloseTo(40);
  });
  it("rispetta i limiti di zoom", () => {
    const s = pinchStart({ x: 0, y: 0 }, { x: 100, y: 0 }, view);
    expect(pinchView(s, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0.25, 2).k).toBe(2);
    expect(pinchView(s, { x: 0, y: 0 }, { x: 1, y: 0 }, 0.25, 2).k).toBe(0.25);
  });
  it("distanza e punto medio", () => {
    expect(dist({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 0, y: 0 }, { x: 4, y: 2 })).toEqual({ x: 2, y: 1 });
  });
});

describe("classificazione", () => {
  const d = { t: 0, x: 0, y: 0 };
  it("tap breve fermo", () => expect(classifyRelease(d, { t: 150, x: 2, y: 1 })).toBe("tap"));
  it("pressione lunga ferma", () => expect(classifyRelease(d, { t: 600, x: 2, y: 1 })).toBe("long"));
  it("movimento oltre soglia = trascinamento", () => expect(classifyRelease(d, { t: 100, x: 20, y: 0 })).toBe("drag"));
  it("doppio tap", () => {
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, { t: 200, x: 10, y: 5 })).toBe(true);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, { t: 600, x: 0, y: 0 })).toBe(false);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, { t: 100, x: 100, y: 0 })).toBe(false);
    expect(isDoubleTap(null, d)).toBe(false);
  });
  it("tracker: il terzo tap non è un doppio tap", () => {
    const t = createTapTracker();
    expect(t.tap({ t: 0, x: 0, y: 0 })).toBe(false);
    expect(t.tap({ t: 100, x: 0, y: 0 })).toBe(true);
    expect(t.tap({ t: 200, x: 0, y: 0 })).toBe(false);
  });
});

describe("collegamento a tocchi", () => {
  const out1 = { node: "a", port: 0, side: "out" as const };
  const in1 = { node: "b", port: 1, side: "in" as const };
  it("prima porta: diventa in attesa", () => expect(tapPort(null, out1)).toEqual({ next: out1 }));
  it("uscita poi ingresso: collega", () => {
    expect(tapPort(out1, in1)).toEqual({ next: null, connect: { from: { node: "a", port: 0 }, to: { node: "b", port: 1 } } });
  });
  it("ingresso poi uscita: collega nel verso giusto", () => {
    expect(tapPort(in1, out1).connect).toEqual({ from: { node: "a", port: 0 }, to: { node: "b", port: 1 } });
  });
  it("stessa porta: annulla", () => expect(tapPort(out1, out1)).toEqual({ next: null }));
  it("stesso lato: sostituisce", () => {
    const out2 = { node: "c", port: 0, side: "out" as const };
    expect(tapPort(out1, out2)).toEqual({ next: out2 });
  });
  it("stesso nodo: sostituisce", () => {
    const inSame = { node: "a", port: 0, side: "in" as const };
    expect(tapPort(out1, inSame)).toEqual({ next: inSame });
  });
  it("tap sul vuoto annulla", () => expect(tapEmpty(out1)).toBeNull());
});
