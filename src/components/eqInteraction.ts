import { useCallback, useRef } from "react";
import { adjustWidth, withFreqGain } from "../eq/nodes.ts";
import type { EqNode, FilterParameters } from "../eq/nodes.ts";
import { dbOfY, freqOfX, nodeAt, nodeDb, xOfFreq, yOfDb } from "../eq/plot.ts";
import type { NodeView } from "../eq/plot.ts";
import { beginGesture, endGesture, previewParameters } from "../state/eq.ts";
import type { GraphApi } from "./EqGraph.tsx";
import { createWheelClassifier } from "../lib/wheel.ts";

/**
 * Gestione del puntatore sul grafico (pointer events: mouse, penna e dita).
 *
 * - trascinamento di un nodo: X = frequenza, Y = guadagno; Shift = regolazione fine;
 * - rotella sul nodo, Alt + trascinamento verticale, o pizzico con due dita:
 *   Q / banda / pendenza / ordine;
 * - doppio clic (o doppio tocco) su un'area vuota: nuovo nodo;
 * - clic destro o pressione prolungata su un nodo: menu.
 *
 * Le posizioni vengono applicate una volta per fotogramma (requestAnimationFrame);
 * l'invio a CamillaDSP è coalescente, quindi non serve altro freno.
 */

export interface EqInteractionHandlers {
  onSelect: (name: string | null) => void;
  onAdd: (freq: number, gain: number) => void;
  onMenu: (name: string, clientX: number, clientY: number) => void;
  /** Sola lettura: niente trascinamento, rotella, aggiunta o menu. */
  readOnly?: boolean;
  /** Chiamata quando un'azione di modifica viene rifiutata per la sola lettura. */
  onRefuse?: () => void;
}

const HIT_RADIUS_MOUSE = 14;
const HIT_RADIUS_TOUCH = 26;
const DRAG_THRESHOLD = 3;
const FINE_FACTOR = 0.2;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 24;
const LONG_PRESS_MS = 550;
/** Pixel di trascinamento verticale con Alt per un passo di larghezza. */
const ALT_PIXELS_PER_STEP = 8;
/** Fine della serie di colpi di rotella: una sola voce di cronologia. */
const WHEEL_GESTURE_MS = 700;

interface Drag {
  pointerId: number;
  name: string;
  /** Posizione virtuale del nodo (con Shift si muove più piano del puntatore). */
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  travelled: number;
  moved: boolean;
  /** Passi di larghezza accumulati (Alt o pizzico) e nodo da cui sono partiti. */
  widthSteps: number;
  widthFrom: EqNode | null;
  longPress: ReturnType<typeof setTimeout> | null;
}

