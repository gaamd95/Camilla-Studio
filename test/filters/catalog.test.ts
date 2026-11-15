import { describe, expect, it } from "vitest";
import { validateBiquad } from "../../src/eq/biquad.ts";
import type { BiquadParameters } from "../../src/eq/biquad.ts";
import { validateBiquadCombo } from "../../src/eq/biquadcombo.ts";
import type { BiquadComboParameters } from "../../src/eq/biquadcombo.ts";
import {
  BIQUAD_LABELS,
  COMBO_LABELS,
  PALETTE,
  biquadDefaults,
  comboDefaults,
  convDefaults,
  fieldsFor,
  glyphFor,
  typeLabel,
} from "../../src/filters/catalog.ts";

const RATES = [44100, 48000, 192000];

describe("catalogo dei filtri", () => {
  it("gli id della palette sono unici e ogni voce ha etichetta e gruppo", () => {
    const ids = PALETTE.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of PALETTE) {
      expect(e.label).not.toBe("");
      expect(e.group).not.toBe("");
    }
  });

  it("ogni default Biquad e BiquadCombo della palette supera la validazione", () => {
    for (const entry of PALETTE) {
      if (entry.create.target !== "filter") continue;
      for (const fs of RATES) {
        if (entry.create.type === "Biquad") {
          expect(validateBiquad(fs, entry.create.parameters as unknown as BiquadParameters), entry.id).toBeNull();
        } else if (entry.create.type === "BiquadCombo") {
          expect(validateBiquadCombo(fs, entry.create.parameters as unknown as BiquadComboParameters), entry.id).toBeNull();
        }
      }
    }
  });

  it("i default di ogni sottotipo di Biquad e BiquadCombo sono validi", () => {
    for (const sub of Object.keys(BIQUAD_LABELS)) {
      const parameters = biquadDefaults(sub);
      expect(parameters.type).toBe(sub);
      for (const fs of RATES) expect(validateBiquad(fs, parameters as unknown as BiquadParameters), sub).toBeNull();
    }
    for (const sub of Object.keys(COMBO_LABELS)) {
      const parameters = comboDefaults(sub);
      expect(parameters.type).toBe(sub);
      for (const fs of RATES) expect(validateBiquadCombo(fs, parameters as unknown as BiquadComboParameters), sub).toBeNull();
    }
  });

  it("i campi del form coprono i parametri di default (tranne il tipo)", () => {
    const check = (type: string, parameters: Record<string, unknown>, id: string) => {
      const keys = new Set(
        fieldsFor(type, parameters).flatMap((f) => ("kind" in f && f.kind === "alt" ? f.choices.map((c) => c.key) : [f.key])),
      );
      for (const k of Object.keys(parameters)) if (k !== "type") expect(keys.has(k), `${id}: ${k}`).toBe(true);
    };
    for (const entry of PALETTE) {
      if (entry.create.target === "mixer") continue;
      check(entry.create.type, entry.create.parameters, entry.id);
    }
    for (const sub of Object.keys(BIQUAD_LABELS)) check("Biquad", biquadDefaults(sub), sub);
    for (const sub of ["Wav", "Raw", "Values", "Dummy"]) check("Conv", convDefaults(sub), sub);
  });

  it("etichette e icone per i tipi principali", () => {
    expect(typeLabel("Biquad", { type: "Highpass" })).toBe("Passa-alto");
    expect(typeLabel("Delay")).toBe("Ritardo");
    expect(glyphFor("Biquad", { type: "Lowshelf" })).toBe("lowshelf");
    expect(glyphFor("BiquadCombo", { type: "ButterworthLowpass" })).toBe("lowpass");
  });
});
