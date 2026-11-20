import { describe, expect, it } from "vitest";
import { applyCompiled, compileGraph, graphFromConfig } from "../../src/graph/compile.ts";
import {
  channelsInto,
  connectPorts,
  deleteNode,
  insertOnCable,
  liftBlock,
  moveCableEnd,
  removeCable,
  renameRef,
  setBlockPorts,
} from "../../src/graph/edit.ts";
import { autoLayout, makeCable, nodeSize, portCounts, portPoint } from "../../src/graph/model.ts";
import type { Graph } from "../../src/graph/model.ts";
import { computeChannelChain, outputChannelCount, stepChannels, channelCounts } from "../../src/eq/chain.ts";
import { deleteFilterEverywhere, duplicateFilter, renameFilter, setMixerChannelCounts } from "../../src/pipeline/edit.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

const GRID = [100, 1000, 10000];

const chainSignature = (config: CamillaConfig, channel: number) =>
  computeChannelChain(config, channel, GRID).items.map((i) => ({
    name: i.name,
    kind: i.kind,
    bypassed: i.bypassed,
    response: JSON.stringify(i.response),
  }));

/** Per ogni canale, la sequenza (filtro) in ordine di pipeline, risolvendo i canali di ogni step. */
function flat(config: CamillaConfig): string[][] {
  const counts = channelCounts(config);
  const out: string[][] = Array.from({ length: outputChannelCount(config) }, () => []);
  // dopo l'ultimo mixer i canali sono quelli di uscita: basta guardare gli step che li toccano
  (config.pipeline ?? []).forEach((step, i) => {
    if (step.type === "Filter") {
      for (const c of stepChannels(step, counts[i])) for (const n of step.names) out[c]?.push(`${i >= 0 ? "" : ""}${n}`);
    }
  });
  return out;
}

const firstFilter = (g: Graph, name: string) => g.nodes.find((n) => n.filter === name)!;

