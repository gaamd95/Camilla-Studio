import { useEffect, useState } from "react";
import { remoteApi } from "../api/system.ts";
import type { RemoteAccessStatus, RemoteMode } from "../api/system.ts";
import { t } from "../i18n/index.ts";
import { QrCode } from "../components/QrCode.tsx";

const MODES: Array<{ id: RemoteMode; label: string; hint: string }> = [
  { id: "local", label: "Solo questo PC", hint: "Ascolta solo su 127.0.0.1: nessun altro dispositivo può collegarsi." },
  { id: "lan", label: "Tutti i dispositivi della rete", hint: "Ascolta su 0.0.0.0: chiunque sia sulla tua rete locale può collegarsi (meglio con un PIN)." },
  { id: "allowlist", label: "Solo indirizzi IP consentiti", hint: "Ascolta su 0.0.0.0 ma risponde solo agli indirizzi dell'elenco." },
];

/** Accesso da altri dispositivi: modalità, elenco IP, PIN, indirizzi da aprire dal telefono. */
export function RemotePanel() {
  const [remote, setRemote] = useState<RemoteAccessStatus | null>(null);
  const [mode, setMode] = useState<RemoteMode>("local");
  const [ips, setIps] = useState<string[]>([]);
  const [newIp, setNewIp] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const adopt = (r: RemoteAccessStatus) => {
    setRemote(r);
    setMode(r.mode);
    setIps(r.allowed_ips);
  };
  useEffect(() => {
    remoteApi.get().then(adopt, (e: Error) => setError(e.message));
  }, []);

  if (!remote) return error ? <p className="sys-error sys-panel-wide">{error}</p> : null;
  const readOnly = !remote.client_is_local;
  const dirty = mode !== remote.mode || JSON.stringify(ips) !== JSON.stringify(remote.allowed_ips);

  const addIp = () => {
    const value = newIp.trim();
    if (!value) return;
    if (!ips.includes(value)) setIps([...ips, value]);
    setNewIp("");
  };
  const apply = async (patch: { pin?: string | null } = {}) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      adopt(await remoteApi.set({ mode, allowed_ips: newIp.trim() ? [...ips, newIp.trim()] : ips, ...patch }));
      setNewIp("");
      setPin("");
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel sys-panel sys-panel-wide">
      <header className="panel-head">
        <h2>{t("Accesso da altri dispositivi")}</h2>
        <span className="panel-sub">
          {t("in ascolto su")} <code>{remote.bind_address}:{remote.port}</code>
        </span>
      </header>

      {readOnly && (
        <p className="panel-note">{t("Queste impostazioni si cambiano solo dal PC su cui gira Studio.")}</p>
      )}

      <fieldset className="sys-radios" disabled={readOnly || busy}>
        {MODES.map((m) => (
          <label key={m.id} className="sys-check">
            <input type="radio" name="remote-mode" checked={mode === m.id} onChange={() => setMode(m.id)} />
            <span>
              <b>{t(m.label)}</b>
              <br />
              <small>{t(m.hint)}</small>
            </span>
          </label>
        ))}

        {mode === "allowlist" && (
          <div className="remote-ips">
            <h3 className="sys-subhead">{t("Indirizzi consentiti")}</h3>
            <p className="panel-note">{t("Indirizzi IP o reti, per esempio 192.168.1.50 oppure 192.168.1.0/24. Questo PC è sempre ammesso.")}</p>
            <ul className="remote-list">
              {ips.map((ip) => (
                <li key={ip}>
                  <code>{ip}</code>
                  <button type="button" className="ghost-button" onClick={() => setIps(ips.filter((x) => x !== ip))}>
                    {t("Togli")}
                  </button>
                </li>
              ))}
              {ips.length === 0 && <li className="panel-note">{t("Nessun indirizzo: aggiungine almeno uno.")}</li>}
            </ul>
            <div className="sys-row">
              <input
                className="eq-input"
                value={newIp}
                placeholder="192.168.1.0/24"
                onChange={(e) => setNewIp(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addIp()}
              />
              <button type="button" className="ghost-button" onClick={addIp}>
                {t("Aggiungi")}
              </button>
            </div>
          </div>
        )}
      </fieldset>

      <div className="sys-actions">
        <button type="button" className="ghost-button cfg-primary remote-apply" data-dirty={dirty} disabled={readOnly || busy || !dirty} onClick={() => void apply()}>
          {t("Applica")}
        </button>
        {saved && <span className="panel-note">{t("Applicato: Studio ascolta sul nuovo indirizzo, CamillaDSP non è stato toccato.")}</span>}
      </div>
      {error && <p className="sys-error">{error}</p>}

      <h3 className="sys-subhead">{t("PIN per i dispositivi remoti")}</h3>
      <p className="panel-note">
        {remote.pin_set ? t("Un PIN è impostato: i dispositivi remoti lo inseriscono una volta.") : t("Nessun PIN.")} {t("Questo PC non lo richiede mai.")}
      </p>
      <div className="sys-row">
        <input
          className="eq-input"
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          placeholder={t("4-12 cifre")}
          value={pin}
          disabled={readOnly || busy}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
        />
        <button type="button" className="ghost-button" disabled={readOnly || busy || pin.length < 4} onClick={() => void apply({ pin })}>
          {remote.pin_set ? t("Cambia PIN") : t("Imposta PIN")}
        </button>
        {remote.pin_set && (
          <button type="button" className="ghost-button" disabled={readOnly || busy} onClick={() => void apply({ pin: null })}>
            {t("Togli PIN")}
          </button>
        )}
      </div>

      {
        <>
          <h3 className="sys-subhead">
            {remote.mode === "local" ? t("Indirizzi di questo PC in rete") : t("Indirizzi da aprire da telefono o tablet")}
          </h3>
          {remote.mode === "local" && (
            <p className="panel-note">
              {t("Ora l'accesso è limitato a questo PC: questi indirizzi funzioneranno da telefono o tablet dopo aver scelto «Tutti i dispositivi della rete» o «Solo indirizzi IP consentiti» e premuto Applica.")}
            </p>
          )}
          {remote.lan_urls.length > 0 ? (
            remote.mode !== "local" ? (
              <>
                <ul className="remote-qr-list">
                  {remote.lan_urls.map((u) => (
                    <li key={u} className="remote-qr">
                      <QrCode value={u} size={148} label={t("QR code per aprire {url}", { url: u })} />
                      <div className="remote-qr-text">
                        <code>{u}</code>
                        <span className="panel-note">{t("Inquadralo con la fotocamera di iPhone, iPad o Android e tocca il link che compare.")}</span>
                      </div>
                    </li>
                  ))}
                </ul>
                <ul className="remote-tips">
                  <li>{t("Il telefono o il tablet deve essere collegato alla stessa rete Wi-Fi di questo PC (non alla rete dati e non a una rete ospiti).")}</li>
                  <li>{t("Questo PC deve restare acceso, con Studio in funzione.")}</li>
                  {remote.lan_urls.length > 1 && <li>{t("Ci sono più indirizzi perché il PC è collegato a più reti: usa quello della rete a cui è collegato il telefono.")}</li>}
                  {remote.pin_set && <li>{t("All'apertura verrà chiesto il PIN.")}</li>}
                  <li>{t("Su iPhone e iPad puoi tenerlo come un'app: in Safari tocca Condividi → «Aggiungi alla schermata Home».")}</li>
                  <li>{t("Su Mac, se il firewall è attivo e il telefono non si collega: Impostazioni di Sistema → Rete → Firewall → Opzioni, e consenti le connessioni in entrata a «node».")}</li>
                </ul>
              </>
            ) : (
              <ul className="remote-list">
                {remote.lan_urls.map((u) => (
                  <li key={u}>
                    <code>{u}</code>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="panel-note">{t("Nessuna rete locale trovata su questo PC.")}</p>
          )}
          <p className="panel-note">
            {t("Su Windows, se il telefono non si collega, consenti Node.js nel Firewall di Windows (reti private): apri «Consenti app tramite Windows Defender Firewall» → «Modifica impostazioni» → «Consenti un'altra app…», scegli")}{" "}
            <code>node.exe</code> {t("(la cartella di Node.js, per esempio")} <code>C:\Program Files\nodejs</code>{t("), poi spunta «Privata» e conferma. Studio non modifica il firewall da solo.")}
          </p>
        </>
      }
    </section>
  );
}
