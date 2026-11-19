import { t } from "../i18n/index.ts";
import { locale } from "../i18n/index.ts";
import { FaderStrip } from "../components/FaderStrip.tsx";
import { Icon } from "../components/Icon.tsx";
import { MeterBank } from "../components/MeterBank.tsx";
import { WRITES_ENABLED } from "../flags.ts";
import { useChannelLabels } from "../state/labels.ts";
import { camilla } from "../state/session.ts";
import { useStudio } from "../state/store.ts";
import { FADER_NAMES } from "../types/camilla.ts";
import { Help } from "../components/Help.tsx";
import { NowPlayingBar } from "../components/NowPlaying.tsx";
import { FADER_MAX_DB, FADER_MIN_DB } from "../components/FaderStrip.tsx";
import { PhoneListen, usePhoneLayout } from "./PhoneListen.tsx";
import { useEffect, useState } from "react";
import { systemApi } from "../api/system.ts";
import type { VolumeSyncStatus } from "../api/system.ts";

/** Stato della sincronizzazione con il volume di sistema, riletto ogni pochi secondi. */
function useVolumeSync(): VolumeSyncStatus | null {
  const [sync, setSync] = useState<VolumeSyncStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const status = await systemApi.status();
        if (!cancelled) setSync(status.volume_sync);
      } catch {
        if (!cancelled) setSync(null);
      }
      if (!cancelled) timer = window.setTimeout(tick, 5000);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
  return sync;
}

/** Nome del sistema da cui arriva il volume, per l'etichetta accanto al fader. */
const osName = (sync: VolumeSyncStatus | null) => (sync?.backend === "pulse" ? "Linux" : "Windows");

const swallow = () => {
  // l'errore è già visibile: il valore riletto torna quello di prima
};

export function MetersView() {
  const connection = useStudio((s) => s.connection);
  const hasConfig = useStudio((s) => s.config !== null);
  const faders = useStudio((s) => s.faders);
  const clipped = useStudio((s) => s.clippedSamples);
  const capture = useChannelLabels("capture");
  const playback = useChannelLabels("playback");
  const sync = useVolumeSync();
  const syncIndex = sync?.available && sync.enabled ? FADER_NAMES.findIndex((n) => n.toLowerCase() === sync.target) : -1;
  const phone = usePhoneLayout();

  if (!hasConfig) {
    return (
      <div className="empty">
        <div className="empty-title">
          {connection === "closed" ? t("CamillaDSP non raggiungibile") : t("Connessione a CamillaDSP…")}
        </div>
        <p>
          {connection === "closed"
            ? t("Controlla che CamillaDSP sia avviato con il websocket attivo. Nuovo tentativo automatico tra poco.")
            : t("Lettura della configurazione in corso.")}
        </p>
      </div>
    );
  }

  const syncBadge = (
    <span className="fader-sync" title={sync?.bidirectional ? t("Sincronizzato con il volume di sistema nei due sensi") : t("Segue il volume di sistema")}>
      <Icon name={sync?.bidirectional ? "sync" : "sync-in"} size={14} />
      {osName(sync)}
    </span>
  );

  if (phone) {
    return (
      <PhoneListen
        faders={faders}
        enabled={WRITES_ENABLED}
        capture={capture}
        playback={playback}
        clipped={clipped}
        syncIndex={syncIndex}
        syncBadge={syncBadge}
        onVolume={(i, db) => camilla.setFaderVolume(i, db).catch(swallow)}
        onMute={(i, m) => camilla.setFaderMute(i, m).catch(swallow)}
        onResetClip={() => camilla.resetClippedSamples().catch(swallow)}
      />
    );
  }

  return (
    <div className="meters-view">
      <section className="panel panel-meters">
        <header className="panel-head">
          <h2>{t("Ingressi")}</h2>
          <span className="panel-sub">{t("{n} canali", { n: capture.length })} · dBFS</span>
        </header>
        <MeterBank side="capture" labels={capture} />
      </section>

      <section className="panel panel-meters">
        <header className="panel-head">
          <h2>{t("Uscite")}</h2>
          <span className="panel-sub">{t("{n} canali", { n: playback.length })} · dBFS</span>
        </header>
        <MeterBank side="playback" labels={playback} />
        <div className="clip-counter" data-clipped={(clipped ?? 0) > 0}>
          <span className="led" />
          <span className="clip-count">{clipped === null ? "—" : clipped.toLocaleString(locale())}</span>
          <span className="clip-label">{t("campioni in clip")}</span>
          <button
            type="button"
            className="ghost-button"
            disabled={!WRITES_ENABLED}
            title={WRITES_ENABLED ? t("Azzera il contatore") : t("Disponibile quando saranno attive le scritture")}
            onClick={() => camilla.resetClippedSamples().catch(swallow)}
          >
            {t("Azzera")}
          </button>
        </div>
      </section>

      <section className="panel panel-faders">
        <header className="panel-head">
          <h2>{t("Volume")}</h2>
          <Help>
            {t("Con la sincronizzazione accesa (Sistema → Volume), il fader indicato segue il volume di sistema. In modalità bidirezionale vale anche il contrario: muovendo il fader cambia il volume di sistema.")}
          </Help>
          {!WRITES_ENABLED && (
            <span className="readonly-tag">
              <Icon name="lock" size={13} />
              {t("sola lettura")}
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
              note={
                i === syncIndex ? (
                  <span className="fader-sync" title={sync?.bidirectional ? t("Sincronizzato con il volume di sistema nei due sensi") : t("Segue il volume di sistema")}>
                    <Icon name={sync?.bidirectional ? "sync" : "sync-in"} size={14} />
                    {osName(sync)}
                  </span>
                ) : undefined
              }
              onVolume={(db) => camilla.setFaderVolume(i, db).catch(swallow)}
              onMute={(mute) => camilla.setFaderMute(i, mute).catch(swallow)}
            />
          ))}
        </div>
        {!WRITES_ENABLED && <p className="panel-note">{t("Fader e mute in sola lettura in questa versione.")}</p>}
        <NowPlayingBar
          volume={{
            name: FADER_NAMES[0],
            db: faders[0]?.volume ?? null,
            mute: faders[0]?.mute ?? false,
            enabled: WRITES_ENABLED,
            min: FADER_MIN_DB,
            max: FADER_MAX_DB,
            onVolume: (db) => camilla.setFaderVolume(0, db).catch(swallow),
            onMute: (mute) => camilla.setFaderMute(0, mute).catch(swallow),
          }}
        />
      </section>
    </div>
  );
}
