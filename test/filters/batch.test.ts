import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  addFiltersToEntity,
  channelTag,
  copyName,
  copyToChannels,
  createEntity,
  createFilter,
  deleteFilters,
  duplicateFilters,
  unlinkFromOutput,
  usageOf,
} from "../../src/filters/batch.ts";
import { PALETTE } from "../../src/filters/catalog.ts";
import { processingPerChannel } from "../../src/pipeline/entities.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const demo = (): CamillaConfig => YAML.parse(readFileSync(path.join(ROOT, "scripts/demo/demo.yml"), "utf8")) as CamillaConfig;
const LABELS = ["Front L", "Front R", "Sub", "Aux"];
const label = (i: number) => LABELS[i] ?? `Out ${i + 1}`;
const last = (c: CamillaConfig) => c.pipeline![c.pipeline!.length - 1] as FilterStep;
const entry = (id: string) => PALETTE.find((p) => p.id === id)!;

describe("nuovo filtro dal catalogo", () => {
  it("crea la definizione con i parametri della palette e un nome libero", () => {
    const c = demo();
    const res = createFilter(c, entry("peaking"), "L_PEQ_3")!;
    expect(res.name).toBe("L_PEQ_3");
    expect(res.config.filters!.L_PEQ_3).toMatchObject({ type: "Biquad", parameters: { type: "Peaking", freq: 1000 } });
    expect(c.filters!.L_PEQ_3).toBeUndefined();
  });

  it("nome già usato o vuoto: nome unico", () => {
    const c = demo();
    expect(createFilter(c, entry("peaking"), "L_PEQ_1")!.name).toBe("L_PEQ_1_2");
    expect(createFilter(c, entry("delay"))!.name).toBe("delay");
  });

  it("le voci che non sono filtri (mixer, processori) non valgono", () => {
    expect(createFilter(demo(), entry("mixer"))).toBeNull();
    expect(createFilter(demo(), entry("compressor"))).toBeNull();
  });
});

describe("entità dalla selezione", () => {
  it("createEntity: nuovo step con nome, filtri nell'ordine della selezione, alla posizione chiesta", () => {
    const c = demo();
    const next = createEntity(c, ["Unused_Notch", "nope", "L_Gain"], [0, 1], "Notch L+R", 1);
    expect(next.pipeline![1]).toMatchObject({ type: "Filter", channels: [0, 1], names: ["Unused_Notch", "L_Gain"], description: "Notch L+R" });
    expect(next.pipeline).toHaveLength(c.pipeline!.length + 1);
  });

  it("createEntity: niente filtri validi o canali vuoti -> config invariata", () => {
    const c = demo();
    expect(createEntity(c, ["nope"], [0], "x")).toBe(c);
    expect(createEntity(c, ["L_Gain"], [], "x")).toBe(c);
  });

  it("addFiltersToEntity: in coda, senza doppioni", () => {
    const c = demo();
    const next = addFiltersToEntity(c, 8, ["Unused_Notch", "Aux_Gain"]);
    expect((next.pipeline![8] as FilterStep).names).toEqual(["Aux_FIR", "Aux_Gain", "Unused_Notch"]);
  });
});

describe("duplica ed elimina", () => {
  it("duplicateFilters: copie indipendenti con _copia", () => {
    const res = duplicateFilters(demo(), ["L_PEQ_1", "L_PEQ_2"]);
    expect(res.names).toEqual(["L_PEQ_1_copia", "L_PEQ_2_copia"]);
    expect(res.config.filters!.L_PEQ_1_copia).toEqual(res.config.filters!.L_PEQ_1);
    expect(res.config.filters!.L_PEQ_1_copia).not.toBe(res.config.filters!.L_PEQ_1);
  });

  it("deleteFilters: via dalle definizioni e dagli step; usageOf per la conferma", () => {
    const c = demo();
    expect(usageOf(c, ["Aux_FIR", "Unused_Notch"])).toEqual([
      { name: "Aux_FIR", steps: [8] },
      { name: "Unused_Notch", steps: [] },
    ]);
    const next = deleteFilters(c, ["Aux_FIR", "Aux_Gain"]);
    expect(next.filters!.Aux_FIR).toBeUndefined();
    expect(next.pipeline).toHaveLength(c.pipeline!.length - 1); // l'entità Aux era fatta solo di quei due
  });
});

