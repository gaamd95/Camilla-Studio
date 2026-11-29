// Issue #16: import dei filtri EQ da REW.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { bypassState, setNodeBypass } from "../../src/eq/edit.ts";
import { findEntity, importEq, nameBase, parseRewEq } from "../../src/eq/rew.ts";
import { entitySpan } from "../../src/pipeline/entities.ts";
import type { CamillaConfig, FilterStep } from "../../src/types/camilla.ts";

const read = (f: string) => readFileSync(new URL(`../fixtures/rew/${f}`, import.meta.url), "utf8");
const demo = () => YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
const FRONT_R = 6;
const options = { replace: false, keepOff: true, preamp: false, base: "rew_l" };

describe("lettura dei file di REW", () => {
  it("legge lo YAML di CamillaDSP salvato da REW (canale sinistro)", () => {
    const data = parseRewEq(read("X8_EQ_L_v4_camilla.yml"));
    expect(data.format).toBe("yaml");
    expect(data.channels).toEqual([0]);
    expect(data.filters).toHaveLength(13);
    expect(data.skipped).toEqual([]);
    expect(data.filters[0]).toMatchObject({ source: "filter_1", type: "BiquadCombo", parameters: { type: "LinkwitzRileyHighpass", freq: 40, order: 4 } });
    expect(data.filters[1].parameters).toMatchObject({ type: "Highshelf", freq: 192.9, gain: -14.61, q: 0.4 });
  });

  it("il destro porta il canale 1", () => {
    const data = parseRewEq(read("X8_EQ_R_v4_camilla.yml"));
    expect(data.channels).toEqual([1]);
    expect(data.filters.map((f) => f.source)).toEqual(Array.from({ length: 13 }, (_, i) => `filter_${i + 1}`));
  });

  it("legge il testo \"filter settings\" di REW", () => {
    const text = [
      "Filter Settings file",
      "Preamp: -6.5 dB",
      "Filter  1: ON  PK       Fc   100.0 Hz  Gain  -3.00 dB  Q  2.000",
      "Filter  2: OFF LS 12dB  Fc   80,0 Hz  Gain   4.0 dB",
      "Filter  3: ON  HSC      Fc  8000 Hz  Gain  -2.0 dB  Q 0.707",
      "Filter  4: ON  HP       Fc    25 Hz",
      "Filter  5: ON  None",
      "Filter  6: ON  XYZ      Fc   500 Hz",
    ].join("\r\n");
    const data = parseRewEq(text);
    expect(data.format).toBe("text");
    expect(data.preampDb).toBe(-6.5);
    expect(data.filters.map((f) => [f.parameters.type, f.off])).toEqual([
      ["Peaking", false],
      ["Lowshelf", true],
      ["Highshelf", false],
      ["Highpass", false],
    ]);
    expect(data.filters[1].parameters).toMatchObject({ freq: 80, gain: 4, slope: 12 });
    expect(data.filters[2].parameters).toMatchObject({ q: 0.707 });
    expect(data.skipped).toEqual(["Filter  6: ON  XYZ      Fc   500 Hz"]);
  });

  it("nomi base puliti", () => {
    expect(nameBase("REW L")).toBe("rew_l");
    expect(nameBase("Sinistra più")).toBe("rew_sinistra_piu");
    expect(nameBase("")).toBe("rew");
  });
});

