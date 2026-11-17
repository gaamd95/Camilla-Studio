/**
 * Rotella del mouse o trackpad?
 *
 * Sul Mac lo scorrimento a due dita del trackpad arriva come evento "wheel", come la rotella.
 * Le due cose vanno trattate diversamente:
 * - rotella del mouse: scatti grandi e solo verticali; sopra un valore lo regola;
 * - trackpad: scorrimenti fini, spesso anche orizzontali; deve solo scorrere, mai cambiare un valore;
 * - pizzico sul trackpad (il browser lo segnala con ctrlKey) o Ctrl/⌘ + rotella: zoom.
 *
 * Maiusc + rotella: macOS e Chrome trasformano lo scatto in uno scorrimento orizzontale
 * (deltaY = 0, deltaX ≠ 0). Va riportato in verticale, altrimenti la regolazione fine
 * (Maiusc) sembrerebbe un trackpad.
 *
 * Un gesto riconosciuto come trackpad resta tale finché continua (anche durante lo slancio
 * finale, che produce scatti più grandi e potrebbe sembrare una rotella).
 */

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey?: boolean;
  timeStamp: number;
  /** Non standard (Chrome, Safari): ±120 per ogni scatto di una rotella classica. */
  wheelDeltaY?: number;
}

/** Pausa oltre la quale un nuovo evento è un gesto nuovo. */
const GESTURE_GAP_MS = 220;
/** Sotto questa ampiezza (in pixel) uno scatto è da trackpad. */
const TRACKPAD_MAX_STEP = 40;

export type WheelKind = "zoom" | "mouse" | "trackpad";

/** Spostamento verticale "logico": con Maiusc la rotella arriva come orizzontale e va riportata. */
export function wheelDeltaY(e: WheelLike): number {
  return e.shiftKey && e.deltaY === 0 && e.deltaX !== 0 ? e.deltaX : e.deltaY;
}

export function createWheelClassifier() {
  let lastAt = -Infinity;
  let lastKind: WheelKind | null = null;

  return (e: WheelLike): WheelKind => {
    const sameGesture = e.timeStamp - lastAt < GESTURE_GAP_MS;
    lastAt = e.timeStamp;
    const shifted = e.shiftKey === true && e.deltaY === 0 && e.deltaX !== 0;
    const dy = shifted ? e.deltaX : e.deltaY;
    const dx = shifted ? 0 : e.deltaX;
    const notch = e.wheelDeltaY !== undefined && e.wheelDeltaY !== 0 && e.wheelDeltaY % 120 === 0;

    let kind: WheelKind;
    if (e.ctrlKey || e.metaKey) kind = "zoom";
    else if (sameGesture && lastKind === "trackpad") kind = "trackpad";
    else if (e.deltaMode !== 0) kind = "mouse"; // scorrimento a righe/pagine: rotella classica
    else if (notch && dx === 0) kind = "mouse"; // scatto da 120: rotella anche con lo zoom del browser
    else if (dx !== 0) kind = "trackpad"; // la rotella non scorre di lato
    else if (Math.abs(dy) < TRACKPAD_MAX_STEP) kind = "trackpad";
    else kind = "mouse"; // niente controllo sugli interi: con lo zoom del browser gli scatti diventano 111,11…

    lastKind = kind;
    return kind;
  };
}
