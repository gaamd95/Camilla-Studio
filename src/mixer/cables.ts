import type { Mixer } from "../types/camilla.ts";
import { patchCells } from "./patch.ts";

export interface Pt {
  x: number;
  y: number;
}

export interface CableLayoutOpts {
  width: number;
  nodeW: number;
  nodeH: number;
  pitch: number;
  pad: number;
  badgeW: number;
  badgeH: number;
}

export const CABLE_OPTS: CableLayoutOpts = {
  width: 900,
  nodeW: 132,
  nodeH: 48,
  pitch: 92,
  pad: 24,
  badgeW: 78,
  badgeH: 24,
};

export interface CableInfo {
  key: string;
  dest: number;
  channel: number;
  db: number;
  inverted: boolean;
  mute: boolean;
  rowMute: boolean;
  /** Cavo spento (mute sorgente o uscita). */
  muted: boolean;
}

export interface CableGeom extends CableInfo {
  from: Pt;
  to: Pt;
  badge: Pt;
  t: number;
}

export interface CableLayout {
  width: number;
  height: number;
  /** Rettangoli dei nodi (angolo in alto a sinistra). */
  inputs: Pt[];
  outputs: Pt[];
  cables: CableGeom[];
}

export type Hover = { side: "in" | "out"; index: number } | null;

/** Elenco dei cavi (incroci collegati) con guadagni e flag. */
export function cableList(mixer: Mixer): CableInfo[] {
  const out: CableInfo[] = [];
  for (const row of patchCells(mixer)) {
    for (const c of row) {
      if (!c.connected) continue;
      out.push({
        key: `${c.dest}:${c.channel}`,
        dest: c.dest,
        channel: c.channel,
        db: c.db,
        inverted: c.inverted,
        mute: c.mute,
        rowMute: c.rowMute,
        muted: c.mute || c.rowMute,
      });
    }
  }
  return out;
}

/** Punto della Bézier cubica come in cablePath (graph/model.ts). */
export function cableAt(from: Pt, to: Pt, t: number): Pt {
  const dx = Math.max(36, Math.abs(to.x - from.x) / 2);
  const c1 = { x: from.x + dx, y: from.y };
  const c2 = { x: to.x - dx, y: to.y };
  const u = 1 - t;
  const f = (a: number, b: number, c: number, d: number) =>
    u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: f(from.x, c1.x, c2.x, to.x), y: f(from.y, c1.y, c2.y, to.y) };
}

/** Separazione normalizzata fra due badge: >= 1 significa nessuna sovrapposizione. */
export function badgeSeparation(a: Pt, b: Pt, o: Pick<CableLayoutOpts, "badgeW" | "badgeH">): number {
  return Math.max(Math.abs(a.x - b.x) / o.badgeW, Math.abs(a.y - b.y) / o.badgeH);
}

/** Posizioni dei nodi, dei cavi e dei badge (senza sovrapposizioni dove possibile). */
export function cableLayout(mixer: Mixer, opts: CableLayoutOpts = CABLE_OPTS): CableLayout {
  const { width, nodeW, nodeH, pitch, pad } = opts;
  const nIn = mixer.channels.in;
  const nOut = mixer.channels.out;
  const colH = (n: number) => (n === 0 ? 0 : (n - 1) * pitch + nodeH);
  const inner = Math.max(colH(nIn), colH(nOut));
  const height = inner + pad * 2;
  const col = (n: number, x: number): Pt[] => {
    const top = pad + (inner - colH(n)) / 2;
    return Array.from({ length: n }, (_, i) => ({ x, y: top + i * pitch }));
  };
  const inputs = col(nIn, 0);
  const outputs = col(nOut, width - nodeW);
  const infos = cableList(mixer);
  const placed: Pt[] = [];
  const cables: CableGeom[] = [];

  // per ogni cavo: t base distribuito per indice sorgente fra 0.35 e 0.65
  const perDest = new Map<number, CableInfo[]>();
  for (const c of infos) perDest.set(c.dest, [...(perDest.get(c.dest) ?? []), c]);
  const baseT = (c: CableInfo) => {
    const group = perDest.get(c.dest) ?? [c];
    const k = group.findIndex((g) => g.channel === c.channel);
    return group.length < 2 ? 0.5 : 0.35 + (0.3 * k) / (group.length - 1);
  };

  for (const c of infos) {
    const a = inputs[c.channel]!;
    const b = outputs[c.dest]!;
    const from = { x: a.x + nodeW, y: a.y + nodeH / 2 };
    const to = { x: b.x, y: b.y + nodeH / 2 };
    const base = baseT(c);
    let best = base;
    let bestScore = -Infinity;
    for (let t = 0.22; t <= 0.78 + 1e-9; t += 0.02) {
      const p = cableAt(from, to, t);
      let sep = Infinity;
      for (const q of placed) sep = Math.min(sep, badgeSeparation(p, q, opts));
      const score = Math.min(sep, 1.15) - Math.abs(t - base) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    const badge = cableAt(from, to, best);
    placed.push(badge);
    cables.push({ ...c, from, to, badge, t: best });
  }
  return { width, height, inputs, outputs, cables };
}

/** Filtra i cavi evidenziati dall'hover su un nodo (null = tutti attivi). */
export function activeCables<T extends { dest: number; channel: number }>(cables: T[], hover: Hover): T[] {
  if (!hover) return cables;
  return cables.filter((c) => (hover.side === "in" ? c.channel === hover.index : c.dest === hover.index));
}

/** Indice dell'uscita sotto il punto (nodo o suo bordo di cattura), altrimenti -1. */
export function hitOutput(layout: CableLayout, p: Pt, opts: CableLayoutOpts = CABLE_OPTS): number {
  const slack = (opts.pitch - opts.nodeH) / 2;
  return layout.outputs.findIndex(
    (o) => p.x >= o.x - opts.nodeW / 2 && p.y >= o.y - slack && p.y <= o.y + opts.nodeH + slack,
  );
}