describe("import nella config", () => {
  it("due export con gli stessi nomi creano due entità senza scontri", () => {
    const left = parseRewEq(read("X8_EQ_L_v4_camilla.yml"));
    const right = parseRewEq(read("X8_EQ_R_v4_camilla.yml"));
    const a = importEq(demo(), left, { kind: "entity", channels: [0], name: "REW L" }, options)!;
    const b = importEq(a.config, right, { kind: "entity", channels: [1], name: "REW R" }, { ...options, base: "rew_r" })!;
    expect(a.names[0]).toBe("rew_l_1");
    expect(b.names).toHaveLength(13);
    const l = findEntity(b.config, [0], "REW L");
    const r = findEntity(b.config, [1], "REW R");
    expect((b.config.pipeline![l] as FilterStep).names).toEqual(a.names);
    expect((b.config.pipeline![r] as FilterStep).names).toEqual(b.names);
    expect(b.config.filters!.rew_r_2.parameters).toMatchObject({ type: "Highshelf", freq: 192.9 });
    // una sola modifica: l'entità sta in coda alla pipeline
    expect(r).toBe(b.config.pipeline!.length - 1);
  });

  it("aggiungi e sostituisci nella stessa entità", () => {
    const left = parseRewEq(read("X8_EQ_L_v4_camilla.yml"));
    const target = { kind: "entity" as const, channels: [0], name: "REW L" };
    const first = importEq(demo(), left, target, options)!;
    const more = importEq(first.config, left, target, options)!;
    const index = findEntity(more.config, [0], "REW L");
    expect((more.config.pipeline![index] as FilterStep).names).toHaveLength(26);
    const swapped = importEq(more.config, left, target, { ...options, replace: true })!;
    const step = swapped.config.pipeline![findEntity(swapped.config, [0], "REW L")] as FilterStep;
    expect(step.names).toEqual(swapped.names);
    expect(swapped.removed).toHaveLength(26);
    // le definizioni tolte non restano appese
    for (const n of swapped.removed) expect(swapped.config.filters![n]).toBeUndefined();
  });

  it("nel blocco di un'entità: in coda, e con sostituisci restano gli altri filtri", () => {
    const data = parseRewEq("Filter 1: ON PK Fc 1000 Hz Gain -2 dB Q 1\nFilter 2: ON PK Fc 2000 Hz Gain 1 dB Q 2");
    const config = demo();
    const block = { kind: "block" as const, keys: ["1"], prefer: "1", names: ["R_HP", "R_PEQ_1", "R_Shelf"] };
    const added = importEq(config, data, block, { ...options, base: "rew_r" })!;
    expect((added.config.pipeline![FRONT_R] as FilterStep).names).toEqual(["R_HP", "R_PEQ_1", "R_Shelf", "rew_r_1", "rew_r_2", "R_Delay"]);
    const replaced = importEq(config, data, block, { ...options, base: "rew_r", replace: true })!;
    expect((replaced.config.pipeline![FRONT_R] as FilterStep).names).toEqual(["rew_r_1", "rew_r_2", "R_Delay"]);
  });

  it("in un'entità divisa dal bypass i filtri nuovi nascono accesi e dentro l'entità (issue #15)", () => {
    const off = setNodeBypass(demo(), "R_Shelf", true)!;
    const data = parseRewEq("Filter 1: ON PK Fc 1000 Hz Gain -2 dB Q 1");
    const block = { kind: "block" as const, keys: ["1"], prefer: "1", names: ["R_HP", "R_PEQ_1", "R_Shelf"] };
    const result = importEq(off, data, block, { ...options, base: "rew_r" })!;
    expect(bypassState(result.config, "rew_r_1")).toBe("active");
    expect(bypassState(result.config, "R_Shelf")).toBe("bypassed");
    const span = entitySpan(result.config, FRONT_R);
    const names = span.flatMap((i) => (result.config.pipeline![i] as FilterStep).names);
    expect(names).toEqual(["R_HP", "R_PEQ_1", "R_Shelf", "rew_r_1", "R_Delay"]);
  });

  it("i filtri OFF in REW: in bypass, o fuori", () => {
    const data = parseRewEq("Filter 1: ON PK Fc 1000 Hz Gain -2 dB Q 1\nFilter 2: OFF PK Fc 3000 Hz Gain 3 dB Q 1");
    const target = { kind: "entity" as const, channels: [2], name: "REW Sub" };
    const kept = importEq(demo(), data, target, { ...options, base: "rew_sub" })!;
    expect(bypassState(kept.config, "rew_sub_2")).toBe("bypassed");
    expect(bypassState(kept.config, "rew_sub_1")).toBe("active");
    const dropped = importEq(demo(), data, target, { ...options, base: "rew_sub", keepOff: false })!;
    expect(dropped.names).toEqual(["rew_sub_1"]);
  });

  it("la preamplificazione diventa un Gain in testa", () => {
    const data = parseRewEq("Preamp: -4 dB\nFilter 1: ON PK Fc 1000 Hz Gain 4 dB Q 1");
    const r = importEq(demo(), data, { kind: "entity", channels: [3], name: "REW Aux" }, { ...options, preamp: true, base: "rew_aux" })!;
    expect(r.names).toEqual(["rew_aux_1", "rew_aux_2"]);
    expect(r.config.filters!.rew_aux_1).toMatchObject({ type: "Gain", parameters: { gain: -4 } });
  });

  it("niente da importare: nessuna modifica", () => {
    expect(importEq(demo(), parseRewEq("ciao"), { kind: "entity", channels: [0], name: "x" }, options)).toBeNull();
  });
});

