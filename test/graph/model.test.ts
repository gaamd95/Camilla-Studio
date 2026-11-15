import { describe, expect, it } from "vitest";
import { MAIN_CHANNEL } from "../../src/eq/plot.ts";
import { addBlock, buildGraph, canDeleteBlock, connectMixer, deleteBlock, moveBlockedReason, planMove, setBlockBypass } from "../../src/graph/model.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const labels = { capture: ["In 1", "In 2"], playback: ["Out 1", "Out 2", "Out 3", "Out 4"] };
const graph = () => buildGraph(sampleConfig(), labels);
const lane = (g: ReturnType<typeof graph>, c: number) =>
  g.nodes.filter((n) => n.lane === c && n.kind !== "junction").sort((a, b) => a.x - b.x);

describe("buildGraph", () => {
  const g = graph();

  it("ingressi e mixer", () => {
    expect(g.nodes.filter((n) => n.kind === "input").map((n) => n.label)).toEqual(["In 1", "In 2"]);
    const mixers = g.nodes.filter((n) => n.kind === "mixer");
    expect(mixers).toHaveLength(1);
    expect(mixers[0].inPorts).toHaveLength(2);
    expect(mixers[0].outPorts).toHaveLength(4);
  });

  it("nodi per corsia in ordine di segnale", () => {
    expect(lane(g, 0).map((n) => n.label)).toEqual(["FIR", "0 dB", "10,11 ms", "Out 1"]);
    expect(lane(g, 2).map((n) => n.label)).toEqual(["FIR", "0 dB", "+3 dB", "Out 3"]);
    expect(lane(g, 3).map((n) => n.label)).toEqual(["−25 dB", "FIR", "1 ms", "+3 dB", "Out 4"]);
  });

  it("cavi del mixer con guadagno", () => {
    const mix = g.cables.filter((c) => c.kind === "mixer");
    expect(mix).toHaveLength(6);
    const to3 = mix.filter((c) => c.dest === 3);
    expect(to3.map((c) => c.label)).toEqual(["−3 dB", "−3 dB"]);
    expect(to3.map((c) => c.gainDb)).toEqual([-3, -3]);
    expect(mix.find((c) => c.dest === 0)?.label).toBe("0 dB");
  });

  it("cavi invertiti e muti", () => {
    const config = sampleConfig();
    config.mixers!.Mixer.mapping[0].sources[0].inverted = true;
    config.mixers!.Mixer.mapping[1].sources[0].mute = true;
    const cables = buildGraph(config, labels).cables.filter((c) => c.kind === "mixer");
    expect(cables.find((c) => c.dest === 0)?.label).toBe("Ø 0 dB");
    expect(cables.find((c) => c.dest === 1)?.muted).toBe(true);
  });

  it("Main: un nodo in alto e un cavo verso ogni uscita", () => {
    const main = g.nodes.filter((n) => n.kind === "main");
    expect(main).toHaveLength(1);
    expect(main[0].lane).toBe(MAIN_CHANNEL);
    expect(main[0].y).toBeLessThan(lane(g, 0)[0].y);
    expect(g.nodes.filter((n) => n.kind === "junction").map((n) => n.lane)).toEqual([0, 1, 2, 3]);
    expect(g.cables.filter((c) => c.kind === "main")).toHaveLength(4);
    // low_Boost è l'ultimo ma uno: sta dopo i blocchi che lo precedono nella pipeline
    const j = g.nodes.find((n) => n.kind === "junction" && n.lane === 0)!;
    expect(j.x).toBeGreaterThan(lane(g, 0)[2].x);
  });

  it("badge di condivisione", () => {
    const shared = (c: number) => lane(g, c).filter((n) => n.shared).map((n) => [n.label, n.sharedWith]);
    expect(shared(0)).toEqual([["10,11 ms", [1]]]);
    expect(shared(1)).toEqual([["10,11 ms", [0]]]);
    expect(shared(2)).toEqual([["+3 dB", [3]]]);
    expect(shared(3)).toEqual([["+3 dB", [2]]]);
    const color = (c: number) => lane(g, c).find((n) => n.shared)!.sharedColor;
    expect(color(0)).toBe(color(1));
    expect(color(2)).toBe(color(3));
    expect(color(0)).not.toBe(color(2));
  });

  it("un'uscita ha solo ingresso, nodi e uscita collegati in serie", () => {
    const ser = g.cables.filter((c) => c.kind === "serial" && c.lane === 1);
    expect(ser.length).toBe(lane(g, 1).length + g.nodes.filter((n) => n.kind === "junction" && n.lane === 1).length);
  });
});