describe("graphFromConfig + compileGraph", () => {
  it("la config di esempio fa il giro completo senza cambiare la risposta dei canali", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const result = compileGraph(graph, config);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const rebuilt = applyCompiled(config, result);
    for (let c = 0; c < outputChannelCount(config); c++) {
      expect(chainSignature(rebuilt, c)).toEqual(chainSignature(config, c));
    }
    expect(flat(rebuilt)).toEqual(flat(config));
    // gli step sono 1 per blocco, con i canali risolti
    expect(rebuilt.pipeline!.filter((s) => s.type === "Mixer")).toHaveLength(1);
    expect(Object.keys(rebuilt.filters!).sort()).toEqual(Object.keys(config.filters!).sort());
  });

  it("conserva descrizione e campi sconosciuti degli step originali", () => {
    const config = sampleConfig();
    const steps = config.pipeline as unknown as Array<Record<string, unknown>>;
    steps[0].description = "mix iniziale";
    const fi = steps.findIndex((s) => s.type === "Filter");
    steps[fi].description = "nota filtro";
    steps[fi].custom = 42;
    const compiled = compileGraph(graphFromConfig(config), config);
    expect(compiled.pipeline[0]).toMatchObject({ type: "Mixer", description: "mix iniziale" });
    const name = (steps[fi].names as string[])[0];
    const out = compiled.pipeline.find((s) => s.type === "Filter" && s.names[0] === name) as unknown as Record<string, unknown>;
    expect(out).toMatchObject({ description: "nota filtro", custom: 42 });
  });

  it("l'ordine degli step segue quello originale quando possibile", () => {
    const config = sampleConfig();
    const compiled = compileGraph(graphFromConfig(config), config);
    expect(compiled.pipeline[0]).toMatchObject({ type: "Mixer", name: "Mixer" });
    const low = compiled.pipeline.findIndex((s) => s.type === "Filter" && s.names[0] === "low_Boost");
    expect(compiled.pipeline[low]).toMatchObject({ channels: [0, 1, 2, 3] });
  });

  it("un blocco libero collegato ai cavi L e R diventa uno step su [0,1] nel punto giusto", () => {
    const config: CamillaConfig = sampleConfig();
    config.filters!.delay_nuovo = { type: "Delay", description: null, parameters: { delay: 2, unit: "ms", subsample: false } };
    let graph = graphFromConfig(config);
    const delay = graph.nodes.find((n) => n.filter === "delay_nuovo")!;
    const mixer = graph.nodes.find((n) => n.kind === "mixer")!;
    // inserito sul cavo del canale 0 (mixer -> Left_fir)
    const cableL = graph.cables.find((c) => c.from.node === mixer.id && c.channel === 0)!;
    graph = setBlockPorts(graph, delay.id, 2);
    graph = insertOnCable(graph, delay.id, cableL.id)!;
    // il cavo del canale 1 viene spostato sul delay, poi il delay torna su Right_Fir
    const cableR = graph.cables.find((c) => c.from.node === mixer.id && c.channel === 1)!;
    const right = firstFilter(graph, "Right_Fir");
    const moved = moveCableEnd(graph, config, cableR.id, "to", { node: delay.id, port: 1 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const back = connectPorts(moved.graph, config, { node: delay.id, port: 1 }, { node: right.id, port: 0 });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(channelsInto(back.graph, delay.id)).toEqual([0, 1]);

    const result = compileGraph(back.graph, config);
    expect(result.errors).toEqual([]);
    const idx = result.pipeline.findIndex((s) => s.type === "Filter" && s.names[0] === "delay_nuovo");
    expect(result.pipeline[idx]).toMatchObject({ type: "Filter", channels: [0, 1], names: ["delay_nuovo"] });
    const mixerIdx = result.pipeline.findIndex((s) => s.type === "Mixer");
    const leftIdx = result.pipeline.findIndex((s) => s.type === "Filter" && s.names[0] === "Left_fir");
    const rightIdx = result.pipeline.findIndex((s) => s.type === "Filter" && s.names[0] === "Right_Fir");
    expect(mixerIdx).toBeLessThan(idx);
    expect(idx).toBeLessThan(leftIdx);
    expect(idx).toBeLessThan(rightIdx);
    // la risposta di L e R contiene il delay all'inizio, quella dei sub no
    const rebuilt = applyCompiled(config, result);
    expect(chainSignature(rebuilt, 0).map((i) => i.name)).toContain("delay_nuovo");
    expect(chainSignature(rebuilt, 1).map((i) => i.name)).toContain("delay_nuovo");
    expect(chainSignature(rebuilt, 2).map((i) => i.name)).not.toContain("delay_nuovo");
  });

  it("un blocco non collegato resta tra i filtri ma non entra nella pipeline", () => {
    const config = sampleConfig();
    config.filters!.libero = { type: "Gain", description: null, parameters: { gain: 1 } };
    const graph = graphFromConfig(config);
    expect(graph.cables.some((c) => c.from.node.includes("libero") || c.to.node.includes("libero"))).toBe(false);
    const result = compileGraph(graph, config);
    expect(result.ok).toBe(true);
    expect(result.filters.libero).toBeDefined();
    expect(JSON.stringify(result.pipeline)).not.toContain("libero");
  });

  it("un canale che si divide senza mixer è un errore sul cavo", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const a = firstFilter(graph, "Left_fir");
    const b = firstFilter(graph, "Right_Fir");
    const cable = graph.cables.find((c) => c.from.node === a.id && c.channel === 0)!;
    const extra = makeCable(cable.from, { node: b.id, port: 0 }, 0);
    const result = compileGraph({ ...graph, cables: [...graph.cables, extra] }, config);
    expect(result.ok).toBe(false);
    expect(result.errors.find((e) => e.cableId === extra.id)?.message).toContain("dividere");
  });

  it("due cavi dello stesso canale nella stessa porta sono un errore", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const gain = firstFilter(graph, "Left_gain");
    const fir = firstFilter(graph, "Left_fir");
    const stray = makeCable({ node: "in:0", port: 0 }, { node: gain.id, port: 0 }, 0);
    const result = compileGraph({ ...graph, cables: [...graph.cables, stray] }, config);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.cableId === stray.id || e.nodeId === fir.id)).toBe(true);
  });

  it("un ciclo isolato è un errore sul cavo che lo chiude", () => {
    const config = sampleConfig();
    config.filters!.X = { type: "Gain", description: null, parameters: { gain: 0 } };
    config.filters!.Y = { type: "Gain", description: null, parameters: { gain: 0 } };
    const graph = graphFromConfig(config);
    const x = firstFilter(graph, "X");
    const y = firstFilter(graph, "Y");
    const loop = [
      makeCable({ node: x.id, port: 0 }, { node: y.id, port: 0 }, 0),
      makeCable({ node: y.id, port: 0 }, { node: x.id, port: 0 }, 0),
    ];
    const result = compileGraph({ ...graph, cables: [...graph.cables, ...loop] }, config);
    expect(result.ok).toBe(false);
    expect(result.pipeline).toEqual([]);
    expect(result.errors.some((e) => e.message.includes("Ciclo") && loop.some((c) => c.id === e.cableId))).toBe(true);
  });

  it("canali che attraversano due blocchi in ordine opposto sono ordini incompatibili", () => {
    const config = sampleConfig();
    // A e B su L e R: L passa A poi B, R passa B poi A
    config.filters!.A = { type: "Gain", description: null, parameters: { gain: 0 } };
    config.filters!.B = { type: "Gain", description: null, parameters: { gain: 0 } };
    const graph: Graph = {
      nodes: [
        { id: "in:0", kind: "input", channel: 0 },
        { id: "in:1", kind: "input", channel: 1 },
        { id: "f:A", kind: "block", filter: "A", ports: 2 },
        { id: "f:B", kind: "block", filter: "B", ports: 2 },
        { id: "out:0", kind: "output", channel: 0 },
        { id: "out:1", kind: "output", channel: 1 },
      ],
      cables: [
        makeCable({ node: "in:0", port: 0 }, { node: "f:A", port: 0 }, 0),
        makeCable({ node: "f:A", port: 0 }, { node: "f:B", port: 0 }, 0),
        makeCable({ node: "f:B", port: 0 }, { node: "out:0", port: 0 }, 0),
        makeCable({ node: "in:1", port: 0 }, { node: "f:B", port: 1 }, 1),
        makeCable({ node: "f:B", port: 1 }, { node: "f:A", port: 1 }, 1),
        makeCable({ node: "f:A", port: 1 }, { node: "out:1", port: 0 }, 1),
      ],
    };
    const small: CamillaConfig = { ...config, devices: { ...config.devices, playback: { ...config.devices.playback, channels: 2 } }, mixers: {}, pipeline: [] };
    const result = compileGraph(graph, small);
    expect(result.ok).toBe(false);
    expect(result.errors[0].message).toContain("incompatibile");
    expect(result.errors[0].cableId).toBeDefined();
  });

  it("un canale che entra in un blocco e non ne esce è un errore sul cavo d'ingresso", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const gain = firstFilter(graph, "Left_gain");
    const out = graph.cables.find((c) => c.from.node === gain.id && c.channel === 0)!;
    const result = compileGraph({ ...graph, cables: graph.cables.filter((c) => c.id !== out.id) }, config);
    expect(result.ok).toBe(false);
    const incoming = graph.cables.find((c) => c.to.node === gain.id)!;
    expect(result.errors.some((e) => e.cableId === incoming.id)).toBe(true);
    const next = graph.cables.find((c) => c.from.node === out.to.node && c.channel === 0)!;
    expect(result.errors.some((e) => e.cableId === next.id)).toBe(true);
  });

  it("un processor deve ricevere tutti i canali", () => {
    const config = sampleConfig();
    config.processors = { comp: { type: "Compressor", description: null, parameters: { channels: 4 } } };
    const graph = graphFromConfig(config);
    expect(compileGraph(graph, config).ok).toBe(true);
    // il processor è libero: collegarlo solo a un canale non basta
    const comp = graph.nodes.find((n) => n.processor === "comp")!;
    const mixer = graph.nodes.find((n) => n.kind === "mixer")!;
    const cable = graph.cables.find((c) => c.from.node === mixer.id && c.channel === 0)!;
    const partial = insertOnCable(graph, comp.id, cable.id)!;
    const result = compileGraph(partial, config);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.nodeId === comp.id)).toBe(true);
  });

  it("tutti i canali devono passare per gli stessi mixer", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    // L va direttamente all'uscita 0 senza passare dal mixer
    const bypass = makeCable({ node: "in:0", port: 0 }, { node: "out:0", port: 0 }, 0);
    const cables = graph.cables.filter((c) => !(c.to.node === "out:0"));
    const gain = firstFilter(graph, "Top_Delay");
    void gain;
    const result = compileGraph({ ...graph, cables: [...cables, bypass] }, config);
    expect(result.ok).toBe(false);
  });
});