describe("correzioni dal giro di test", () => {
  const pk = () => parseRewEq("Filter 1: ON PK Fc 1000 Hz Gain -2 dB Q 1");
  const steps = (c: CamillaConfig) => (c.pipeline ?? []).map((s) => (s.type === "Filter" ? `${(s.channels ?? []).join("-")}:${s.names.join("|")}${s.bypassed ? "(off)" : ""}` : s.type));

  it("i filtri nuovi non vanno in uno step condiviso e spento, ma nello step del canale", () => {
    // come il "Cinema" vero: uno step Out 0-3 in bypass con un filtro del blocco di Out 3
    const config = demo();
    config.filters!.zFilm = { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 100, gain: 2, q: 1 } } as never;
    config.pipeline!.push({ type: "Filter", channels: [0, 1, 2, 3], names: ["zFilm"], description: "Cinema", bypassed: true });
    const block = { kind: "block" as const, keys: ["3", "0,1,2,3"], prefer: "3", names: ["Aux_FIR", "zFilm"] };
    const r = importEq(config, pk(), block, { ...options, base: "rew_aux" })!;
    expect(bypassState(r.config, "rew_aux_1")).toBe("active");
    const aux = r.config.pipeline!.find((s) => s.type === "Filter" && s.description === "Aux") as FilterStep;
    expect(aux.names).toEqual(["Aux_FIR", "rew_aux_1", "Aux_Gain"]);
    // con sostituisci: lo step Cinema perde zFilm ma resta (ha un nome), Aux_FIR non è EQ e resta
    const swapped = importEq(config, pk(), block, { ...options, base: "rew_aux", replace: true })!;
    expect(swapped.removed).toEqual(["zFilm"]);
    expect(steps(swapped.config)).toContain("3:Aux_FIR|rew_aux_1|Aux_Gain");
  });

  it("sostituisci in un blocco dei Canali non tocca gli step di altri canali e non lascia step vuoti", () => {
    const config = demo();
    config.pipeline!.splice(3, 0, { type: "Filter", channels: [1], names: ["L_PEQ_1", "R_HP"], description: null, bypassed: null });
    const block = { kind: "block" as const, keys: ["0"], prefer: "0", names: ["L_HP", "L_PEQ_1", "L_PEQ_2"] };
    const r = importEq(config, pk(), block, { ...options, base: "rew_l", replace: true })!;
    expect(r.removed).toEqual(["L_HP", "L_PEQ_1", "L_PEQ_2"]);
    expect(steps(r.config)).toContain("1:L_PEQ_1|R_HP");
    // L_PEQ_1 serve ancora a Out 2: la definizione resta
    expect(r.config.filters!.L_PEQ_1).toBeDefined();
    expect(steps(r.config).filter((s) => s === "0:")).toEqual([]);
    expect(steps(r.config)).toContain("0:rew_l_1");
  });

  it("gli indici spostati dal bypass non contano: i membri si ritrovano dai nomi", () => {
    const config = demo();
    config.pipeline!.splice(1, 2, { type: "Filter", channels: [0], names: ["L_HP", "L_PEQ_1"], description: null, bypassed: null });
    const off = setNodeBypass(config, "L_HP", true)!;
    const block = { kind: "block" as const, keys: ["0"], prefer: "0", names: ["L_HP", "L_PEQ_1", "L_PEQ_2"] };
    const r = importEq(off, pk(), block, { ...options, base: "rew_l", replace: true })!;
    expect(r.removed).toEqual(["L_HP", "L_PEQ_1", "L_PEQ_2"]);
    for (const n of r.removed) expect(r.config.filters![n]).toBeUndefined();
    expect(steps(r.config)).toContain("0:rew_l_1");
  });

  it("sostituisci toglie anche il preamp dell'import precedente", () => {
    const data = parseRewEq("Preamp: -4 dB\nFilter 1: ON PK Fc 1000 Hz Gain 4 dB Q 1");
    const target = { kind: "entity" as const, channels: [3], name: "REW Aux" };
    const first = importEq(demo(), data, target, { ...options, preamp: true, base: "rew_aux" })!;
    const again = importEq(first.config, data, target, { ...options, preamp: true, replace: true, base: "rew_aux" })!;
    const step = again.config.pipeline![findEntity(again.config, [3], "REW Aux")] as FilterStep;
    expect(step.names.filter((n) => again.config.filters![n].type === "Gain")).toHaveLength(1);
  });

  it("testo: formato Equalizer APO, segni, Q senza zero, BW Oct, valori non validi", () => {
    const data = parseRewEq(
      [
        "Preamp: +2 dB",
        "Filter: ON PK Fc 500 Hz Gain +3.0 dB Q .7",
        "Filter 2: ON PK Fc 800 Hz Gain -1 dB BW Oct 0.5",
        "Filter 3: ON PK Fc 0 Hz Gain -1 dB Q 1",
        "Filter 4: ON PK Fc 900 Hz Gain -1 dB Q 0",
        "Filter 5 ON PK",
      ].join("\n"),
    );
    expect(data.preampDb).toBe(2);
    expect(data.filters.map((f) => f.parameters)).toEqual([
      { type: "Peaking", freq: 500, gain: 3, q: 0.7 },
      { type: "Peaking", freq: 800, gain: -1, bandwidth: 0.5 },
    ]);
    expect(data.skipped).toHaveLength(3);
  });

  it("YAML: un Gain lineare diventa dB", () => {
    const data = parseRewEq("filters:\n  g:\n    type: Gain\n    parameters:\n      gain: 0.5\n      scale: linear\n  f:\n    type: Biquad\n    parameters:\n      type: Peaking\n      freq: 100\n      gain: 1\n      q: 1\n");
    expect(data.preampDb).toBeCloseTo(-6.02, 2);
  });
});
