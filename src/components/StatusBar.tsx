import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { activeConfigName, refreshLists, switchConfig, useConfigFiles, useUnsaved } from "../state/configFiles.ts";
import { locale, t } from "../i18n/index.ts";
import { UNLOCK_HINT, useEditLock } from "../state/lock.ts";
import { useStudio } from "../state/store.ts";
import { useCamillaStatus } from "../state/camillaStatus.ts";
import type { StopReason } from "../types/camilla.ts";
import { userText } from "../config/descriptionMarkers.ts";

const STATE_TEXT: Record<string, string> = {
  Running: "In esecuzione",
  Paused: "In pausa",
  Inactive: "Inattivo",
  Starting: "Avvio…",
  Stalled: "In stallo",
};

function stopReasonText(reason: StopReason | null): string | null {
  if (reason === null || reason === "None") return null;
  if (typeof reason === "string") return reason;
  const [kind, detail] = Object.entries(reason)[0] ?? [];
  if (!kind) return null;
  return detail === null || detail === undefined ? kind : `${kind}: ${String(detail)}`;
}

function fileName(path: string | null): string | null {
  if (!path) return null;
  return path.split(/[\\/]/).pop() || path;
}

function Item({ label, value, title, className }: { label: string; value: string; title?: string; className?: string }) {
  return (
    <div className={className ? `status-item ${className}` : "status-item"} title={title}>
      <span className="status-label">{label}</span>
      <span className="status-value">{value}</span>
    </div>
  );
}

/** Nome della config attiva con menu (verso l'alto) per passare a un'altra. */
function ConfigSwitcher({ path }: { path: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const configs = useConfigFiles((c) => c.configs);
  const busy = useConfigFiles((c) => c.busy);
  const locked = useEditLock((l) => l.locked);
  const unsaved = useUnsaved();
  const active = activeConfigName(path);

  useEffect(() => {
    if (!open) return;
    void refreshLists();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="status-item cfg-switch" ref={ref} title={path ?? undefined}>
      <span className="status-label">{t("Config")}</span>
      <button type="button" className="cfg-switch-btn" aria-haspopup="listbox" aria-expanded={open} disabled={busy || locked} title={locked ? t(UNLOCK_HINT) : undefined} onClick={() => setOpen(!open)}>
        <span className="status-value">{active ?? DASH}</span>
        <span aria-hidden="true">▴</span>
      </button>
      {open && (
        <ul className="cfg-switch-menu" role="listbox" aria-label={t("Config salvate")}>
          {configs.length === 0 && <li className="cfg-switch-empty">{t("Nessuna config salvata")}</li>}
          {configs.map((c) => {
            const isActive = c.name === active;
            return (
              <li key={c.name} role="option" aria-selected={isActive}>
                <button
                  type="button"
                  disabled={!c.valid && !isActive}
                  title={c.valid ? userText(c.description) ?? undefined : t("Config non valida")}
                  onClick={() => {
                    setOpen(false);
                    if (!isActive) void switchConfig(c.name, unsaved);
                  }}
                >
                  <span className="cfg-switch-check">{isActive ? "✓" : ""}</span>
                  {c.name}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const DASH = "—";
const percent = (value: number | null) => (value === null ? DASH : `${value.toFixed(1)} %`);

/**
 * Barra di stato in fondo. Sul telefono è un'isola di vetro galleggiante: `trailing` sono i
 * comandi che lì prendono il posto della barra in alto (lucchetto, connessione), `notice` una riga
 * sopra (modifiche non salvate).
 */
export function StatusBar({ trailing, notice }: { trailing?: ReactNode; notice?: ReactNode } = {}) {
  const s = useStudio();
  const stop = stopReasonText(s.stopReason);
  const nominalRate = s.config?.devices.capture_samplerate ?? s.config?.devices.samplerate ?? null;
  const config = fileName(s.configPath);
  // sul telefono si vedono solo stato e config; il resto si apre a richiesta
  const [details, setDetails] = useState(false);
  const startupError = useCamillaStatus((c) => c.startupError);
  // un solo stato: senza connessione a CamillaDSP lo dice qui (il pallino di connessione era un doppione)
  const stateKey =
    s.connection === "open" ? (s.state ?? "unknown") : s.connection === "connecting" ? "Connecting" : "Disconnected";
  const stateText =
    s.connection === "open"
      ? s.state
        ? STATE_TEXT[s.state]
          ? t(STATE_TEXT[s.state])
          : s.state
        : DASH
      : s.connection === "connecting"
        ? t("Connessione…")
        : startupError
          ? t("CamillaDSP non parte")
          : t("Non connesso");

  return (
    <footer className="statusbar" data-details={details}>
      {notice && <div className="status-notice">{notice}</div>}
      <button
        type="button"
        className="status-item status-state"
        data-state={stateKey}
        aria-expanded={details}
        title={details ? t("Nascondi i dettagli") : t("Mostra i dettagli")}
        onClick={() => setDetails((v) => !v)}
      >
        <span className="led" />
        <span className="status-value">{stateText}</span>
      </button>
      <button type="button" className="status-more" aria-expanded={details} onClick={() => setDetails((v) => !v)}>
        {details ? t("Meno") : t("Dettagli")}
      </button>
      {/* sul telefono: config e comandi restano nella prima riga, i dettagli vanno a capo */}
      <div className="status-break" aria-hidden="true" />
      {stop && <Item className="status-stop" label={t("Motivo dello stop")} value={stop} />}
      <Item
        label={t("Capture rate")}
        value={s.captureRate === null ? DASH : `${s.captureRate.toLocaleString(locale())} Hz`}
        title={
          nominalRate === null
            ? undefined
            : t("Frequenza misurata in ingresso (nominale: {rate} Hz)", { rate: nominalRate.toLocaleString(locale()) })
        }
      />
      <Item
        label={t("Rate adjust")}
        value={s.rateAdjust === null ? DASH : s.rateAdjust.toFixed(4)}
        title={t("Correzione della velocità applicata (0 = disattivata)")}
      />
      <Item
        label={t("Buffer")}
        value={s.bufferLevel === null ? DASH : String(s.bufferLevel)}
        title={t("Livello del buffer di uscita, in campioni")}
      />
      <Item label={t("Carico DSP")} value={percent(s.processingLoad)} />
      <Item label={t("Resampler")} value={percent(s.resamplerLoad)} title={t("Carico del resampler")} />
      <div className="status-spacer" />
      {config && <ConfigSwitcher path={s.configPath} />}
      {trailing && <div className="status-trailing">{trailing}</div>}
      <Item label="CamillaDSP" value={s.version ? `v${s.version}` : DASH} />
    </footer>
  );
}