describe("modifiche al grafo", () => {
  it("insertOnCable mette un blocco libero in mezzo a un cavo e solo se è libero", () => {
    const config = sampleConfig();
    config.filters!.extra = { type: "Gain", description: null, parameters: { gain: 0 } };
    const graph = graphFromConfig(config);
    const extra = firstFilter(graph, "extra");
    const cable = graph.cables.find((c) => c.to.node === "out:0")!;
    const next = insertOnCable(graph, extra.id, cable.id)!;
    expect(next.cables.find((c) => c.id === cable.id)).toBeUndefined();
    expect(channelsInto(next, extra.id)).toEqual([0]);
    const result = compileGraph(next, config);
    expect(result.errors).toEqual([]);
    // L'ultimo step del canale 0 è il nuovo blocco
    const rebuilt = applyCompiled(config, result);
    expect(chainSignature(rebuilt, 0).at(-1)?.name).toBe("extra");
    expect(insertOnCable(next, extra.id, cable.id)).toBeNull();
  });

  it("liftBlock stacca un blocco e ricollega i vicini", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const gain = firstFilter(graph, "Left_gain");
    const lifted = liftBlock(graph, gain.id);
    expect(lifted.cables.some((c) => c.from.node === gain.id || c.to.node === gain.id)).toBe(false);
    const result = compileGraph(lifted, config);
    expect(result.errors).toEqual([]);
    expect(JSON.stringify(result.pipeline)).not.toContain('"Left_gain"');
    const deleted = deleteNode(graph, gain.id);
    expect(compileGraph(deleted, config).ok).toBe(true);
  });

  it("staccare un cavo lascia il grafo da completare", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const cable = graph.cables.find((c) => c.to.node === "out:1")!;
    const result = compileGraph(removeCable(graph, cable.id), config);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.nodeId === "out:1")).toBe(true);
  });

  it("collegare una porta con più canali crea un cavo per canale, scartando quelli non accettati", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    const boost = firstFilter(graph, "low_Boost");
    expect(channelsInto(graph, boost.id)).toEqual([0, 1, 2, 3]);
    const bad = connectPorts(graph, config, { node: "in:0", port: 0 }, { node: "out:1", port: 0 });
    expect(bad.ok).toBe(false);
  });

  it("renameRef e renameFilter aggiornano i riferimenti", () => {
    const config = sampleConfig();
    const renamed = renameFilter(config, "Left_gain", "Gain sinistro")!;
    expect(renamed.filters!["Gain sinistro"]).toBeDefined();
    expect(renamed.filters!.Left_gain).toBeUndefined();
    expect(JSON.stringify(renamed.pipeline)).toContain("Gain sinistro");
    expect(JSON.stringify(renamed.pipeline)).not.toContain('"Left_gain"');
    expect(renameFilter(config, "Left_gain", "Right_Gain")).toBeNull();
    expect(renameFilter(config, "Left_gain", " ")).toBeNull();

    const graph = graphFromConfig(config);
    const { graph: g2, idMap } = renameRef(graph, "filter", "Left_gain", "Gain sinistro");
    const node = g2.nodes.find((n) => n.filter === "Gain sinistro")!;
    expect(Object.values(idMap)).toEqual([node.id]);
    expect(g2.cables.every((c) => g2.nodes.some((n) => n.id === c.from.node) && g2.nodes.some((n) => n.id === c.to.node))).toBe(true);
    const result = compileGraph(g2, renamed);
    expect(result.errors).toEqual([]);
    for (let c = 0; c < 4; c++) {
      expect(chainSignature(applyCompiled(renamed, result), c).map((i) => i.name)).toEqual(
        chainSignature(renamed, c).map((i) => i.name),
      );
    }
  });

  it("duplicateFilter, deleteFilterEverywhere e setMixerChannelCounts", () => {
    const config = sampleConfig();
    const dup = duplicateFilter(config, "Left_gain")!;
    expect(dup.name).toBe("Left_gain_copia");
    expect(dup.config.filters![dup.name]).toEqual(config.filters!.Left_gain);
    expect(dup.config.filters![dup.name]).not.toBe(config.filters!.Left_gain);

    const gone = deleteFilterEverywhere(config, "Top_Delay");
    expect(gone.filters!.Top_Delay).toBeUndefined();
    expect(JSON.stringify(gone.pipeline)).not.toContain("Top_Delay");
    expect(gone.pipeline!.every((s) => s.type !== "Filter" || s.names.length > 0)).toBe(true);

    const smaller = setMixerChannelCounts(config, "Mixer", 1, 2);
    expect(smaller.mixers!.Mixer.channels).toEqual({ in: 1, out: 2 });
    expect(smaller.mixers!.Mixer.mapping.every((m) => m.dest < 2 && m.sources.every((s) => s.channel < 1))).toBe(true);
    expect(setMixerChannelCounts(config, "Mixer", 2, 4)).toBe(config);
  });

  it("autoLayout dà una posizione a ogni nodo, anche ai blocchi liberi", () => {
    const config = sampleConfig();
    config.filters!.libero = { type: "Gain", description: null, parameters: { gain: 1 } };
    const graph = graphFromConfig(config);
    const layout = autoLayout(graph, config);
    for (const n of graph.nodes) expect(layout[n.id]).toBeDefined();
    const lib = graph.nodes.find((n) => n.filter === "libero")!;
    const maxActiveY = Math.max(...graph.nodes.filter((n) => n.id !== lib.id).map((n) => layout[n.id].y));
    expect(layout[lib.id].y).toBeGreaterThan(maxActiveY);
  });
});

