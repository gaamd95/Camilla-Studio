import { describe, expect, it } from "vitest";
import { START_VIEW_KEY, readStartView, writeStartView } from "../src/state/startView.ts";

const store = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[START_VIEW_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe("pagina iniziale", () => {
  it("default Canali se manca o non è valida", () => {
    expect(readStartView(store())).toBe("channels");
    expect(readStartView(store("boh"))).toBe("channels");
    expect(readStartView(null)).toBe("channels");
  });
  it("legge e scrive una vista valida", () => {
    const s = store();
    writeStartView("pipeline", s);
    expect(readStartView(s)).toBe("pipeline");
  });
  it("tollera uno storage che lancia", () => {
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
    expect(readStartView(bad)).toBe("channels");
    expect(() => writeStartView("eq", bad)).not.toThrow();
  });
});
