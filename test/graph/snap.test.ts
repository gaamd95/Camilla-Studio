import { describe, expect, it } from "vitest";
import {
  MIXER_PAD,
  MIXER_ROW,
  autoLayout,
  makeCable,
  nodeSize,
  portPoint,
  snapPosition,
  tracePortChannel,
  GRID,
} from "../../src/graph/model.ts";
import type { Graph, GraphNode } from "../../src/graph/model.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";
import { primaryDef, parsePrimary, primaryNumber, stepPrimary, withPrimary } from "../../src/filters/catalog.ts";

const rect = (x: number, y: number, w = 100, h = 50) => ({ x, y, w, h });

describe("snapPosition", () => {
  it("si aggancia alla griglia quando non ci sono allineamenti", () => {
    const r = snapPosition(rect(33, 47), []);
    expect(r).toMatchObject({ x: 40, y: 40, guides: { x: [], y: [] } });
  });

  it("allinea i bordi con un altro blocco entro la soglia e dà la guida", () => {
    const r = snapPosition(rect(203, 301), [rect(200, 100)]);
    expect(r.x).toBe(200);
    expect(r.guides.x).toContain(200);
    expect(r.y).toBe(300); // nessun allineamento verticale: griglia
    expect(r.guides.y).toEqual([]);
  });

  it("allinea i centri", () => {
    // centro del blocco in movimento = 253, centro dell'altro = 250
    const r = snapPosition(rect(203, 500, 100), [rect(200, 0, 100)]);
    expect(r.x).toBe(200);
    const c = snapPosition(rect(197, 500, 120), [rect(200, 0, 100)]);
    expect(c.guides.x.length).toBeGreaterThan(0);
  });

  it("fuori soglia non allinea", () => {
    const r = snapPosition(rect(213, 0), [rect(200, 0)], GRID, 6);
    expect(r.x).toBe(220); // griglia, non 200
    expect(r.guides.x).toEqual([]);
  });
});

const config = {
  devices: { samplerate: 48000, chunksize: 1024, capture: { type: "Wasapi", channels: 2 }, playback: { type: "Wasapi", channels: 4 } },
  mixers: { m: { channels: { in: 2, out: 4 }, mapping: [] } },
} as unknown as CamillaConfig;

describe("nodo Mixer", () => {
  const node: GraphNode = { id: "mixer:m", kind: "mixer", mixer: "m" };
  it("le porte di uscita sono allineate alle righe della tabella", () => {
    const at = { x: 0, y: 0 };
    for (let i = 0; i < 4; i++) {
      const y = portPoint(node, config, at, "out", i).y;
      expect(y).toBe(MIXER_PAD + (i + 0.5) * MIXER_ROW);
    }
    expect(portPoint(node, config, at, "out", 0).x).toBe(nodeSize(node, config).w);
  });
  it("la larghezza cresce con gli ingressi e l'altezza con le righe", () => {
    const wide = { ...config, mixers: { m: { channels: { in: 4, out: 4 }, mapping: [] } } } as unknown as CamillaConfig;
    expect(nodeSize(node, wide).w).toBeGreaterThan(nodeSize(node, config).w);
    expect(nodeSize(node, config).h).toBeGreaterThanOrEqual(MIXER_PAD + 4 * MIXER_ROW);
  });
});

describe("autoLayout e meter", () => {
  const graph: Graph = {
    nodes: [
      { id: "in:0", kind: "input", channel: 0 },
      { id: "b", kind: "block", filter: "g" },
      { id: "out:1", kind: "output", channel: 1 },
    ],
    cables: [
      makeCable({ node: "in:0", port: 0 }, { node: "b", port: 0 }, 0),
      makeCable({ node: "b", port: 0 }, { node: "out:1", port: 0 }, 0),
    ],
  };
  it("produce posizioni sulla griglia", () => {
    for (const p of Object.values(autoLayout(graph, config))) {
      expect(p.x % GRID).toBe(0);
      expect(p.y % GRID).toBe(0);
    }
  });
  it("risale ai canali del dispositivo attraverso i blocchi", () => {
    expect(tracePortChannel(graph, "b", "in", 0)).toEqual({ side: "capture", channel: 0 });
    expect(tracePortChannel(graph, "b", "out", 0)).toEqual({ side: "playback", channel: 1 });
    expect(tracePortChannel(graph, "b", "in", 3)).toBeNull();
  });
});

describe("valore principale", () => {
  it("Delay usa l'unità del filtro", () => {
    const d = primaryDef("Delay", { delay: 1, unit: "ms" })!;
    expect(d).toMatchObject({ key: "delay", step: 0.01, fine: 0.001 });
    expect(stepPrimary(d, 1, 1, false)).toBe(1.01);
    expect(stepPrimary(d, 1, -1, true)).toBe(0.999);
    expect(stepPrimary(d, 0, -1, false)).toBe(0); // minimo 0
    expect(primaryDef("Delay", { delay: 1, unit: "mm" })!.step).toBe(0.1);
  });
  it("Gain a passi di 0,5 dB e withPrimary non tocca gli altri parametri", () => {
    const d = primaryDef("Gain", { gain: -3, scale: "dB" })!;
    expect(stepPrimary(d, -3, 1, false)).toBe(-2.5);
    expect(withPrimary(d, { gain: -3, inverted: true }, -4)).toEqual({ gain: -4, inverted: true });
    expect(primaryNumber(d, { gain: -3 })).toBe(-3);
  });
  it("Volume è solo indicato; i tipi con più parametri non hanno valore principale", () => {
    expect(primaryDef("Volume", { fader: "Main" })!.readonly).toBe(true);
    expect(primaryDef("Biquad")).toBeNull();
    expect(primaryDef("Conv")).toBeNull();
    expect(primaryDef("Limiter")!.key).toBe("clip_limit");
    expect(primaryDef("Loudness")!.key).toBe("reference_level");
  });
  it("legge numeri con la virgola e il meno tipografico", () => {
    expect(parsePrimary("−3,5")).toBe(-3.5);
    expect(parsePrimary("")).toBeNull();
    expect(parsePrimary("abc")).toBeNull();
  });
});
