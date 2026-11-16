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

/** Con il lucchetto chiuso disattiva tutti i campi e i pulsanti della vista (restano visibili i dati). */
export function LockGate({ children }: { children: ReactNode }) {
  const locked = useEditLock((s) => s.locked);
  return (
    <>
      {locked && (
        <p className="lock-note" role="status">
          {t(LOCKED_TEXT)}: {t(UNLOCK_HINT).toLowerCase()} {t("con il lucchetto in alto.")}
        </p>
      )}
      <fieldset className="lock-gate" disabled={locked}>
        {children}
      </fieldset>
    </>
  );
}
