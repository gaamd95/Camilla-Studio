import { useEffect, useRef, useState } from "react";
import { activeConfigName, refreshLists, switchConfig, useConfigFiles, useUnsaved } from "../state/configFiles.ts";
import { UNLOCK_HINT, useEditLock } from "../state/lock.ts";
import { useStudio } from "../state/store.ts";
import type { StopReason } from "../types/camilla.ts";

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

function Item({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="status-item" title={title}>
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
      <span className="status-label">Config</span>
      <button type="button" className="cfg-switch-btn" aria-haspopup="listbox" aria-expanded={open} disabled={busy || locked} title={locked ? UNLOCK_HINT : undefined} onClick={() => setOpen(!open)}>
        <span className="status-value">{active ?? DASH}</span>
        <span aria-hidden="true">▴</span>
      </button>
      {open && (
        <ul className="cfg-switch-menu" role="listbox" aria-label="Config salvate">
          {configs.length === 0 && <li className="cfg-switch-empty">Nessuna config salvata</li>}
          {configs.map((c) => {
            const isActive = c.name === active;
            return (
              <li key={c.name} role="option" aria-selected={isActive}>
                <button
                  type="button"
                  disabled={!c.valid && !isActive}
                  title={c.valid ? c.description ?? undefined : "Config non valida"}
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

export function StatusBar() {
  const s = useStudio();
  const stop = stopReasonText(s.stopReason);
  const nominalRate = s.config?.devices.capture_samplerate ?? s.config?.devices.samplerate ?? null;
  const config = fileName(s.configPath);

  return (
    <footer className="statusbar">
      <div className="status-item status-state" data-state={s.state ?? "unknown"}>
        <span className="led" />
        <span className="status-value">{s.state ? (STATE_TEXT[s.state] ?? s.state) : DASH}</span>
      </div>
      {stop && <Item label="Motivo dello stop" value={stop} />}
      <Item
        label="Capture rate"
        value={s.captureRate === null ? DASH : `${s.captureRate.toLocaleString("it-IT")} Hz`}
        title={
          nominalRate === null
            ? undefined
            : `Frequenza misurata in ingresso (nominale: ${nominalRate.toLocaleString("it-IT")} Hz)`
        }
      />
      <Item
        label="Rate adjust"
        value={s.rateAdjust === null ? DASH : s.rateAdjust.toFixed(4)}
        title="Correzione della velocità applicata (0 = disattivata)"
      />
      <Item
        label="Buffer"
        value={s.bufferLevel === null ? DASH : String(s.bufferLevel)}
        title="Livello del buffer di uscita, in campioni"
      />
      <Item label="Carico DSP" value={percent(s.processingLoad)} />
      <Item label="Resampler" value={percent(s.resamplerLoad)} title="Carico del resampler" />
      <div className="status-spacer" />
      {config && <ConfigSwitcher path={s.configPath} />}
      <Item label="CamillaDSP" value={s.version ? `v${s.version}` : DASH} />
    </footer>
  );
}
