// Camilla Studio - finestra di dialogo nella pagina e scelta dei canali (Pipeline e Filtri).

import { useEffect } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n/index.ts";

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="pl-backdrop" onClick={onClose}>
      <div className="pl-dialog panel" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export interface ChannelPickerProps {
  count: number;
  labels: (i: number) => string;
  value: number[] | null;
  onChange: (value: number[] | null) => void;
  /** false = niente casella "tutti" (si sceglie sempre un elenco di canali). */
  allowAll?: boolean;
}

export function ChannelPicker({ count, labels, value, onChange, allowAll = true }: ChannelPickerProps) {
  return (
    <div className="pl-channels">
      {allowAll && (
        <label className="pl-check">
          <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.currentTarget.checked ? null : [])} />
          {t("tutti")}
        </label>
      )}
      {Array.from({ length: count }, (_, i) => (
        <label key={i} className="pl-check">
          <input
            type="checkbox"
            checked={value === null || value.includes(i)}
            onChange={(e) => {
              const base = value ?? Array.from({ length: count }, (_, k) => k);
              onChange(e.currentTarget.checked ? [...base, i] : base.filter((c) => c !== i));
            }}
          />
          {labels(i)}
        </label>
      ))}
    </div>
  );
}
