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
              note={i === 0 ? t("segue Windows") : undefined}
              onVolume={(db) => camilla.setFaderVolume(i, db).catch(swallow)}
              onMute={(mute) => camilla.setFaderMute(i, mute).catch(swallow)}
            />
          ))}
        </div>
        <p className="panel-note">
          {t("Il fader")} <b>Main</b> {t("segue il volume di Windows (sincronizzazione nella pagina Sistema → Volume) e, se è attiva la modalità bidirezionale, muoverlo qui cambia anche il volume di Windows.")}{" "}
          {!WRITES_ENABLED && t("In questa versione fader e mute sono in sola lettura: si potranno muovere da qui dopo i test di M3.")}
        </p>
      </section>
    </div>
  );
}
