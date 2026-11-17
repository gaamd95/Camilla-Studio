import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n/index.ts";

/** Le istruzioni scritte come "a · b · c" diventano una riga per gesto. */
function asLines(children: ReactNode): ReactNode {
  const parts = Array.isArray(children) ? children : [children];
  return parts.flatMap((part, i) =>
    typeof part === "string" && part.includes(" · ")
      ? part.split(" · ").map((line, j) => (
          <span className="help-line" key={`${i}-${j}`}>
            {line}
          </span>
        ))
      : [part],
  );
}

/**
 * Pulsante "?" che apre una spiegazione breve.
 * Le istruzioni stanno qui dietro, non sullo schermo: chi conosce già la funzione non le rilegge.
 * Si chiude con un secondo clic, con Esc o toccando fuori.
 */
export function Help({ children, label, align = "start" }: { children: ReactNode; label?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true); // in cattura: arriva anche se un altro gestore ferma l'evento
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span className="help" ref={root}>
      <button
        type="button"
        className="help-button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label ?? t("Spiegazione")}
        title={label ?? t("Spiegazione")}
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>
      {open && (
        <span className="help-pop" id={id} role="note" data-align={align}>
          {asLines(children)}
        </span>
      )}
    </span>
  );
}
