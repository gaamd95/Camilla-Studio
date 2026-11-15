import { describe, expect, it } from "vitest";
import { SYSTEM_TAB_KEY, readSystemTab, scalePreview, writeSystemTab } from "../src/views/system/tabs.ts";

const store = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[SYSTEM_TAB_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe("sotto-scheda Sistema", () => {
  it("default Stato se manca o non è valida", () => {
    expect(readSystemTab(store())).toBe("stato");
    expect(readSystemTab(store("boh"))).toBe("stato");
    expect(readSystemTab(null)).toBe("stato");
  });
  it("scrive e rilegge", () => {
    const s = store();
    writeSystemTab("volume", s);
    expect(readSystemTab(s)).toBe("volume");
  });
  it("non lancia se lo storage è rotto", () => {
    const broken = {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
    };
    expect(readSystemTab(broken)).toBe("stato");
    expect(() => writeSystemTab("avvio", broken)).not.toThrow();
  });
  it("anteprima della scala", () => {
    const p = scalePreview(-60, -10);
    expect(p.map((r) => r.db)).toEqual([null, -47.5, -35, -22.5, -10]);
  });
});
