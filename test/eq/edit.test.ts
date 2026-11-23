import { describe, expect, it } from "vitest";
import {
  STUDIO_STEP_DESCRIPTION,
  addStudioNode,
  bypassState,
  canonical,
  nextStudioName,
  parkedStudioFilters,
  parseStudioName,
  planUpdate,
  removeFilter,
  sameConfig,
  setFilterKind,
  setFilterParameters,
  setNodeBypass,
  studioFilterName,
  studioStepIndex,
} from "../../src/eq/edit.ts";
import {
  adjustWidth,
  clampFreq,
  clampGain,
  clampWidth,
  convertNode,
  newPeaking,
  nodeFromFilter,
  NODE_TYPES,
  withFreqGain,
} from "../../src/eq/nodes.ts";
import { validateBiquad } from "../../src/eq/biquad.ts";
import type { BiquadParameters } from "../../src/eq/biquad.ts";
import { validateBiquadCombo } from "../../src/eq/biquadcombo.ts";
import type { BiquadComboParameters } from "../../src/eq/biquadcombo.ts";
import type { FilterStep } from "../../src/types/camilla.ts";
import { sampleConfig } from "./sampleConfig.ts";

const peaking = { type: "Peaking", freq: 1000, gain: 3, q: 1.41 };

describe("nomi dei filtri di Studio", () => {
  it("eq_<canali>_<n>", () => {
    expect(studioFilterName([0], 1)).toBe("eq_0_1");
    expect(studioFilterName([3, 2, 2], 4)).toBe("eq_2-3_4");
    expect(parseStudioName("eq_2-3_4")).toEqual({ channels: [2, 3], index: 4 });
    expect(parseStudioName("low_Boost")).toBeNull();
    expect(parseStudioName("eq_x_1")).toBeNull();
  });
});

describe("addStudioNode", () => {
  it("crea lo step di Studio in coda alla pipeline", () => {
    const before = sampleConfig();
    const { config, name } = addStudioNode(before, [0], peaking);
    expect(name).toBe("eq_0_1");
    expect(config.filters![name]).toEqual({ type: "Biquad", description: null, parameters: peaking });
    expect(config.pipeline).toHaveLength(before.pipeline!.length + 1);
    expect(config.pipeline!.at(-1)).toEqual({
      type: "Filter",
      channels: [0],
      names: ["eq_0_1"],
      description: STUDIO_STEP_DESCRIPTION,
      bypassed: null,
    });
    // la config di partenza non viene toccata
    expect(before.pipeline).toHaveLength(7);
    expect(before.filters!.eq_0_1).toBeUndefined();
  });

  it("riusa lo step esistente per lo stesso insieme di canali", () => {
    const first = addStudioNode(sampleConfig(), [0], peaking);
    const second = addStudioNode(first.config, [0], { ...peaking, freq: 2000 });
    expect(second.name).toBe("eq_0_2");
    expect(second.config.pipeline).toHaveLength(8);
    expect((second.config.pipeline!.at(-1) as FilterStep).names).toEqual(["eq_0_1", "eq_0_2"]);
  });

  it("insiemi di canali diversi hanno step diversi", () => {
    const a = addStudioNode(sampleConfig(), [0], peaking);
    const b = addStudioNode(a.config, [1, 0], peaking);
    expect(b.name).toBe("eq_0-1_1");
    expect(b.config.pipeline).toHaveLength(9);
    expect((b.config.pipeline!.at(-1) as FilterStep).channels).toEqual([0, 1]);
    expect(studioStepIndex(b.config, [0])).toBe(7);
    expect(studioStepIndex(b.config, [0, 1])).toBe(8);
    expect(studioStepIndex(b.config, [2])).toBe(-1);
  });

  it("non riusa un numero già preso", () => {
    const a = addStudioNode(sampleConfig(), [0], peaking);
    const b = addStudioNode(a.config, [0], peaking);
    const removed = removeFilter(b.config, "eq_0_1");
    expect(nextStudioName(removed, [0])).toBe("eq_0_1");
    expect(nextStudioName(b.config, [0])).toBe("eq_0_3");
  });
});

describe("removeFilter", () => {
  it("toglie filtro e nome; lo step di Studio vuoto sparisce", () => {
    const { config, name } = addStudioNode(sampleConfig(), [0], peaking);
    const after = removeFilter(config, name);
    expect(sameConfig(after, sampleConfig())).toBe(true);
  });

  it("un filtro condiviso sparisce da tutti gli step, che restano", () => {
    const after = removeFilter(sampleConfig(), "Top_Delay");
    expect(after.filters!.Top_Delay).toBeUndefined();
    expect(after.pipeline).toHaveLength(7);
    expect((after.pipeline![1] as FilterStep).names).toEqual(["Left_fir", "Left_gain"]);
    expect((after.pipeline![2] as FilterStep).names).toEqual(["Right_Fir", "Right_Gain"]);
  });
});

