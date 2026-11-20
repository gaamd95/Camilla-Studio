import { useEffect, useRef, useState } from "react";

export interface NumberFieldProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  /** Versione da riga di tabella: l'etichetta resta solo per lo screen reader. */
  compact?: boolean;
  /** Testo prima del campo nella versione compatta (es. "Q"). */
  prefix?: string;
  onCommit: (value: number) => void;
  /**
   * Rotella sul campo (dopo averci cliccato): valore nuovo a ogni scatto, da far sentire subito.
   * Senza questa funzione la rotella applica il valore con onCommit appena ci si ferma.
   */
  onLive?: (value: number) => void;
  /** Fine della rotella (nessuno scatto per un attimo): chiude la modifica (un solo Annulla). */
  onLiveEnd?: () => void;
}

/** Pausa dopo l'ultimo scatto della rotella che chiude la modifica. */
const WHEEL_IDLE_MS = 450;

const decimalsOf = (step: number) => Math.max(0, Math.min(6, Math.ceil(-Math.log10(step) - 1e-9)));

/**
 * Campo numerico. Scrivere e poi Invio (o uscire dal campo) applica il valore. Dopo un clic nel
 * campo, la rotella lo cambia di un passo (Maiusc: un decimo) e lo fa sentire subito.
 */
export function NumberField({ label, value, min, max, step, unit, disabled, compact = false, prefix, onCommit, onLive, onLiveEnd }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // se il valore cambia da fuori (trascinamento, annulla) la bozza non serve più
  useEffect(() => setDraft(null), [value]);
  const input = useRef<HTMLInputElement>(null);
  // stato della rotella: valore corrente e timer di fine; le funzioni più recenti in un ref
  const wheel = useRef<{ value: number; timer: number } | null>(null);
  const latest = useRef({ value, min, max, step, onCommit, onLive, onLiveEnd });
  latest.current = { value, min, max, step, onCommit, onLive, onLiveEnd };

  useEffect(() => {
    const el = input.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      // solo dopo un clic nel campo: scorrendo la pagina non si cambiano valori per sbaglio
      if (document.activeElement !== el || e.deltaY === 0) return;
      e.preventDefault();
      const l = latest.current;
      const base = wheel.current?.value ?? (Number.isFinite(Number(el.value.replace(",", "."))) ? Number(el.value.replace(",", ".")) : l.value);
      const unitStep = (l.step && l.step > 0 ? l.step : 1) * (e.shiftKey ? 0.1 : 1);
      let next = base + (e.deltaY < 0 ? unitStep : -unitStep);
      if (l.min !== undefined) next = Math.max(l.min, next);
      if (l.max !== undefined) next = Math.min(l.max, next);
      next = Number(next.toFixed(decimalsOf(unitStep)));
      if (wheel.current) window.clearTimeout(wheel.current.timer);
      const timer = window.setTimeout(() => {
        const done = wheel.current;
        wheel.current = null;
        if (!done) return;
        const now = latest.current;
        if (now.onLive) now.onLiveEnd?.();
        else if (done.value !== now.value) now.onCommit(done.value);
      }, WHEEL_IDLE_MS);
      wheel.current = { value: next, timer };
      setDraft(String(next));
      l.onLive?.(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [disabled]);

  // uscendo dal campo a metà rotella si chiude subito la modifica
  const finishWheel = () => {
    const done = wheel.current;
    if (!done) return false;
    window.clearTimeout(done.timer);
    wheel.current = null;
    if (onLive) onLiveEnd?.();
    else if (done.value !== value) onCommit(done.value);
    return true;
  };

  const commit = () => {
    if (finishWheel()) {
      setDraft(null);
      return;
    }
    if (draft === null) return;
    const parsed = Number(draft.replace(",", "."));
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(parsed) && parsed !== value) onCommit(parsed);
  };

  // nella riga l'unità sta dentro il campo, a destra; altrimenti nell'etichetta sopra,
  // così tutti i campi hanno la stessa altezza e restano allineati
  const suffix = compact ? (unit ?? prefix) : undefined;
  return (
    <label className={compact ? "eq-field eq-field-compact" : "eq-field"} title={compact ? label : undefined} data-suffix={suffix ? "true" : undefined}>
      {!compact && (
        <span>
          {label}
          {unit && <span className="eq-field-unit">{label ? ` (${unit})` : unit}</span>}
        </span>
      )}
      <input
        ref={input}
        className="eq-input"
        type="number"
        inputMode="decimal"
        aria-label={compact ? label : undefined}
        value={draft ?? String(value)}
        min={min}
        max={max}
        step={step ?? "any"}
        disabled={disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          else if (event.key === "Escape") setDraft(null);
        }}
      />
      {suffix && <small className="eq-field-suffix">{suffix}</small>}
    </label>
  );
}
