import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n/index.ts";
import { LOCKED_TEXT, UNLOCK_HINT, setEditLock, useEditLock } from "../state/lock.ts";

/** Lucchetto globale nella barra in alto: con il lucchetto chiuso non si modifica niente. */
export function EditLockToggle() {
  const locked = useEditLock((s) => s.locked);
  return (
    <button
      type="button"
      className={`lock-toggle${locked ? " is-locked" : ""}`}
      aria-pressed={locked}
      title={locked ? t("Clicca per consentire le modifiche") : t("Clicca per bloccare ogni modifica (config, file, comandi)")}
      onClick={() => void setEditLock(!locked)}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="11" width="14" height="9" rx="2" />
        {locked ? <path d="M8 11V8a4 4 0 0 1 8 0v3" /> : <path d="M8 11V8a4 4 0 0 1 7.5-2" />}
      </svg>
      <span>{locked ? t(LOCKED_TEXT) : t("Modifiche consentite")}</span>
    </button>
  );
}

/** Chiede l'avviso "modifiche bloccate" (lo mostra LockNotice, una sola volta per tutta l'app). */
let lastNotify = 0;
export function notifyLocked(): void {
  // pointerdown e click dello stesso gesto chiedono entrambi l'avviso: ne basta uno
  const now = Date.now();
  if (now - lastNotify < 400) return;
  lastNotify = now;
  window.dispatchEvent(new CustomEvent("camilla:locked"));
}

/** Avviso breve "modifiche bloccate": compare quando si prova a modificare con il lucchetto chiuso. */
export function LockNotice() {
  const locked = useEditLock((s) => s.locked);
  const [show, setShow] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const onLocked = () => {
      setShow(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setShow(false), 2400);
      document.querySelector(".lock-toggle")?.animate(
        [{ transform: "scale(1)" }, { transform: "scale(1.12)", borderColor: "var(--accent)" }, { transform: "scale(1)" }],
        { duration: 420, iterations: 2 },
      );
    };
    window.addEventListener("camilla:locked", onLocked);
    return () => {
      window.removeEventListener("camilla:locked", onLocked);
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!locked) setShow(false);
  }, [locked]);
  if (!show) return null;
  return (
    <div className="lock-toast" role="alert">
      {t(LOCKED_TEXT)}: {t(UNLOCK_HINT).toLowerCase()} {t("con il lucchetto in alto.")}
    </div>
  );
}

/** Comandi che modificano: con il lucchetto chiuso vengono fermati e mostrano l'avviso. */
const EDITING =
  "button, input, select, textarea, label.toggle, [role='slider'], [role='switch'], [data-cell], .ch-fader-rail, .mx-cables, .mx-scroll, .fader-rail";
/** Comandi che servono solo a guardare o a spostarsi tra le viste: restano usabili anche con il lucchetto chiuso. */
const VIEWING = "[role='tab'], .help, .mx-seg, .chips, .ch-block, .ch-open, .gr-zoom, [data-view], [data-lock-free]";
/** Controlli nativi che col dito si muoverebbero comunque: lì il tocco va annullato. */
const NATIVE = "input, select, textarea, [role='slider']";

/** True se l'elemento è un comando che modifica (e non uno per guardare). */
function isEditing(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest(EDITING) !== null && target.closest(VIEWING) === null;
}

/** Segna come disattivati (per i lettori di schermo) i comandi che modificano. */
function markDisabled(root: HTMLElement, locked: boolean): void {
  for (const el of root.querySelectorAll<HTMLElement>(EDITING)) {
    if (locked && el.closest(VIEWING) === null && !el.hasAttribute("aria-disabled")) {
      el.setAttribute("aria-disabled", "true");
      el.dataset.lockAria = "1"; // messo dal lucchetto: lo si toglie solo se l'abbiamo messo noi
    } else if (!locked && el.dataset.lockAria === "1") {
      el.removeAttribute("aria-disabled");
      delete el.dataset.lockAria;
    }
  }
}

/**
 * Con il lucchetto chiuso ferma i comandi che modificano la vista; quelli per guardare
 * (schede, "?", scelta del mixer, apertura di un blocco, "Apri nell'EQ") restano usabili.
 * Niente messaggio fisso: il lucchetto in alto basta; toccando un comando bloccato compare l'avviso.
 */
export function LockGate({ children }: { children: ReactNode }) {
  const locked = useEditLock((s) => s.locked);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    markDisabled(el, locked);
    if (!locked) return;
    // i comandi che compaiono dopo (pannelli, righe nuove) vanno segnati anche loro
    const observer = new MutationObserver(() => markDisabled(el, true));
    observer.observe(el, { childList: true, subtree: true });
    // ascoltatori nativi in fase di cattura: arrivano prima di quelli dei comandi, anche nativi
    const stop = (prevent: boolean, notify: boolean) => (e: Event) => {
      if (!isEditing(e.target)) return;
      e.stopPropagation();
      if (prevent) e.preventDefault();
      if (notify) notifyLocked();
    };
    const handlers: Array<[string, EventListener]> = [
      ["pointerdown", stop(true, true)],
      ["mousedown", stop(true, false)],
      [
        "touchstart",
        (e: Event) => {
          // sugli slider e i campi nativi il tocco va annullato; altrove no, la pagina deve scorrere
          const native = e.target instanceof Element && e.target.closest(NATIVE) !== null;
          stop(native, false)(e);
        },
      ],
      ["click", stop(true, true)], // anche il clic dei lettori di schermo, che arriva senza pointerdown
      ["dblclick", stop(true, false)],
      ["contextmenu", stop(true, false)],
      ["beforeinput", stop(true, true)],
      ["input", stop(false, false)],
      ["change", stop(false, false)],
      ["wheel", stop(false, false)],
      [
        "keydown",
        (e: Event) => {
          const k = (e as KeyboardEvent).key;
          if (k === "Tab" || k === "Escape") return;
          stop(true, true)(e);
        },
      ],
    ];
    for (const [type, fn] of handlers) el.addEventListener(type, fn, { capture: true, passive: false });
    return () => {
      observer.disconnect();
      for (const [type, fn] of handlers) el.removeEventListener(type, fn, { capture: true });
    };
  }, [locked]);

  return (
    <div className="lock-wrap" ref={wrap} data-locked={locked}>
      {children}
    </div>
  );
}
