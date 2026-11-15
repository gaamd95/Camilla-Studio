import { LONG_PRESS_MS, TAP_MOVE_PX } from "./gestures.ts";

/** Anello di feedback breve nel punto della pressione lunga (puro DOM, nessuno stato React). */
export function showPressRing(x: number, y: number): void {
  const ring = document.createElement("div");
  ring.className = "press-ring";
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  document.body.appendChild(ring);
  window.setTimeout(() => ring.remove(), 450);
}

/**
 * Su touch (Safari iPadOS non genera "contextmenu" con la pressione lunga) simula il clic destro:
 * dopo ~500 ms senza movimento invia un evento contextmenu all'elemento premuto e annulla il clic
 * successivo. Le zone con `data-own-press` (Pipeline, grafico EQ) gestiscono la pressione da sole.
 */
export function installTouchContextMenu(): () => void {
  let timer: number | null = null;
  let start: { x: number; y: number; id: number } | null = null;
  let swallowClick = false;

  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    start = null;
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse") return;
    if (timer !== null) return cancel(); // secondo dito: niente pressione lunga
    const target = e.target as Element | null;
    if (!target || target.closest("[data-own-press], input[type=text], input[type=number], textarea, select")) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    timer = window.setTimeout(() => {
      const s = start;
      timer = null;
      start = null;
      if (!s) return;
      const el = document.elementFromPoint(s.x, s.y) ?? target;
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: s.x, clientY: s.y, button: 2 });
      if (el.dispatchEvent(ev) === false) {
        // qualcuno ha gestito il menu: niente clic al rilascio
        swallowClick = true;
        showPressRing(s.x, s.y);
        window.setTimeout(() => (swallowClick = false), 1500);
      }
    }, LONG_PRESS_MS);
  };
  const move = (e: PointerEvent) => {
    if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_MOVE_PX) cancel();
  };
  const click = (e: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", cancel, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("click", click, true);
  return () => {
    cancel();
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", cancel, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("click", click, true);
  };
}

/** Blocca lo zoom/scorrimento della pagina di Safari (gesture*) dentro le zone con `data-no-zoom`. */
export function installGestureGuards(): () => void {
  const guard = (e: Event) => {
    if ((e.target as Element | null)?.closest?.("[data-no-zoom]")) e.preventDefault();
  };
  const types = ["gesturestart", "gesturechange", "gestureend"];
  for (const t of types) document.addEventListener(t, guard, { passive: false } as AddEventListenerOptions);
  return () => {
    for (const t of types) document.removeEventListener(t, guard);
  };
}

export const isCoarsePointer = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
