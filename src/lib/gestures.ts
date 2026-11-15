/** Logica pura dei gesti touch: pinch, classificazione tap / pressione lunga / doppio tap, collegamento a tocchi. */

export interface Pt {
  x: number;
  y: number;
}
export interface ViewT {
  x: number;
  y: number;
  k: number;
}

export const TAP_MOVE_PX = 8;
export const LONG_PRESS_MS = 500;
export const TAP_MAX_MS = 350;
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 30;

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export const midpoint = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export interface PinchStart {
  dist: number;
  center: Pt;
  view: ViewT;
}

export function pinchStart(a: Pt, b: Pt, view: ViewT): PinchStart {
  return { dist: Math.max(1, dist(a, b)), center: midpoint(a, b), view };
}

/**
 * Nuova vista per un pinch: lo zoom segue il rapporto delle distanze, il punto del canvas
 * sotto il baricentro iniziale segue il baricentro attuale (quindi due dita che scorrono = pan).
 * Coordinate relative all'area (non allo schermo).
 */
export function pinchView(start: PinchStart, a: Pt, b: Pt, minK: number, maxK: number): ViewT {
  const k = Math.min(maxK, Math.max(minK, start.view.k * (dist(a, b) / start.dist)));
  const c = midpoint(a, b);
  const wx = (start.center.x - start.view.x) / start.view.k;
  const wy = (start.center.y - start.view.y) / start.view.k;
  return { k, x: c.x - wx * k, y: c.y - wy * k };
}

export type Release = "tap" | "long" | "drag";

/** Esito di un tocco rilasciato: spostamento oltre soglia = trascinamento, durata lunga = pressione lunga. */
export function classifyRelease(down: { t: number } & Pt, up: { t: number } & Pt, opts?: { longMs?: number; tapMs?: number; movePx?: number }): Release {
  const move = opts?.movePx ?? TAP_MOVE_PX;
  if (Math.hypot(up.x - down.x, up.y - down.y) > move) return "drag";
  const dt = up.t - down.t;
  if (dt >= (opts?.longMs ?? LONG_PRESS_MS)) return "long";
  return dt <= (opts?.tapMs ?? TAP_MAX_MS) ? "tap" : "tap";
}

/** Il secondo tap è un doppio tap se vicino nel tempo e nello spazio al precedente. */
export function isDoubleTap(prev: ({ t: number } & Pt) | null, cur: { t: number } & Pt, opts?: { ms?: number; px?: number }): boolean {
  if (!prev) return false;
  return cur.t - prev.t <= (opts?.ms ?? DOUBLE_TAP_MS) && Math.hypot(cur.x - prev.x, cur.y - prev.y) <= (opts?.px ?? DOUBLE_TAP_PX);
}

/** Tracker di tap: restituisce true quando il tap registrato completa un doppio tap (e si azzera). */
export function createTapTracker() {
  let prev: ({ t: number } & Pt) | null = null;
  return {
    tap(cur: { t: number } & Pt): boolean {
      const dbl = isDoubleTap(prev, cur);
      prev = dbl ? null : cur;
      return dbl;
    },
    reset() {
      prev = null;
    },
  };
}

// ---- collegamento a tocchi: tocca una porta d'uscita, poi una d'ingresso ----

export interface TapPort {
  node: string;
  port: number;
  side: "in" | "out";
}
export type PendingPort = TapPort | null;
export interface TapConnectResult {
  next: PendingPort;
  connect?: { from: { node: string; port: number }; to: { node: string; port: number } };
}

export function tapPort(pending: PendingPort, tapped: TapPort): TapConnectResult {
  if (!pending) return { next: tapped };
  if (pending.node === tapped.node && pending.port === tapped.port && pending.side === tapped.side) return { next: null };
  if (pending.side === tapped.side || pending.node === tapped.node) return { next: tapped };
  const [o, i] = pending.side === "out" ? [pending, tapped] : [tapped, pending];
  return { next: null, connect: { from: { node: o.node, port: o.port }, to: { node: i.node, port: i.port } } };
}

/** Tap sullo sfondo (o altrove): annulla la porta in attesa. */
export const tapEmpty = (_pending: PendingPort): PendingPort => null;