describe("copia su altri canali", () => {
  it("sigle dei canali e nomi delle copie", () => {
    expect(channelTag("Front R", 1)).toBe("FR");
    expect(channelTag("Sub", 2)).toBe("Sub");
    expect(channelTag("Out 3", 2)).toBe("O3");
    expect(channelTag("  ", 4)).toBe("Ch5");
    expect(copyName("L_63", "FR")).toBe("FR_63");
    expect(copyName("bass", "Sub")).toBe("Sub_bass");
    expect(copyName("_x", "Sub")).toBe("Sub__x");
  });

  it("indipendenti in nuove entità: una per canale, con copie rinominate", () => {
    const c = demo();
    const res = copyToChannels(c, ["L_PEQ_1", "L_PEQ_2"], [3, 1], label, "independent", { kind: "new" });
    expect(res.created).toEqual({ 1: ["FR_PEQ_1", "FR_PEQ_2"], 3: ["Aux_PEQ_1", "Aux_PEQ_2"] });
    const pl = res.config.pipeline!;
    expect(pl[pl.length - 2]).toMatchObject({ channels: [1], names: ["FR_PEQ_1", "FR_PEQ_2"], description: "Front R" });
    expect(pl[pl.length - 1]).toMatchObject({ channels: [3], names: ["Aux_PEQ_1", "Aux_PEQ_2"], description: "Aux" });
    expect(res.config.filters!.FR_PEQ_1.parameters).toEqual(c.filters!.L_PEQ_1.parameters);
    expect(res.sharedFir).toEqual([]);
  });

  it("nome già preso: la copia riceve un suffisso", () => {
    const c = demo();
    c.filters!.FR_PEQ_1 = structuredClone(c.filters!.L_PEQ_1);
    const res = copyToChannels(c, ["L_PEQ_1"], [1], label, "independent", { kind: "new" });
    expect(res.created[1]).toEqual(["FR_PEQ_1_2"]);
  });

  it("collegati: una sola entità su tutti i canali, stesse definizioni", () => {
    const c = demo();
    const res = copyToChannels(c, ["L_PEQ_1"], [1, 3], label, "linked", { kind: "new" });
    expect(last(res.config)).toMatchObject({ channels: [1, 3], names: ["L_PEQ_1"], description: "Front R + Aux" });
    expect(Object.keys(res.config.filters!)).toEqual(Object.keys(c.filters!));
  });

  it("in coda a un'entità esistente (indipendenti e collegati)", () => {
    const c = demo();
    const ind = copyToChannels(c, ["L_Delay"], [1], label, "independent", { kind: "entity", index: 6 });
    expect((ind.config.pipeline![6] as FilterStep).names).toEqual(["R_HP", "R_PEQ_1", "R_Shelf", "R_Delay", "FR_Delay"]);
    const lin = copyToChannels(c, ["L_Delay"], [1], label, "linked", { kind: "entity", index: 6 });
    expect((lin.config.pipeline![6] as FilterStep).names.at(-1)).toBe("L_Delay");
  });

  it("FIR da file: segnalati perché le copie usano lo stesso file dei coefficienti", () => {
    const res = copyToChannels(demo(), ["Aux_FIR"], [2], label, "independent", { kind: "new" });
    expect(res.sharedFir).toEqual(["Sub_FIR"]);
  });

  it("i canali di partenza non cambiano elaborazione", () => {
    const c = demo();
    const res = copyToChannels(c, ["L_PEQ_1", "L_PEQ_2"], [1], label, "independent", { kind: "new" });
    const before = processingPerChannel(c, 4);
    const after = processingPerChannel(res.config, 4);
    expect(after[0]).toEqual(before[0]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]).toEqual([...before[1], "FR_PEQ_1", "FR_PEQ_2"]);
  });
});

describe("scollega da un solo canale", () => {
  const evo = (): CamillaConfig => YAML.parse(readFileSync(path.join(ROOT, "scripts/demo/evo16.yml"), "utf8")) as CamillaConfig;
  const only = (before: string[][], after: string[][], channel: number, name: string) => {
    for (let c = 0; c < before.length; c++) {
      if (c === channel) expect(after[c]).toEqual(before[c].filter((n) => n !== name));
      else expect(after[c]).toEqual(before[c]);
    }
  };

  it("filtro di un'entità su due canali (Subs): lo step si divide, l'altro sub non cambia", () => {
    const c = evo();
    const next = unlinkFromOutput(c, "Subs_Limiter", 6)!;
    only(processingPerChannel(c, 8), processingPerChannel(next, 8), 6, "Subs_Limiter");
    const subs = next.pipeline!.filter((s) => s.type === "Filter" && s.description === "Subs") as FilterStep[];
    expect(subs.map((s) => [s.channels, s.names])).toEqual([
      [[6, 7], ["Subs_Shelf"]],
      [[7], ["Subs_Limiter"]],
    ]);
  });

  it("filtro in mezzo: prima, il filtro sugli altri canali, dopo", () => {
    const c = evo();
    const next = unlinkFromOutput(c, "Main_Tilt", 2)!;
    only(processingPerChannel(c, 8), processingPerChannel(next, 8), 2, "Main_Tilt");
    const main = next.pipeline!.filter((s) => s.type === "Filter" && s.description === "Main out") as FilterStep[];
    expect(main.map((s) => [s.channels ?? null, s.names])).toEqual([
      [[0, 1, 3, 4, 5, 6, 7], ["Main_Tilt"]],
      [null, ["Main_Gain"]],
    ]);
  });

  it("filtro condiviso da due entità a un canale: sparisce solo da quella del canale scelto", () => {
    const c = evo();
    const next = unlinkFromOutput(c, "Room_Sub_38", 7)!;
    only(processingPerChannel(c, 8), processingPerChannel(next, 8), 7, "Room_Sub_38");
    expect(next.pipeline).toHaveLength(c.pipeline!.length);
  });

  it("filtro che non agisce su quell'uscita: null", () => {
    expect(unlinkFromOutput(evo(), "W_L_PEQ_1", 3)).toBeNull();
  });
});
