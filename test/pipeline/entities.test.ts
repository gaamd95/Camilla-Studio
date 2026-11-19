import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  canMergeSteps,
  entityCategory,
  entityGroups,
  mergeAllRuns,
  mergeSteps,
  mergeableRuns,
  processingPerChannel,
  setStepName,
  stepName,
} from "../../src/pipeline/entities.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const demo = (): CamillaConfig => YAML.parse(readFileSync(path.join(ROOT, "scripts/demo/demo.yml"), "utf8")) as CamillaConfig;
const step = (c: CamillaConfig, i: number) => c.pipeline![i] as FilterStep;

describe("nome dell'entità", () => {
  it("legge la description, senza spazi; vuoto se manca", () => {
    const c = demo();
    expect(stepName(c.pipeline![1])).toBe("");
    expect(stepName(c.pipeline![6])).toBe("Front R");
  });

  it("setStepName scrive la description; vuoto = null; config invariata se non cambia", () => {
    const c = demo();
    const named = setStepName(c, 1, "  Front L ");
    expect(step(named, 1).description).toBe("Front L");
    expect(step(setStepName(named, 1, "   "), 1).description).toBeNull();
    expect(setStepName(c, 6, "Front R")).toBe(c);
    expect(setStepName(c, 0, "mixer")).toBe(c); // solo step Filter
  });
});

describe("sotto-gruppi di un'entità", () => {
  it("Sub: Crossover + EQ, Ritardo e guadagno, di nuovo EQ (in ordine di catena)", () => {
    const groups = entityGroups(demo(), 7);
    expect(groups.map((g) => [g.category, g.members.map((m) => m.name)])).toEqual([
      ["eq", ["Sub_LP", "Sub_PEQ_1"]],
      ["dyn", ["Sub_Delay", "Sub_Gain"]],
      ["eq", ["Sub_PEQ_2"]],
    ]);
    expect(groups[0].members.map((m) => m.step)).toEqual([7, 7]);
  });

  it("un filtro separato fa sotto-gruppo da solo", () => {
    const groups = entityGroups(demo(), 6, new Set(["R_PEQ_1"]));
    expect(groups.map((g) => g.members.map((m) => m.name))).toEqual([["R_HP"], ["R_PEQ_1"], ["R_Shelf"], ["R_Delay"]]);
  });

  it("categoria per il colore", () => {
    const c = demo();
    expect(entityCategory(c, 7)).toBe("mixed");
    expect(entityCategory(c, 1)).toBe("crossover");
    expect(entityCategory(c, 2)).toBe("eq");
    expect(entityCategory(c, 0)).toBeNull(); // mixer
  });
});

describe("Unisci in un'entità", () => {
  it("la demo ha una corsa unibile: i 5 step di Front L", () => {
    expect(mergeableRuns(demo())).toEqual([{ start: 1, end: 5 }]);
  });

  it("mergeSteps: un solo step con i filtri in fila, stessa elaborazione per canale", () => {
    const c = demo();
    const merged = mergeSteps(c, 1, 5, "Front L");
    expect(merged.pipeline).toHaveLength(c.pipeline!.length - 4);
    expect(step(merged, 1)).toMatchObject({
      type: "Filter",
      channels: [0],
      names: ["L_HP", "L_PEQ_1", "L_PEQ_2", "L_Delay", "L_Gain"],
      description: "Front L",
    });
    expect(processingPerChannel(merged, 4)).toEqual(processingPerChannel(c, 4));
    expect(c.pipeline).toHaveLength(9); // l'originale non cambia
  });

  it("senza nome tiene il primo nome presente, altrimenti null", () => {
    const c = demo();
    expect(step(mergeSteps(c, 1, 5), 1).description).toBeNull();
    (c.pipeline![3] as FilterStep).description = "EQ";
    expect(step(mergeSteps(c, 1, 5), 1).description).toBe("EQ");
  });

  it("non unisce canali diversi, bypass diversi, mixer o intervalli non validi", () => {
    const c = demo();
    expect(canMergeSteps(c, 5, 6)).toBe(false); // canale 0 e canale 1
    expect(canMergeSteps(c, 0, 1)).toBe(false); // mixer
    expect(canMergeSteps(c, 2, 2)).toBe(false);
    expect(canMergeSteps(c, 4, 99)).toBe(false);
    (c.pipeline![3] as FilterStep).bypassed = true;
    expect(canMergeSteps(c, 1, 5)).toBe(false);
    expect(mergeSteps(c, 1, 5)).toBe(c);
  });

  it("stessi canali in ordine diverso o ripetuti: si possono unire", () => {
    const c = demo();
    (c.pipeline![1] as FilterStep).channels = [0, 0];
    expect(canMergeSteps(c, 1, 5)).toBe(true);
    expect(step(mergeSteps(c, 1, 5), 1).channels).toEqual([0]);
  });

  it("mergeAllRuns sulla config di esempio: elaborazione identica su ogni canale", () => {
    const c = sampleConfig();
    const n = Math.max(c.devices.capture.channels, c.devices.playback.channels);
    const merged = mergeAllRuns(c);
    expect(processingPerChannel(merged, n)).toEqual(processingPerChannel(c, n));
    expect(mergeableRuns(merged)).toEqual([]);
  });

  it("mergeAllRuns con più corse e canali 'tutti' (null)", () => {
    const c = demo();
    c.pipeline!.push(
      { type: "Filter", channels: null, names: ["Unused_Notch"], description: null, bypassed: false },
      { type: "Filter", channels: null, names: ["L_Gain"], description: "Master", bypassed: false },
    );
    expect(mergeableRuns(c)).toEqual([
      { start: 1, end: 5 },
      { start: 9, end: 10 },
    ]);
    const merged = mergeAllRuns(c);
    expect(merged.pipeline).toHaveLength(c.pipeline!.length - 5);
    expect(step(merged, merged.pipeline!.length - 1)).toMatchObject({ channels: null, names: ["Unused_Notch", "L_Gain"], description: "Master" });
    expect(processingPerChannel(merged, 4)).toEqual(processingPerChannel(c, 4));
  });
});