describe("planMove", () => {
  it("riordina nello stesso step esclusivo", () => {
    const r = planMove(sampleConfig(), 0, 0, 1, labels);
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.config.pipeline![1] as { names: string[] }).names).toEqual(["Left_gain", "Left_fir", "Top_Delay"]);
  });

  it("sposta più posizioni", () => {
    const r = planMove(sampleConfig(), 0, 0, 2, labels);
    expect(r.ok && (r.config.pipeline![1] as { names: string[] }).names).toEqual(["Left_gain", "Top_Delay", "Left_fir"]);
  });

  it("rifiuta se lo step è condiviso da più canali", () => {
    const r = planMove(sampleConfig(), 2, 2, 1, labels);
    expect(r).toEqual({
      ok: false,
      reason: "Questo blocco è condiviso con Out 4: spostalo dalla vista Avanzata",
    });
    const r2 = planMove(sampleConfig(), 2, 1, 2, labels);
    expect(r2.ok).toBe(false);
  });

  it("moveBlockedReason", () => {
    expect(moveBlockedReason(sampleConfig(), 0, 0, labels)).toBeNull();
    expect(moveBlockedReason(sampleConfig(), 2, 2, labels)).toContain("condiviso con Out 4");
  });

  it("sposta uno step intero quando i blocchi sono in step diversi", () => {
    const config = addBlock(addBlock(sampleConfig(), 0, "gain").config, 0, "delay").config;
    const g = buildGraph(config, labels);
    const blocks = g.nodes.filter((n) => n.lane === 0 && n.kind === "block");
    expect(blocks.map((n) => n.label)).toEqual(["FIR", "0 dB", "10,11 ms", "0 dB", "0 ms"]);
    // i due blocchi nuovi stanno nello stesso step di Studio: si scambiano lì
    const r = planMove(config, 0, 3, 4, labels);
    expect(r.ok).toBe(true);
  });
});

describe("modifiche", () => {
  it("connectMixer crea il cavo una volta sola", () => {
    const c = sampleConfig();
    const next = connectMixer(c, "Mixer", 0, 1);
    expect(next.mixers!.Mixer.mapping[0].sources.map((s) => s.channel)).toEqual([0, 1]);
    expect(connectMixer(next, "Mixer", 0, 1)).toBe(next);
  });

  it("addBlock aggiunge in coda alla corsia", () => {
    for (const kind of ["gain", "delay", "eq"] as const) {
      const { config, name } = addBlock(sampleConfig(), 1, kind);
      expect(config.filters![name]).toBeDefined();
      const g = buildGraph(config, labels);
      const blocks = g.nodes.filter((n) => n.lane === 1 && n.kind === "block");
      expect(blocks[blocks.length - 1].filterNames).toEqual([name]);
    }
  });

  it("elimina solo i filtri creati da Studio", () => {
    expect(canDeleteBlock(["low_Boost"])).toBe(false);
    const { config, name } = addBlock(sampleConfig(), 1, "delay");
    expect(canDeleteBlock([name])).toBe(true);
    const after = deleteBlock(config, [name])!;
    expect(after.filters![name]).toBeUndefined();
    expect(after.pipeline).toEqual(sampleConfig().pipeline);
    expect(deleteBlock(sampleConfig(), ["low_Boost"])).toBeNull();
  });

  it("bypass di un blocco di Studio lo parcheggia e si può riattivare", () => {
    const { config, name } = addBlock(sampleConfig(), 1, "eq");
    const off = setBlockBypass(config, [name], true)!;
    const g = buildGraph(off, labels);
    const parked = g.nodes.find((n) => n.kind === "parked");
    expect(parked?.bypassed).toBe(true);
    expect(setBlockBypass(off, [name], false)).toEqual(config);
    // un Gain di Studio da solo nel suo step: bypass dello step, il nodo resta (attenuato)
    const gain = addBlock(sampleConfig(), 1, "gain");
    const gOff = buildGraph(setBlockBypass(gain.config, [gain.name], true)!, labels);
    expect(gOff.nodes.filter((n) => n.lane === 1 && n.kind === "block").pop()?.bypassed).toBe(true);
    // un filtro in uno step con altri filtri non si può mettere in bypass
    expect(setBlockBypass(sampleConfig(), ["Top_Delay"], true)).toBeNull();
  });
});
