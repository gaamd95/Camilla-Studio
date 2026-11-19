import { useCallback, useEffect, useState } from "react";
import { systemApi } from "../api/system.ts";
import type { DeviceSummary, OfflineDevicePatch, OfflineDevicesInfo } from "../api/system.ts";
import { StartupErrorBox } from "../components/StartupErrorBanner.tsx";
import { typeLabel } from "../devices/model.ts";
import { locale, t } from "../i18n/index.ts";

type Side = "capture" | "playback";
interface SideDraft {
  type: string;
  device: string;
}

const REASON_TEXT: Record<NonNullable<OfflineDevicesInfo["reason"]>, string> = {
  no_config: "Nessuna config attiva: lo statefile non ne indica una. Carica una config dalla pagina Config quando CamillaDSP è acceso.",
  missing: "Il file della config attiva non esiste più.",
  outside_config_dir: "La config attiva è fuori dalla cartella delle config: Studio non la modifica, va corretta a mano.",
  unreadable: "La config attiva non è leggibile (YAML non valido o senza la sezione «devices»).",
};

const draftOf = (d: DeviceSummary | null): SideDraft => ({ type: d?.type ?? "", device: d?.device ?? "" });

/**
 * Pagina Dispositivi con CamillaDSP non connesso: tipo e nome dei dispositivi si scrivono
 * direttamente nel file della config attiva (con backup), poi Studio riavvia CamillaDSP.
 */