describe("bypass", () => {
  it("filtro di Studio: resta al suo posto in uno step in bypass, e torna com'era (issue #11)", () => {
    const a = addStudioNode(sampleConfig(), [0], peaking);
    const b = addStudioNode(a.config, [0], { ...peaking, freq: 2000 });
    expect(bypassState(b.config, "eq_0_1")).toBe("active");

    const off = setNodeBypass(b.config, "eq_0_1", true)!;
    expect(bypassState(off, "eq_0_1")).toBe("bypassed");
    expect(bypassState(off, "eq_0_2")).toBe("active");
    const tail = off.pipeline!.slice(-2) as FilterStep[];
    expect(tail.map((s) => [s.names, s.bypassed === true])).toEqual([
      [["eq_0_1"], true],
      [["eq_0_2"], false],
    ]);
    expect(parkedStudioFilters(off, 0)).toEqual([]);

    const on = setNodeBypass(off, "eq_0_1", false)!;
    expect(bypassState(on, "eq_0_1")).toBe("active");
    expect(sameConfig(on, b.config)).toBe(true);
  });

  it("filtro di Studio tolto dallo step (versioni precedenti): Riattiva lo rimette nello step", () => {
    const { config } = addStudioNode(sampleConfig(), [1], peaking);
    const old = { ...config, pipeline: config.pipeline!.slice(0, -1) };
    expect(bypassState(old, "eq_1_1")).toBe("bypassed");
    const on = setNodeBypass(old, "eq_1_1", false)!;
    expect(sameConfig(on, config)).toBe(true);
  });

  it("filtro esterno da solo nel suo step: bypass dello step", () => {
    const config = sampleConfig();
    expect(bypassState(config, "low_Boost")).toBe("active");
    const off = setNodeBypass(config, "low_Boost", true)!;
    expect(off.pipeline![5].bypassed).toBe(true);
    expect(bypassState(off, "low_Boost")).toBe("bypassed");
    expect(setNodeBypass(off, "low_Boost", false)!.pipeline![5].bypassed).toBe(false);
    expect(setNodeBypass(config, "low_Boost", false)).toBe(config);
  });

  it("filtro in mezzo a un'entità: lo step si divide, il filtro resta collegato, Riattiva lo riunisce", () => {
    const config = sampleConfig();
    config.pipeline![1].description = "Left";
    expect(bypassState(config, "Left_gain")).toBe("active");
    const off = setNodeBypass(config, "Left_gain", true)!;
    expect(bypassState(off, "Left_gain")).toBe("bypassed");
    expect(bypassState(off, "Left_fir")).toBe("active");
    const pieces = off.pipeline!.slice(1, 4) as FilterStep[];
    expect(pieces.map((s) => [s.names, s.channels, s.description, s.bypassed === true])).toEqual([
      [["Left_fir"], [0], "Left", false],
      [["Left_gain"], [0], "Left", true],
      [["Top_Delay"], [0], "Left", false],
    ]);
    expect(off.pipeline).toHaveLength(config.pipeline!.length + 2);
    expect(sameConfig(setNodeBypass(off, "Left_gain", false)!, config)).toBe(true);
  });

  it("primo e ultimo filtro dello step: due pezzi", () => {
    const config = sampleConfig();
    const first = setNodeBypass(config, "Left_fir", true)!;
    expect((first.pipeline!.slice(1, 3) as FilterStep[]).map((s) => s.names)).toEqual([["Left_fir"], ["Left_gain", "Top_Delay"]]);
    const last = setNodeBypass(config, "Top_Delay", true)!;
    // Top_Delay è anche nello step di R: si divide anche quello
    expect(bypassState(last, "Top_Delay")).toBe("bypassed");
    expect(sameConfig(setNodeBypass(last, "Top_Delay", false)!, config)).toBe(true);
  });

  it("più filtri vicini in bypass finiscono in un solo step, e si riattivano in qualsiasi ordine", () => {
    const config = sampleConfig();
    let off = setNodeBypass(config, "Aux_Fir", true)!;
    off = setNodeBypass(off, "Aux_gain", true)!;
    const aux = (off.pipeline as FilterStep[]).filter((s) => s.type === "Filter" && s.channels?.join() === "3");
    expect(aux.map((s) => [s.names, s.bypassed === true])).toEqual([
      [["Aux_gain", "Aux_Fir"], true],
      [["Aux_delay"], false],
    ]);
    let on = setNodeBypass(off, "Aux_gain", false)!;
    on = setNodeBypass(on, "Aux_Fir", false)!;
    expect(sameConfig(on, config)).toBe(true);
  });

  it("riattivare un filtro dentro un'entità tutta in bypass accende solo lui", () => {
    const config = sampleConfig();
    config.pipeline![4].bypassed = true;
    expect(bypassState(config, "Aux_Fir")).toBe("bypassed");
    const on = setNodeBypass(config, "Aux_Fir", false)!;
    expect(bypassState(on, "Aux_Fir")).toBe("active");
    expect(bypassState(on, "Aux_gain")).toBe("bypassed");
    expect(bypassState(on, "Aux_delay")).toBe("bypassed");
  });
});

