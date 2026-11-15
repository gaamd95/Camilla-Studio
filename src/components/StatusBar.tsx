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
      {config && <Item label="Config" value={config} title={s.configPath ?? undefined} />}
      <Item label="CamillaDSP" value={s.version ? `v${s.version}` : DASH} />
    </footer>
  );
}
