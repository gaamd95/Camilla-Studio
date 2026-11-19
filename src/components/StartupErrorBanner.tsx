import type { StartupError } from "../api/system.ts";
import { t } from "../i18n/index.ts";
import { useCamillaStatus } from "../state/camillaStatus.ts";
import { useStudio } from "../state/store.ts";
import { setView, useUi } from "../state/ui.ts";

/** Titolo e spiegazione, nella lingua dell'interfaccia, del motivo per cui CamillaDSP si è chiuso. */
export function startupErrorText(err: StartupError): { title: string; hint: string } {
  switch (err.kind) {
    case "device": {
      const side = err.side === "capture" ? t("di cattura") : err.side === "playback" ? t("di riproduzione") : "";
      return {
        title: err.device
          ? t("CamillaDSP non parte: il dispositivo {side} «{device}» non è disponibile su questo PC", { side, device: err.device }).replace("  ", " ")
          : t("CamillaDSP non parte: il dispositivo {side} non è disponibile su questo PC", { side }).replace("  ", " "),
        hint: t("Collega il dispositivo, oppure scegline un altro nella pagina Dispositivi (si può fare anche con CamillaDSP spento)."),
      };
    }
    case "device_format": {
      const side = err.side === "capture" ? t("di cattura") : err.side === "playback" ? t("di riproduzione") : "";
      return {
        title: err.device
          ? t("CamillaDSP non parte: il dispositivo {side} «{device}» non accetta il formato della config", { side, device: err.device }).replace("  ", " ")
          : t("CamillaDSP non parte: il dispositivo {side} non accetta il formato della config", { side }).replace("  ", " "),
        hint: t("Il dispositivo c'è, ma non supporta il formato, la frequenza di campionamento o il numero di canali indicati: cambiali nella config, oppure scegli un altro dispositivo nella pagina Dispositivi."),
      };
    }
    case "coeff_file":
      return {
        title: err.file
          ? t("CamillaDSP non parte: manca il file dei coefficienti «{file}»", { file: err.file })
          : t("CamillaDSP non parte: manca un file dei coefficienti di un filtro Conv"),
        hint: t("Carica il file nella pagina Config (Coefficienti) o correggi il percorso nella config."),
      };
    case "config_missing":
      return {
        title: err.file
          ? t("CamillaDSP non parte: il file di config «{file}» non si trova", { file: err.file })
          : t("CamillaDSP non parte: il file di config non si trova"),
        hint: t("Controlla la config indicata nello statefile (Sistema → Avvio)."),
      };
    case "config_invalid":
      return {
        title: t("CamillaDSP non parte: la config non è valida"),
        hint: t("Correggi l'errore indicato qui sotto nel file di config."),
      };
    case "port_in_use":
      return {
        title: t("CamillaDSP non parte: la sua porta è già occupata da un altro programma"),
        hint: t("Chiudi l'altro programma (forse un altro CamillaDSP) o cambia la porta in studio.yml."),
      };
    default:
      return {
        title: t("CamillaDSP si è chiuso con un errore"),
        hint: t("Dettagli completi nel log (Sistema → Stato)."),
      };
  }
}

/** Riquadro con il motivo e l'azione per correggerlo (vista Sistema e banner sotto la barra in alto). */
export function StartupErrorBox({ err, compact = false }: { err: StartupError; compact?: boolean }) {
  const view = useUi((s) => s.view);
  const text = startupErrorText(err);
  const isDeviceError = err.kind === "device" || err.kind === "device_format";
  return (
    <div className="startup-error" role="alert" data-compact={compact ? "true" : undefined}>
      <div className="startup-error-text">
        <strong>{text.title}</strong>
        <span>{text.hint}</span>
        <code className="startup-error-detail">{err.detail}</code>
      </div>
      <div className="startup-error-actions">
        {isDeviceError && view !== "devices" && (
          <button type="button" className="ghost-button" onClick={() => setView("devices")}>
            {t("Correggi i dispositivi")}
          </button>
        )}
        {!isDeviceError && view !== "system" && (
          <button type="button" className="ghost-button" onClick={() => setView("system")}>
            {t("Apri Sistema")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Banner sotto la barra in alto: compare solo quando CamillaDSP non è connesso e se ne conosce il motivo. */
export function StartupErrorBanner() {
  const connected = useStudio((s) => s.connection === "open");
  const err = useCamillaStatus((s) => s.startupError);
  const view = useUi((s) => s.view);
  // Sistema e Dispositivi lo mostrano già nella pagina
  if (connected || !err || view === "system" || view === "devices") return null;
  return (
    <div className="startup-banner">
      <StartupErrorBox err={err} compact />
    </div>
  );
}