describe("planUpdate", () => {
  it("nessuna differenza", () => {
    expect(planUpdate(sampleConfig(), sampleConfig())).toEqual({ kind: "none" });
  });

  it("solo parametri: aggiornamento leggero", () => {
    const prev = sampleConfig();
    const next = setFilterParameters(prev, "low_Boost", { type: "Lowshelf", freq: 95, slope: 8, gain: 8 });
    expect(planUpdate(prev, next)).toEqual({ kind: "params", filters: ["low_Boost"] });
    // anche il passaggio da slope a q resta un cambio di parametri
    const q = setFilterParameters(prev, "low_Boost", { type: "Lowshelf", freq: 90, q: 0.7, gain: 9 });
    expect(planUpdate(prev, q)).toEqual({ kind: "params", filters: ["low_Boost"] });
  });

  it("aggiunta, eliminazione, bypass e Biquad↔Combo sono strutturali", () => {
    const prev = sampleConfig();
    expect(planUpdate(prev, addStudioNode(prev, [0], peaking).config)).toEqual({ kind: "full" });
    expect(planUpdate(prev, removeFilter(prev, "low_Boost"))).toEqual({ kind: "full" });
    expect(planUpdate(prev, setNodeBypass(prev, "low_Boost", true)!)).toEqual({ kind: "full" });
    const combo = setFilterKind(prev, "low_Boost", "BiquadCombo", { type: "ButterworthHighpass", freq: 90, order: 2 });
    expect(planUpdate(prev, combo)).toEqual({ kind: "full" });
  });

  it("i parametri di un Conv non si cambiano al volo", () => {
    const prev = sampleConfig();
    const next = setFilterParameters(prev, "Left_fir", { type: "Wav", filename: "altro.wav", channel: 0 });
    expect(planUpdate(prev, next)).toEqual({ kind: "full" });
  });

  it("ignora ordine delle chiavi e campi null", () => {
    const prev = sampleConfig();
    const next = sampleConfig();
    next.filters!.low_Boost = { type: "Biquad", parameters: { gain: 9, slope: 8, freq: 90, type: "Lowshelf" } };
    expect(planUpdate(prev, next)).toEqual({ kind: "none" });
    expect(canonical({ b: 1, a: null, c: [null, { z: undefined, y: 2 }] })).toBe('{"b":1,"c":[null,{"y":2}]}');
  });
});

