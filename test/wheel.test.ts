import { describe, expect, it } from "vitest";
import { createWheelClassifier, wheelDeltaY } from "../src/lib/wheel.ts";

const ev = (over: Partial<{ deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; timeStamp: number; wheelDeltaY: number }>) => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  timeStamp: 0,
  ...over,
});

describe("rotella o trackpad", () => {
  it("scatti grandi e verticali: rotella del mouse", () => {
    const kind = createWheelClassifier();
    expect(kind(ev({ deltaY: 100, timeStamp: 0 }))).toBe("mouse");
    expect(kind(ev({ deltaY: -120, timeStamp: 1000 }))).toBe("mouse");
  });

  it("scorrimento a righe: rotella del mouse", () => {
    expect(createWheelClassifier()(ev({ deltaY: 3, deltaMode: 1 }))).toBe("mouse");
  });

  it("scorrimenti fini o orizzontali: trackpad", () => {
    const kind = createWheelClassifier();
    expect(kind(ev({ deltaY: 4, timeStamp: 0 }))).toBe("trackpad");
    expect(kind(ev({ deltaX: 12, deltaY: 60, timeStamp: 1000 }))).toBe("trackpad");
    expect(kind(ev({ deltaY: 3.5, timeStamp: 2000 }))).toBe("trackpad");
  });

  it("lo slancio finale di un gesto da trackpad resta trackpad", () => {
    const kind = createWheelClassifier();
    expect(kind(ev({ deltaY: 6, timeStamp: 0 }))).toBe("trackpad");
    expect(kind(ev({ deltaY: 80, timeStamp: 16 }))).toBe("trackpad");
    expect(kind(ev({ deltaY: 120, timeStamp: 32 }))).toBe("trackpad");
    // dopo una pausa è un gesto nuovo
    expect(kind(ev({ deltaY: 100, timeStamp: 1000 }))).toBe("mouse");
  });

  it("con lo zoom del browser gli scatti della rotella non sono interi ma restano rotella", () => {
    const kind = createWheelClassifier();
    expect(kind(ev({ deltaY: 111.11, timeStamp: 0 }))).toBe("mouse");
    expect(kind(ev({ deltaY: 4.5, wheelDeltaY: -120, timeStamp: 1000 }))).toBe("mouse");
  });

  it("Maiusc + rotella (arriva come orizzontale) resta rotella", () => {
    const kind = createWheelClassifier();
    const e = ev({ deltaX: 100, deltaY: 0, shiftKey: true, timeStamp: 0 });
    expect(kind(e)).toBe("mouse");
    expect(wheelDeltaY(e)).toBe(100);
    // con Maiusc ma senza conversione (deltaY presente) non cambia nulla
    expect(wheelDeltaY(ev({ deltaY: -100, shiftKey: true }))).toBe(-100);
  });

  it("pizzico (ctrlKey) o Cmd + rotella: zoom", () => {
    const kind = createWheelClassifier();
    expect(kind(ev({ deltaY: 2, ctrlKey: true }))).toBe("zoom");
    expect(kind(ev({ deltaY: 100, metaKey: true, timeStamp: 1000 }))).toBe("zoom");
  });
});
