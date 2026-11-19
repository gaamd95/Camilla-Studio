import { useEffect, useState } from "react";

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
}

/** Campo numerico che applica il valore solo con Invio o uscendo dal campo. */
export function NumberField({ label, value, min, max, step, unit, disabled, compact = false, prefix, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // se il valore cambia da fuori (trascinamento, annulla) la bozza non serve più
  useEffect(() => setDraft(null), [value]);

  const commit = () => {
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
