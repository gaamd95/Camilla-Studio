import { describe, expect, it } from "vitest";
import { filterOutputs, filterUseCount } from "../../src/eq/chain.ts";
import { setFilterParameters } from "../../src/eq/edit.ts";
import type { FilterParameters } from "../../src/eq/nodes.ts";
import { MAIN_CHANNEL, buildNodeViews, computeViewChain, eqChannelFor, nodeAt, xOfFreq, yOfDb } from "../../src/eq/plot.ts";
import type { NodeView, PlotScale } from "../../src/eq/plot.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";
import { sampleConfig } from "./sampleConfig.ts";

/**
 * La config di esempio più tre filtri:
 * - `bell_shared`: campana in uno step sui canali 2 e 3 (condivisa, non del Main);
 * - `hp_aux`: passa-alto solo sul canale 3;
 * - `pre_bell`: campana prima del mixer sull'ingresso 0 (arriva alle uscite 0 e 3).
 */
function sharedConfig(): CamillaConfig {
  const c = sampleConfig();
  c.filters = {
    ...c.filters,
    bell_shared: { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 250, gain: -4, q: 2 } },
    hp_aux: { type: "Biquad", description: null, parameters: { type: "Highpass", freq: 40, q: 0.707 } },
    pre_bell: { type: "Biquad", description: null, parameters: { type: "Peaking", freq: 3000, gain: 2, q: 1 } },
  };
  c.pipeline = [
    { type: "Filter", channels: [0], names: ["pre_bell"], description: null, bypassed: null },
    ...c.pipeline!,
    { type: "Filter", channels: [2, 3], names: ["bell_shared"], description: null, bypassed: null },
    { type: "Filter", channels: [3], names: ["hp_aux"], description: null, bypassed: null },
  ];
  return c;
}

const viewsOf = (config: CamillaConfig, channel: number): NodeView[] =>
  buildNodeViews(config, computeViewChain(config, channel, [1000]));

const byName = (views: NodeView[], name: string) => views.find((v) => v.node.name === name)!;

describe("filtri condivisi nell'EQ", () => {
  it("la vista di un'uscita mostra condivisi, propri e del Main", () => {
    const views = viewsOf(sharedConfig(), 3);
    expect(byName(views, "bell_shared")).toMatchObject({ shared: true, locked: false, usedByOutputs: [2, 3] });
    expect(byName(views, "hp_aux")).toMatchObject({ shared: false, locked: false });
    expect(byName(views, "low_Boost")).toMatchObject({ shared: true, locked: true });
  });

  it("uso e uscite di un filtro", () => {
    const c = sharedConfig();
    expect(filterOutputs(c, "bell_shared")).toEqual([2, 3]);
    expect(filterUseCount(c, "bell_shared")).toBe(2);
    expect(filterOutputs(c, "hp_aux")).toEqual([3]);
    expect(filterUseCount(c, "hp_aux")).toBe(1);
    // l'EQ segue la prima sorgente attiva di ogni uscita: Out 3 parte da In 2
    expect(filterOutputs(c, "pre_bell")).toEqual([0, 3]);
    expect(filterOutputs(c, "non_esiste")).toEqual([]);
  });

  it("una modifica a un filtro condiviso cambia l'unica definizione: la vedono tutti i canali", () => {
    const c = sharedConfig();
    const next = setFilterParameters(c, "bell_shared", { type: "Peaking", freq: 400, gain: -6, q: 2 } as unknown as FilterParameters);
    expect(Object.keys(next.filters!).filter((n) => n.startsWith("bell_shared"))).toEqual(["bell_shared"]);
    for (const ch of [2, 3]) {
      expect(byName(viewsOf(next, ch), "bell_shared").node).toMatchObject({ freq: 400, gain: -6 });
    }
  });
});

describe("nodeAt", () => {
  const scale: PlotScale = { left: 0, top: 0, width: 1000, height: 400, fMin: 20, fMax: 20000, dbMin: -15, dbMax: 15 };
  const at = (v: NodeView) => ({ x: xOfFreq(scale, v.node.freq), y: yOfDb(scale, v.node.gain ?? 0) });

  it("un filtro del Main si prende anche dalla vista di un'uscita", () => {
    const views = viewsOf(sharedConfig(), 3);
    const main = byName(views, "low_Boost");
    const p = at(main);
    expect(nodeAt(views, scale, p.x, p.y, 14)?.node.name).toBe("low_Boost");
  });

  it("a parità di posizione vince il nodo proprio del canale", () => {
    const views = viewsOf(sharedConfig(), 3);
    const main = byName(views, "low_Boost");
    const own = byName(views, "bell_shared");
    // stesso punto per i due nodi
    const moved: NodeView[] = views.map((v) => (v === own ? { ...v, node: { ...v.node, freq: main.node.freq, gain: main.node.gain } } : v));
    const p = at(main);
    expect(nodeAt(moved, scale, p.x, p.y, 14)?.node.name).toBe("bell_shared");
  });
});

describe("eqChannelFor", () => {
  const c = sharedConfig();
  it("tiene il canale proposto se il filtro c'è", () => {
    expect(eqChannelFor(c, "bell_shared", 3)).toBe(3);
    expect(eqChannelFor(c, "low_Boost", 1)).toBe(1);
  });
  it("altrimenti la prima uscita che lo usa", () => {
    expect(eqChannelFor(c, "bell_shared", 0)).toBe(2);
    expect(eqChannelFor(c, "pre_bell", 1)).toBe(0);
    expect(eqChannelFor(c, "bell_shared", MAIN_CHANNEL)).toBe(2);
  });
  it("il Main per un filtro su tutte le uscite", () => {
    expect(eqChannelFor(c, "low_Boost", MAIN_CHANNEL)).toBe(MAIN_CHANNEL);
  });
  it("un filtro fuori dalla pipeline lascia il canale proposto", () => {
    expect(eqChannelFor(c, "non_esiste", 2)).toBe(2);
  });
});
