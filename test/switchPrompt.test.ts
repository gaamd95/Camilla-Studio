import { describe, expect, it } from "vitest";
import { switchPrompt } from "../src/state/switchPrompt.ts";

describe("switchPrompt", () => {
  it("avvisa dello stacco audio", () => {
    const p = switchPrompt("a.yml", false);
    expect(p.title).toBe("Caricare a.yml in CamillaDSP?");
    expect(p.body).toBe("L'audio può avere un breve stacco.");
  });
  it("avvisa delle modifiche non salvate", () => {
    expect(switchPrompt("a.yml", true).body).toContain("Le modifiche non salvate andranno perse");
  });
});