export function useEqInteraction(handlers: EqInteractionHandlers): (api: GraphApi) => () => void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  return useCallback((api: GraphApi) => {
    const { canvas, ui } = api;
    let drag: Drag | null = null;
    /** Bloccato: punto in cui si è premuto su un nodo, per avvisare se si prova a trascinarlo. */
    let lockedPress: { x: number; y: number } | null = null;
    let pending: { name: string; parameters: FilterParameters } | null = null;
    let lastEmptyDown: { time: number; x: number; y: number } | null = null;
    let wheelTimer: ReturnType<typeof setTimeout> | null = null;
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { startDistance: number; startSteps: number } | null = null;

    const local = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const hit = (x: number, y: number, touch: boolean): NodeView | null => {
      const scene = api.scene();
      return scene ? nodeAt(scene.views, scene.scale, x, y, touch ? HIT_RADIUS_TOUCH : HIT_RADIUS_MOUSE) : null;
    };
    /** Parametri e nodo correnti, compresa l'eventuale modifica non ancora disegnata. */
    const current = (name: string): { parameters: FilterParameters; view: NodeView } | null => {
      const scene = api.scene();
      const view = scene?.views.find((v) => v.node.name === name);
      const filter = scene?.config.filters?.[name];
      if (!scene || !view || !filter) return null;
      const parameters =
        pending?.name === name ? pending.parameters : (filter.parameters as unknown as FilterParameters);
      return { parameters, view };
    };
    const flush = () => {
      if (!pending) return;
      const { name, parameters } = pending;
      pending = null;
      previewParameters(name, parameters);
    };
    api.setBeforeDraw(flush);

    const clearLongPress = () => {
      if (drag?.longPress) {
        clearTimeout(drag.longPress);
        drag.longPress = null;
      }
    };
    const finishWheelGesture = () => {
      if (wheelTimer === null) return;
      clearTimeout(wheelTimer);
      wheelTimer = null;
      flush();
      endGesture();
    };
    const startMoving = () => {
      if (!drag || drag.moved) return;
      finishWheelGesture();
      drag.moved = true;
      clearLongPress();
      beginGesture();
      ui.dragging = drag.name;
    };
    const endDrag = (commit: boolean) => {
      if (!drag) return;
      clearLongPress();
      const moved = drag.moved;
      drag = null;
      pinch = null;
      ui.dragging = null;
      if (moved) {
        if (commit) flush();
        else pending = null;
        endGesture();
      }
      api.requestDraw();
    };

    /** Applica al nodo trascinato i passi di larghezza accumulati (Alt o pizzico). */
    const applyWidth = (steps: number) => {
      if (!drag) return;
      const state = current(drag.name);
      if (!state) return;
      drag.widthFrom ??= state.view.node;
      const from = drag.widthFrom;
      if (!from.widthKind) return;
      drag.widthSteps = steps;
      // per l'ordine servono più pixel: un passo ogni quattro
      const effective = from.widthKind === "order" ? steps / 4 : steps;
      pending = { name: drag.name, parameters: adjustWidth(from, state.parameters, effective) };
      api.requestDraw();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const { x, y } = local(event);
      const touch = event.pointerType !== "mouse";
      if (touch) touches.set(event.pointerId, { x, y });

      // secondo dito durante un trascinamento: pizzico per la larghezza
      if (drag && touch && event.pointerId !== drag.pointerId && touches.size === 2) {
        const [a, b] = [...touches.values()];
        startMoving();
        pinch = { startDistance: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), startSteps: drag.widthSteps };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      if (drag) return;

      const scene = api.scene();
      const view = hit(x, y, touch);
      if (!scene || !view) {
        handlersRef.current.onSelect(null);
        const now = performance.now();
        if (
          lastEmptyDown &&
          now - lastEmptyDown.time < DOUBLE_TAP_MS &&
          Math.hypot(x - lastEmptyDown.x, y - lastEmptyDown.y) < DOUBLE_TAP_DISTANCE &&
          scene
        ) {
          lastEmptyDown = null;
          const { scale } = scene;
          const inside =
            x >= scale.left && x <= scale.left + scale.width && y >= scale.top && y <= scale.top + scale.height;
          if (inside && handlersRef.current.readOnly) handlersRef.current.onRefuse?.();
          else if (inside) handlersRef.current.onAdd(freqOfX(scale, x), dbOfY(scale, y));
        } else {
          lastEmptyDown = { time: now, x, y };
        }
        return;
      }

      lastEmptyDown = null;
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      handlersRef.current.onSelect(view.node.name);
      if (handlersRef.current.readOnly) {
        lockedPress = { x, y };
        return;
      }
      drag = {
        pointerId: event.pointerId,
        name: view.node.name,
        x: xOfFreq(scene.scale, view.node.freq),
        y: yOfDb(scene.scale, nodeDb(view.node, scene.scale)),
        lastX: x,
        lastY: y,
        travelled: 0,
        moved: false,
        widthSteps: 0,
        widthFrom: null,
        longPress: null,
      };
      if (touch) {
        const { clientX, clientY } = event;
        const name = view.node.name;
        drag.longPress = setTimeout(() => {
          if (!drag || drag.moved) return;
          endDrag(false);
          handlersRef.current.onMenu(name, clientX, clientY);
        }, LONG_PRESS_MS);
      }
      ui.hovered = view.node.name;
      api.requestDraw();
    };

    const onPointerMove = (event: PointerEvent) => {
      const { x, y } = local(event);
      if (touches.has(event.pointerId)) touches.set(event.pointerId, { x, y });
      if (lockedPress && Math.hypot(x - lockedPress.x, y - lockedPress.y) > 4) {
        lockedPress = null;
        handlersRef.current.onRefuse?.();
      }

      if (!drag) {
        if (event.pointerType !== "mouse") return;
        const name = hit(x, y, false)?.node.name ?? null;
        if (name !== ui.hovered) {
          ui.hovered = name;
          canvas.style.cursor = name ? "grab" : "crosshair";
          api.requestDraw();
        }
        return;
      }

      if (pinch && touches.size >= 2) {
        const [a, b] = [...touches.values()];
        const distance = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
        // dita che si avvicinano = campana più stretta
        applyWidth(pinch.startSteps + Math.log(pinch.startDistance / distance) / Math.log(1.1));
        return;
      }
      if (event.pointerId !== drag.pointerId) return;

      const dx = x - drag.lastX;
      const dy = y - drag.lastY;
      drag.lastX = x;
      drag.lastY = y;
      drag.travelled += Math.hypot(dx, dy);
      if (!drag.moved && drag.travelled < DRAG_THRESHOLD) return;
      startMoving();
      canvas.style.cursor = "grabbing";

      const factor = event.shiftKey ? FINE_FACTOR : 1;
      if (event.altKey) {
        applyWidth(drag.widthSteps + (-dy / ALT_PIXELS_PER_STEP) * factor);
        return;
      }
      drag.widthFrom = null;
      drag.widthSteps = 0;

      const state = current(drag.name);
      const scene = api.scene();
      if (!state || !scene) return;
      const { scale } = scene;
      drag.x = Math.min(scale.left + scale.width, Math.max(scale.left, drag.x + dx * factor));
      drag.y = Math.min(scale.top + scale.height, Math.max(scale.top, drag.y + dy * factor));
      pending = {
        name: drag.name,
        parameters: withFreqGain(
          state.parameters,
          freqOfX(scale, drag.x),
          state.view.node.gain === null ? null : dbOfY(scale, drag.y),
          scene.config.devices.samplerate,
          event.shiftKey,
        ),
      };
      api.requestDraw();
    };

    const onPointerUp = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      lockedPress = null;
      if (!drag) return;
      if (event.pointerId === drag.pointerId) {
        endDrag(event.type !== "pointercancel");
        canvas.style.cursor = ui.hovered ? "grab" : "crosshair";
      } else if (pinch) {
        pinch = null;
        drag.widthFrom = null;
        drag.widthSteps = 0;
      }
    };

    const onPointerLeave = () => {
      if (drag || ui.hovered === null) return;
      ui.hovered = null;
      api.requestDraw();
    };

    const wheelKind = createWheelClassifier();
    const onWheel = (event: WheelEvent) => {
      if (drag) {
        event.preventDefault();
        return;
      }
      // solo la rotella del mouse cambia la Q: col trackpad la pagina scorre (la Q si cambia con Alt+trascina)
      if (wheelKind(event) !== "mouse") return;
      const { x, y } = local(event);
      const view = hit(x, y, false);
      // la rotella agisce solo sopra un nodo: altrove la pagina scorre normalmente
      if (!view || !view.node.widthKind) return;
      event.preventDefault();
      if (handlersRef.current.readOnly) {
        handlersRef.current.onRefuse?.();
        return;
      }
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      const state = current(view.node.name);
      if (!state) return;
      if (wheelTimer === null) beginGesture();
      else clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelTimer = null;
        flush();
        endGesture();
      }, WHEEL_GESTURE_MS);
      const node = { ...state.view.node, width: state.parameters[view.node.widthKind] as number };
      pending = {
        name: view.node.name,
        parameters: adjustWidth(node, state.parameters, delta < 0 ? 1 : -1, event.shiftKey),
      };
      handlersRef.current.onSelect(view.node.name);
      api.requestDraw();
    };

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if (drag) return;
      const { x, y } = local(event);
      const view = hit(x, y, false);
      if (!view) return;
      handlersRef.current.onSelect(view.node.name);
      if (handlersRef.current.readOnly) return;
      handlersRef.current.onMenu(view.node.name, event.clientX, event.clientY);
    };

    canvas.style.cursor = "crosshair";
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);

    return () => {
      finishWheelGesture();
      endDrag(true);
      api.setBeforeDraw(null);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.style.cursor = "";
    };
  }, []);
}
