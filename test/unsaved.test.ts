import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it, vi } from "vitest";
import type { CamillaConfig } from "../src/types/camilla.ts";

// lo stato del browser (client.ts legge location) non esiste in Node
vi.stubGlobal("location", { protocol: "http:", host: "127.0.0.1:5010" });
const { comparable, isUnsaved } = await import("../src/state/configFiles.ts");

const file = parse(
  readFileSync(path.join(import.meta.dirname, "fixtures", "sample-config.yml"), "utf8"),
) as CamillaConfig;
const BS = String.fromCharCode(92);

/** Come la config viva: percorsi assoluti con prefisso lungo, null espliciti. */
function live(): CamillaConfig {
  const c = structuredClone(file) as any;
  for (const f of Object.values<any>(c.filters)) {
    if (f.type === "Conv") f.parameters.filename = BS + BS + "?" + BS + "C:" + BS + "x" + BS + "coeffs" + BS + String(f.parameters.filename).split(/[\/]/).pop();
  }
  return c;
}

describe("modifiche non salvate", () => {
  it("percorsi relativi/assoluti, null e titolo non contano", () => {
    const baseline = structuredClone(file) as any;
    for (const f of Object.values<any>(baseline.filters)) {
      if (f.type === "Conv") f.parameters.filename = "../coeffs/" + String(f.parameters.filename).split(/[\/]/).pop();
    }
    baseline.title = "x";
    expect(comparable(live())).toBe(comparable(baseline));
    expect(isUnsaved(live(), baseline, false, null)).toBe(true); // il titolo in bozza/differente conta come meta
    expect(isUnsaved(live(), baseline, false, { title: "x", description: null })).toBe(false);
  });

  it("un parametro cambiato, una bozza di etichette o un titolo nuovo segnalano modifiche", () => {
    const working = live() as any;
    const baseline = live();
    expect(isUnsaved(working, baseline, false, null)).toBe(false);
    expect(isUnsaved(working, baseline, true, null)).toBe(true);
    expect(isUnsaved(working, baseline, false, { title: "nuovo", description: null })).toBe(true);
    working.filters.low_Boost.parameters.gain = 7;
    expect(isUnsaved(working, baseline, false, null)).toBe(true);
  });

  it("senza confronto disponibile non segnala nulla", () => {
    expect(isUnsaved(live(), null, true, null)).toBe(false);
  });
});
