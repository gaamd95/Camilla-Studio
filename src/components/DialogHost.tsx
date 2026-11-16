import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/index.ts";
import { closeDialog, useDialogs } from "../state/dialogs.ts";

/** Dialogo di conferma / richiesta di testo, in pagina (niente window.confirm). */
export function DialogHost() {
  const dialog = useDialogs((s) => s.current);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (dialog) {
      setText(dialog.input?.value ?? "");
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [dialog]);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDialog(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog]);

  if (!dialog) return null;
  const submit = () => {
    if (dialog.input && text.trim() === "") return;
    closeDialog(true, text);
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeDialog(false)}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={dialog.title}>
        <h2>{dialog.title}</h2>
        {dialog.body && <p>{dialog.body}</p>}
        {dialog.input && (
          <label className="dialog-field">
            <span>{dialog.input.label}</span>
            <input
              ref={inputRef}
              className="eq-input"
              value={text}
              placeholder={dialog.input.placeholder}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </label>
        )}
        <div className="dialog-actions">
          {!dialog.infoOnly && (
            <button type="button" className="ghost-button" onClick={() => closeDialog(false)}>
              {t("Annulla")}
            </button>
          )}
          {dialog.altLabel && (
            <button type="button" className="ghost-button" onClick={() => closeDialog(true, "alt")}>
              {dialog.altLabel}
            </button>
          )}
          <button
            type="button"
            className={dialog.danger ? "ghost-button danger" : "ghost-button dialog-primary"}
            autoFocus={!dialog.input}
            onClick={submit}
          >
            {dialog.confirmLabel ?? t("Conferma")}
          </button>
        </div>
      </div>
    </div>
  );
}