describe("firme di struttura", () => {
  it("ignorano parametri e mappature, non i nomi né la pipeline", async () => {
    const { configStructureSig, compiledStructureSig } = await import("../../src/graph/compile.ts");
    const config = sampleConfig();
    const base = configStructureSig(config);
    const tweaked = sampleConfig();
    (tweaked.filters!.Left_gain.parameters as { gain: number }).gain = -9;
    tweaked.mixers!.Mixer.mapping[0].sources[0].gain = -6;
    expect(configStructureSig(tweaked)).toBe(base);
    const renamed = renameFilter(config, "Left_gain", "altro")!;
    expect(configStructureSig(renamed)).not.toBe(base);
    const a = compiledStructureSig(compileGraph(graphFromConfig(config), config));
    const b = compiledStructureSig(compileGraph(graphFromConfig(tweaked), tweaked));
    expect(a).toBe(b);
  });
});

describe("blocchi multicanale", () => {
  const twoPort = () => {
    const config = sampleConfig();
    config.filters!.dl = { type: "Delay", description: null, parameters: { delay: 2, unit: "ms", subsample: false } };
    let graph = graphFromConfig(config);
    const node = graph.nodes.find((n) => n.filter === "dl")!;
    graph = setBlockPorts(graph, node.id, 2);
    return { config, graph, node };
  };

  it("graphFromConfig dà a ogni blocco tante porte quanti i canali dello step", () => {
    const config = sampleConfig();
    const graph = graphFromConfig(config);
    expect(firstFilter(graph, "low_Boost").ports).toBe(4);
    expect(firstFilter(graph, "Sub_Tot_GAIN").ports).toBe(2);
    expect(graphFromConfig(config).nodes.map((n) => n.id)).toEqual(graph.nodes.map((n) => n.id));
    const node = firstFilter(graph, "low_Boost");
    expect(portCounts(node, config)).toEqual({ inputs: 4, outputs: 4 });
    expect(nodeSize(node, config).h).toBeGreaterThan(56);
    expect(portPoint(node, config, { x: 0, y: 0 }, "in", 1).y).toBeLessThan(portPoint(node, config, { x: 0, y: 0 }, "in", 2).y);
  });

  it("un blocco a 2 porte con L e R diventa uno step su [0,1]", () => {
    const { config, graph, node } = twoPort();
    const lc = graph.cables.find((c) => c.channel === 0 && c.to.node === firstFilter(graph, "Left_fir").id)!;
    const rc = graph.cables.find((c) => c.channel === 1 && c.to.node === firstFilter(graph, "Right_Fir").id)!;
    let g = insertOnCable(graph, node.id, lc.id)!;
    const moved = moveCableEnd(g, config, rc.id, "to", { node: node.id, port: 1 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    // porta 1 entra ma non esce: da completare
    const partial = compileGraph(moved.graph, config);
    expect(partial.ok).toBe(false);
    expect(partial.errors.some((e) => e.nodeId === node.id && e.port === 1)).toBe(true);
    const done = connectPorts(moved.graph, config, { node: node.id, port: 1 }, { node: firstFilter(graph, "Right_Fir").id, port: 0 });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    const result = compileGraph(done.graph, config);
    expect(result.errors).toEqual([]);
    expect(result.pipeline.find((s) => s.type === "Filter" && s.names[0] === "dl")).toMatchObject({ channels: [0, 1] });
  });

  it("lo stesso canale su due porte di un blocco è un errore", () => {
    const { config, graph, node } = twoPort();
    const cables = [
      makeCable({ node: "in:0", port: 0 }, { node: node.id, port: 0 }, 0),
      makeCable({ node: "in:0", port: 0 }, { node: node.id, port: 1 }, 0),
      makeCable({ node: node.id, port: 0 }, { node: "out:0", port: 0 }, 0),
      makeCable({ node: node.id, port: 1 }, { node: "out:1", port: 0 }, 0),
    ];
    const base = { nodes: graph.nodes, cables: [] };
    const result = compileGraph({ ...base, cables }, config);
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    // via connectPorts non si può nemmeno creare
    const g = { ...base, cables: cables.slice(0, 1) };
    expect(connectPorts(g, config, { node: "in:0", port: 0 }, { node: node.id, port: 1 }).ok).toBe(false);
    // stesso canale su due porte, ma collegate singolarmente
    const dup = compileGraph(
      {
        ...base,
        cables: [
          makeCable({ node: "in:0", port: 0 }, { node: node.id, port: 0 }, 0),
          makeCable({ node: node.id, port: 0 }, { node: "out:0", port: 0 }, 0),
          makeCable({ node: "in:1", port: 0 }, { node: node.id, port: 1 }, 1),
          makeCable({ node: node.id, port: 1 }, { node: "out:0", port: 0 }, 1),
        ],
      },
      config,
    );
    expect(dup.ok).toBe(false);
  });

  it("setBlockPorts: aggiunge porte vuote, toglie le ultime con i loro cavi", () => {
    const { graph, node } = twoPort();
    const wired = {
      ...graph,
      cables: [
        makeCable({ node: "in:0", port: 0 }, { node: node.id, port: 1 }, 0),
        makeCable({ node: node.id, port: 1 }, { node: "out:0", port: 0 }, 0),
      ],
    };
    const grown = setBlockPorts(wired, node.id, 4);
    expect(grown.nodes.find((n) => n.id === node.id)?.ports).toBe(4);
    expect(grown.cables).toHaveLength(2);
    const shrunk = setBlockPorts(grown, node.id, 1);
    expect(shrunk.nodes.find((n) => n.id === node.id)?.ports).toBe(1);
    expect(shrunk.cables).toHaveLength(0);
    expect(setBlockPorts(shrunk, node.id, 0).nodes.find((n) => n.id === node.id)?.ports).toBe(1);
  });

  it("insertOnCable usa la prima coppia di porte libere di un blocco multiporta", () => {
    const { config, graph, node } = twoPort();
    const l = graph.cables.find((c) => c.to.node === "out:0")!;
    const r = graph.cables.find((c) => c.to.node === "out:1")!;
    const first = insertOnCable(graph, node.id, l.id)!;
    expect(first.cables.some((c) => c.to.node === node.id && c.to.port === 0 && c.channel === 0)).toBe(true);
    const second = insertOnCable(first, node.id, r.id)!;
    expect(second.cables.some((c) => c.to.node === node.id && c.to.port === 1 && c.channel === 1)).toBe(true);
    expect(compileGraph(second, config).errors).toEqual([]);
    // pieno
    const extra = graph.cables.find((c) => c.to.node === "out:2")!;
    expect(insertOnCable(second, node.id, extra.id)).toBeNull();
    // liftBlock ricollega per porta
    expect(compileGraph(liftBlock(second, node.id), config).ok).toBe(true);
  });
});

describe("entità nel grafo (issue #8)", () => {
  const demo = async (): Promise<CamillaConfig> => {
    const { readFileSync } = await import("node:fs");
    const YAML = (await import("yaml")).default;
    return YAML.parse(readFileSync(new URL("../../scripts/demo/demo.yml", import.meta.url), "utf8")) as CamillaConfig;
  };
  const shape = (c: CamillaConfig) =>
    (c.pipeline ?? []).map((s) => (s.type === "Filter" ? [s.description ?? null, s.names] : [s.type, s.name]));

  it("i blocchi di uno step Filter ricordano la loro entità", async () => {
    const graph = graphFromConfig(await demo());
    const sub = graph.nodes.filter((n) => n.filter?.startsWith("Sub_"));
    expect(new Set(sub.map((n) => n.entity)).size).toBe(1);
    expect(firstFilter(graph, "R_HP").entity).not.toBe(sub[0].entity);
  });

  it("il giro completo conserva le entità: stessi step, nomi e filtri in ordine", async () => {
    const config = await demo();
    const result = compileGraph(graphFromConfig(config), config);
    expect(result.errors).toEqual([]);
    expect(shape(applyCompiled(config, result))).toEqual(shape(config));
  });

  it("dopo una modifica nel grafo le entità restano intere", async () => {
    const config = await demo();
    config.filters!.extra = { type: "Gain", description: null, parameters: { gain: 0 } };
    const graph = graphFromConfig(config);
    const cable = graph.cables.find((c) => c.to.node === "out:3")!; // dopo l'entità Aux
    const next = insertOnCable(graph, firstFilter(graph, "extra").id, cable.id)!;
    const result = compileGraph(next, config);
    expect(result.errors).toEqual([]);
    const rebuilt = applyCompiled(config, result);
    expect(shape(rebuilt)).toEqual([...shape(config), [null, ["extra"]]]);
  });

  it("un blocco tolto da un'entità divide solo quella; le altre restano", async () => {
    const config = await demo();
    const graph = graphFromConfig(config);
    const lifted = liftBlock(graph, firstFilter(graph, "Sub_Delay").id);
    const rebuilt = applyCompiled(config, compileGraph(lifted, config));
    const sub = (rebuilt.pipeline ?? []).filter((s) => s.type === "Filter" && s.description === "Sub");
    expect(sub.map((s) => (s.type === "Filter" ? s.names : []))).toEqual([["Sub_LP", "Sub_PEQ_1", "Sub_Gain", "Sub_PEQ_2"]]);
    expect(shape(rebuilt).find((s) => s[0] === "Front R")).toEqual(["Front R", ["R_HP", "R_PEQ_1", "R_Shelf", "R_Delay"]]);
  });
});

describe("cavo lasciato sulla porta libera di un blocco (inserimento)", () => {
  it("insertOnCableAt mette il blocco in mezzo al cavo sulla porta scelta", async () => {
    const { freePortPair, insertOnCableAt } = await import("../../src/graph/edit.ts");
    const config = sampleConfig();
    config.filters!.extra = { type: "Gain", description: null, parameters: { gain: 0 } };
    const graph = graphFromConfig(config);
    const extra = firstFilter(graph, "extra");
    const cable = graph.cables.find((c) => c.to.node === "out:0")!;
    expect(freePortPair(graph, extra.id, 0)).toBe(true);
    const next = insertOnCableAt(graph, extra.id, cable.id, 0)!;
    expect(next.cables.find((c) => c.id === cable.id)).toBeUndefined();
    expect(channelsInto(next, extra.id)).toEqual([0]);
    expect(next.cables.some((c) => c.from.node === extra.id && c.to.node === "out:0")).toBe(true);
    const rebuilt = applyCompiled(config, compileGraph(next, config));
    expect(chainSignature(rebuilt, 0).at(-1)?.name).toBe("extra");
    // porta ormai occupata, o blocco che è già un capo del cavo: niente
    expect(freePortPair(next, extra.id, 0)).toBe(false);
    expect(insertOnCableAt(next, extra.id, next.cables.find((c) => c.to.node === "out:0")!.id, 0)).toBeNull();
  });
});
