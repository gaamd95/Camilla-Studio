import { useMemo } from "react";
import { FaderStrip } from "../components/FaderStrip.tsx";
import { Icon } from "../components/Icon.tsx";
import { MeterBank } from "../components/MeterBank.tsx";
import { WRITES_ENABLED } from "../flags.ts";
import { channelLabel } from "../lib/meterMath.ts";
import { camilla } from "../state/session.ts";
import { useStudio } from "../state/store.ts";
import { FADER_NAMES } from "../types/camilla.ts";

function useChannelLabels(side: "capture" | "playback", prefix: string): string[] {
  const count = useStudio((s) => s.config?.devices[side].channels ?? 0);
  const fromWs = useStudio((s) => s.labels?.[side]);
  const fromConfig = useStudio((s) => s.config?.devices[side].labels);
  return useMemo(() => {
    const labels = fromWs ?? fromConfig ?? null;
    return Array.from({ length: count }, (_, i) => channelLabel(labels, i, prefix));
  }, [count, fromWs, fromConfig, prefix]);
}

const swallow = () => {
  // l'errore è già visibile: il valore riletto torna quello di prima
};

export function MetersView() {
  const connection = useStudio((s) => s.connection);
  const hasConfig = useStudio((s) => s.config !== null);
  const faders = useStudio((s) => s.faders);
  const clipped = useStudio((s) => s.clippedSamples);
  const capture = useChannelLabels("capture", "In");
  const playback = useChannelLabels("playback", "Out");

  if (!hasConfig) {
    return (
      <div className="empty">
        <div className="empty-title">
          {connection === "closed" ? "CamillaDSP non raggiungibile" : "Connessione a CamillaDSP…"}
        </div>
        <p>
          {connection === "closed"
            ? "Controlla che CamillaDSP sia avviato con il websocket attivo. Nuovo tentativo automatico tra poco."
            : "Lettura della configurazione in corso."}
        </p>
      </div>
    );
  }

  return (
    <div className="meters-view">
      <section className="panel panel-meters">
        <header className="panel-head">
          <h2>Ingressi</h2>
          <span className="panel-sub">{capture.length} canali · dBFS</span>
        </header>
        <MeterBank side="capture" labels={capture} />
      </section>

      <section className="panel panel-meters">
        <header className="panel-head">
          <h2>Uscite</h2>
          <span className="panel-sub">{playback.length} canali · dBFS</span>
        </header>
        <MeterBank side="playback" labels={playback} />
        <div className="clip-counter" data-clipped={(clipped ?? 0) > 0}>
          <span className="led" />
          <span className="clip-count">{clipped === null ? "—" : clipped.toLocaleString("it-IT")}</span>
          <span className="clip-label">campioni in clip</span>
          <button
            type="button"
            className="ghost-button"
            disabled={!WRITES_ENABLED}
            title={WRITES_ENABLED ? "Azzera il contatore" : "Disponibile quando saranno attive le scritture"}
            onClick={() => camilla.resetClippedSamples().catch(swallow)}
          >
            Azzera
          </button>
        </div>
      </section>

      <section className="panel panel-faders">
        <header className="panel-head">
          <h2>Volume</h2>
          {!WRITES_ENABLED && (
            <span className="readonly-tag">
              <Icon name="lock" size={13} />
              sola lettura
            </span>
          )}
        </header>
        <div className="fader-row">
          {FADER_NAMES.map((name, i) => (
            <FaderStrip
              key={name}
              name={name}
              volume={faders[i]?.volume ?? null}
              mute={faders[i]?.mute ?? false}
              enabled={WRITES_ENABLED}
              note={i === 0 ? "segue Windows" : undefined}
              onVolume={(db) => camilla.setFaderVolume(i, db).catch(swallow)}
              onMute={(mute) => camilla.setFaderMute(i, mute).catch(swallow)}
            />
          ))}
        </div>
        <p className="panel-note">
          Il fader <b>Main</b> è pilotato da <code>volume_sync.py</code>, che riporta qui il volume di
          Windows.{" "}
          {!WRITES_ENABLED && "In questa versione fader e mute sono in sola lettura: si potranno muovere da qui dopo i test di M3."}
        </p>
      </section>
    </div>
  );
}
