import { useState } from "react";
import { setLabelDraft, useEq } from "../state/eq.ts";
import type { LabelSide } from "../state/eq.ts";
import { useStudio } from "../state/store.ts";
import { t } from "../i18n/index.ts";

/**
 * Rinomina dei canali. Le etichette stanno nella config di CamillaDSP
 * (devices.capture.labels / devices.playback.labels): qui si modifica solo la
 * bozza in memoria, che verrà scritta con il salvataggio della config.
 */
export function LabelEditor({ side }: { side: LabelSide }) {
  const [open, setOpen] = useState(false);
  const count = useStudio((s) => s.config?.devices[side].channels ?? 0);
  const saved = useStudio((s) => s.labels?.[side] ?? s.config?.devices[side].labels ?? null);
  const draft = useEq((s) => s.labelDraft[side]);
  const prefix = side === "capture" ? "In" : "Out";
  const labels = Array.from({ length: count }, (_, i) => (draft ?? saved)?.[i] ?? null);

  return (
    <div className="label-editor">
      <button type="button" className="ghost-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t("Chiudi") : t("Rinomina")}
        {draft && !open ? " •" : ""}
      </button>
      {open && (
        <div className="label-editor-pop">
          {labels.map((label, i) => (
            <label key={i} className="eq-field">
              <span>
                {prefix} {i + 1}
              </span>
              <input
                className="eq-input"
                type="text"
                maxLength={24}
                placeholder={`${prefix} ${i + 1}`}
                value={label ?? ""}
                onChange={(event) => {
                  const next = [...labels];
                  next[i] = event.currentTarget.value;
                  setLabelDraft(side, next);
                }}
              />
            </label>
          ))}
          <p className="panel-note">
            {draft
              ? t("Bozza non salvata: i nomi saranno scritti nella config di CamillaDSP con il salvataggio (in arrivo).")
              : t("I nomi fanno parte della config di CamillaDSP.")}
          </p>
        </div>
      )}
    </div>
  );
}