describe("nodi", () => {
  const config = sampleConfig();

  it("riconosce i filtri trascinabili", () => {
    expect(nodeFromFilter("low_Boost", config.filters!.low_Boost)).toEqual({
      name: "low_Boost",
      filterType: "Biquad",
      subtype: "Lowshelf",
      freq: 90,
      gain: 9,
      widthKind: "slope",
      width: 8,
    });
    expect(nodeFromFilter("Left_gain", config.filters!.Left_gain)).toBeNull();
    expect(nodeFromFilter("Left_fir", config.filters!.Left_fir)).toBeNull();
    expect(
      nodeFromFilter("hp", { type: "BiquadCombo", parameters: { type: "LinkwitzRileyHighpass", freq: 80, order: 4 } }),
    ).toMatchObject({ gain: null, widthKind: "order", width: 4 });
    expect(nodeFromFilter("tilt", { type: "BiquadCombo", parameters: { type: "Tilt", gain: 2 } })).toBeNull();
    expect(
      nodeFromFilter("p", { type: "Biquad", parameters: { type: "Peaking", freq: 100, gain: 1, bandwidth: 2 } }),
    ).toMatchObject({ widthKind: "bandwidth", width: 2 });
    expect(nodeFromFilter("fo", { type: "Biquad", parameters: { type: "HighpassFO", freq: 100 } })).toMatchObject({
      gain: null,
      widthKind: null,
    });
  });

  it("limiti: ±24 dB, 10 Hz … sotto Nyquist", () => {
    expect(clampGain(30)).toBe(24);
    expect(clampGain(-30)).toBe(-24);
    expect(clampGain(3.14159)).toBe(3.1);
    expect(clampGain(3.14159, true)).toBe(3.14);
    expect(clampFreq(1, 48000)).toBe(10);
    expect(clampFreq(30000, 48000)).toBe(23999);
    expect(clampFreq(90.46, 48000)).toBe(90.5);
    expect(clampFreq(1234.56, 48000)).toBe(1235);
    expect(clampWidth("q", 100)).toBe(30);
    expect(clampWidth("slope", 20)).toBe(12);
    expect(clampWidth("order", 3)).toBe(4);
    expect(clampWidth("order", 12)).toBe(8);
    expect(clampWidth("order", 0)).toBe(2);
  });

  it("trascinamento: frequenza e guadagno, gli altri parametri restano", () => {
    const p = config.filters!.low_Boost.parameters as { type: string };
    expect(withFreqGain(p, 120.26, 30, 192000)).toEqual({ type: "Lowshelf", freq: 120, slope: 8, gain: 24 });
    // un tipo senza guadagno non ne riceve uno
    expect(withFreqGain({ type: "Notch", freq: 100, q: 2 }, 200, 5, 48000)).toEqual({ type: "Notch", freq: 200, q: 2 });
  });

  it("rotella: Q, banda, pendenza, ordine", () => {
    const node = (parameters: Record<string, unknown> & { type: string }, type: "Biquad" | "BiquadCombo" = "Biquad") =>
      nodeFromFilter("n", { type, parameters } as never)!;
    const pk = { type: "Peaking", freq: 1000, gain: 3, q: 1 };
    expect(adjustWidth(node(pk), pk, 1).q).toBe(1.1);
    expect(adjustWidth(node(pk), pk, -1).q).toBe(0.91);
    expect(adjustWidth(node(pk), pk, 1, true).q).toBe(1.02);
    const bw = { type: "Peaking", freq: 1000, gain: 3, bandwidth: 1 };
    expect(adjustWidth(node(bw), bw, 1).bandwidth).toBe(0.91);
    const shelf = { type: "Lowshelf", freq: 90, slope: 8, gain: 9 };
    expect(adjustWidth(node(shelf), shelf, 1).slope).toBe(8.5);
    expect(adjustWidth(node(shelf), shelf, 20).slope).toBe(12);
    expect(adjustWidth(node(shelf), shelf, -1, true).slope).toBe(7.9);
    const hp = { type: "ButterworthHighpass", freq: 80, order: 2 };
    expect(adjustWidth(node(hp, "BiquadCombo"), hp, 1).order).toBe(4);
    expect(adjustWidth(node(hp, "BiquadCombo"), hp, -1).order).toBe(2);
    const top = { type: "ButterworthHighpass", freq: 80, order: 8 };
    expect(adjustWidth(node(top, "BiquadCombo"), top, 1).order).toBe(8);
    const fo = { type: "LowpassFO", freq: 80 };
    expect(adjustWidth(node(fo), fo, 1)).toBe(fo);
  });

  it("ogni tipo del menu produce parametri validi per CamillaDSP", () => {
    const start = nodeFromFilter("n", { type: "Biquad", parameters: newPeaking(1000, 4, 48000) } as never)!;
    for (const choice of NODE_TYPES) {
      const converted = convertNode(start, choice);
      expect(converted.type).toBe(choice.filterType);
      const error =
        converted.type === "Biquad"
          ? validateBiquad(48000, converted.parameters as unknown as BiquadParameters)
          : validateBiquadCombo(48000, converted.parameters as unknown as BiquadComboParameters);
      expect(error, choice.id).toBeNull();
      expect(converted.parameters.freq).toBe(1000);
      // e il risultato è di nuovo un nodo
      expect(nodeFromFilter("n", { type: converted.type, parameters: converted.parameters } as never)).not.toBeNull();
    }
    // la conversione conserva guadagno e ordine quando ha senso
    const shelf = convertNode(start, NODE_TYPES[1]);
    expect(shelf.parameters).toEqual({ type: "Lowshelf", freq: 1000, gain: 4, slope: 6 });
    const hp = nodeFromFilter("n", { type: "BiquadCombo", parameters: { type: "ButterworthHighpass", freq: 80, order: 6 } })!;
    expect(convertNode(hp, NODE_TYPES[5]).parameters).toEqual({ type: "LinkwitzRileyHighpass", freq: 80, order: 6 });
  });
});