export function DevicesOffline() {
  const [info, setInfo] = useState<OfflineDevicesInfo | null>(null);
  const [draft, setDraft] = useState<Record<Side, SideDraft> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async (resetDraft: boolean) => {
    try {
      const next = await systemApi.offlineDevices();
      setInfo(next);
      if (resetDraft) setDraft({ capture: draftOf(next.capture), playback: draftOf(next.playback) });
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load(true);
    // il motivo dell'errore e lo stato si aggiornano da soli (es. dopo il riavvio)
    const timer = window.setInterval(() => void load(false), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!info || !draft) {
    return (
      <div className="devices-view">
        <p className="panel-note">{error ?? t("Lettura della config attiva…")}</p>
      </div>
    );
  }

  if (info.connected) {
    return (
      <div className="devices-view">
        <p className="panel-note">{t("CamillaDSP risponde: connessione in corso…")}</p>
      </div>
    );
  }

  const changed = (side: Side) => {
    const now = draft[side];
    const was = draftOf(info[side]);
    return now.type !== was.type || now.device.trim() !== was.device;
  };
  const dirty = changed("capture") || changed("playback");
  const usable = info.reason === null && info.config !== null;

  const save = async () => {
    const body: { capture?: OfflineDevicePatch; playback?: OfflineDevicePatch } = {};
    for (const side of ["capture", "playback"] as const) {
      if (!changed(side)) continue;
      const d = draft[side];
      body[side] = { type: d.type, device: d.device.trim() === "" ? null : d.device.trim() };
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await systemApi.saveOfflineDevices(body);
      setInfo(result);
      setDraft({ capture: draftOf(result.capture), playback: draftOf(result.playback) });
      setDone(
        [
          t("Dispositivi salvati in {name}.", { name: result.saved.name }),
          result.saved.backup ? t("Copia di prima nei backup.") : "",
          result.restarted ? t("CamillaDSP riavviato: se il dispositivo è giusto si connette tra pochi secondi.") : t("Avvia CamillaDSP per usare la config aggiornata."),
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sideCard = (side: Side) => {
    const d = draft[side];
    const current = info[side];
    const known = info.types.includes(d.type);
    const cached = info.cache[side][d.type];
    // Dispositivi elencati da CamillaDSP nell'errore dell'ultimo avvio (es. driver ASIO installati):
    // valgono solo per il lato che ha fallito e finché il tipo resta quello della config.
    const err = info.startup_error;
    const fromError =
      err?.kind === "device" && err.side === side && err.available?.length && d.type === current?.type ? err.available : null;
    const suggestions: Array<{ value: string; label: string }> = fromError
      ? fromError.map((name) => ({ value: name, label: name }))
      : (cached?.devices ?? []);
    const set = (patch: Partial<SideDraft>) => setDraft({ ...draft, [side]: { ...d, ...patch } });
    return (
      <section className="panel dev-card" key={side}>
        <header className="panel-head">
          <h2>{side === "capture" ? t("Cattura") : t("Riproduzione")}</h2>
          <span className="panel-sub">{side === "capture" ? t("da dove entra l'audio") : t("dove esce l'audio")}</span>
        </header>
        <div className="dev-grid">
          <div className="dev-field">
            <span className="dev-label">{t("Tipo")}</span>
            <select
              className="eq-input dev-input"
              value={d.type}
              disabled={!usable}
              onChange={(e) => set({ type: e.currentTarget.value })}
            >
              {!known && <option value={d.type}>{d.type === "" ? "—" : t(typeLabel(d.type))}</option>}
              {info.types.map((tp) => (
                <option key={tp} value={tp}>
                  {t(typeLabel(tp))}
                </option>
              ))}
            </select>
            <small className="dev-help">
              {t("Cambiando tipo restano canali, formato ed etichette; le altre opzioni del tipo precedente vengono tolte.")}
            </small>
          </div>
          {known && d.type !== "Jack" && (
            <div className="dev-field dev-wide">
              <span className="dev-label">{t("Dispositivo")}</span>
              <div className="dev-device">
                {suggestions.length > 0 && (
                  <select
                    className="eq-input dev-input"
                    value={suggestions.some((dev) => dev.value === d.device) ? d.device : ""}
                    disabled={!usable}
                    aria-label={t("{campo}: dispositivi trovati", { campo: t("Dispositivo") })}
                    onChange={(e) => {
                      if (e.currentTarget.value !== "") set({ device: e.currentTarget.value });
                    }}
                  >
                    <option value="">{t("Scegli dall'elenco…")}</option>
                    {suggestions.map((dev) => (
                      <option key={dev.value} value={dev.value}>
                        {dev.label}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  className="eq-input dev-input"
                  value={d.device}
                  disabled={!usable}
                  placeholder={t("Vuoto = dispositivo predefinito del sistema")}
                  onChange={(e) => set({ device: e.currentTarget.value })}
                />
              </div>
              <small className="dev-help">
                {fromError
                  ? t("Dispositivi trovati da CamillaDSP all'ultimo avvio: scegline uno dall'elenco o scrivi il nome a mano.")
                  : cached
                  ? t("Suggerimenti dall'ultimo elenco letto da CamillaDSP ({when}). Puoi anche scrivere il nome a mano.", {
                      when: new Date(cached.at).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" }),
                    })
                  : t("CamillaDSP è spento e non può elencare i dispositivi: scrivi il nome esatto come appare nel sistema.")}
              </small>
            </div>
          )}
          {!known && current?.type && (
            <p className="panel-note">{t("Questo tipo non si cambia a CamillaDSP spento: scegline uno dall'elenco per sostituirlo.")}</p>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="devices-view">
      <div className="dev-bar" data-dirty={dirty ? "true" : undefined}>
        <div className="dev-bar-text">
          <span className="dev-pill" role="status">
            {t("CamillaDSP non è connesso: modifica diretta della config")}
          </span>
          <small>
            {info.config ? (
              <>
                {t("Config attiva:")} <code>{info.config.path}</code>
                {info.config.extensionless ? ` · ${t("salvata senza estensione")}` : ""}
              </>
            ) : (
              t("Nessuna config attiva.")
            )}
          </small>
        </div>
        <div className="dev-bar-actions">
          <button
            type="button"
            className="ghost-button"
            disabled={!dirty || busy}
            onClick={() => setDraft({ capture: draftOf(info.capture), playback: draftOf(info.playback) })}
          >
            {t("Annulla modifiche")}
          </button>
          <button type="button" className="ghost-button dev-apply" disabled={!dirty || busy || !usable} onClick={() => void save()}>
            {busy ? t("Salvataggio…") : info.manage ? t("Salva e riavvia CamillaDSP") : t("Salva nella config")}
          </button>
        </div>
      </div>
      {info.startup_error && <StartupErrorBox err={info.startup_error} />}
      {info.reason && (
        <p className="dev-banner" role="alert">
          {t(REASON_TEXT[info.reason])}
        </p>
      )}
      {error && (
        <p className="dev-banner" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="panel-note" role="status">
          {done}
        </p>
      )}
      <p className="panel-note">
        {t("Con CamillaDSP spento si possono cambiare solo tipo e nome dei dispositivi; prima di scrivere Studio salva una copia della config nei backup. Il resto della pagina torna disponibile appena CamillaDSP si connette.")}
      </p>
      <div className="dev-columns">
        {sideCard("capture")}
        {sideCard("playback")}
      </div>
    </div>
  );
}
