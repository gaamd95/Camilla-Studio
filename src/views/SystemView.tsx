import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { remoteApi, systemApi, volumeSystemName } from "../api/system.ts";
import { StartupErrorBox } from "../components/StartupErrorBanner.tsx";
import type { CamillaProcessState, LogTail, RemoteAccessStatus, RemoteMode, SelfUpdateStatus, SelfUpdateStep, SystemStatus } from "../api/system.ts";
import { useEditLock } from "../state/lock.ts";
import { RemotePanel } from "./RemotePanel.tsx";
import { START_VIEW_OPTIONS, isViewId, readStartView, writeStartView } from "../state/startView.ts";
import { SYSTEM_TABS, readSystemTab, scalePreview, writeSystemTab } from "./system/tabs.ts";
import { setUpdateAvailable } from "../state/update.ts";
import type { SystemTabId } from "./system/tabs.ts";
import { locale, setLang, t, useLang } from "../i18n/index.ts";
import type { Lang } from "../i18n/index.ts";
import "./system.css";

const POLL_MS = 500;
const DB_FLOOR = -80;
const DB_CEILING = 10;

const formatDb = (db: number | null) =>
  db === null ? "—" : `${db.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} dB`;

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return t("{d} g {h} h", { d, h });
  if (h > 0) return t("{h} h {m} min", { h, m });
  if (m > 0) return t("{m} min {s} s", { m, s });
  return t("{s} s", { s });
}

const formatTime = (ms: number) => new Date(ms).toLocaleTimeString(locale());

const PROCESS_LABEL: Record<CamillaProcessState, string> = {
  managed: "Gestito da Studio",
  attached: "In esecuzione, avviato da fuori",
  waiting: "Caduto: nuovo tentativo tra poco",
  stopped: "Fermo",
};

const SAFETY_LABEL: Record<SystemStatus["volume_sync"]["safety"], string> = {
  off: "nessun mute automatico",
  "muted-waiting": "in mute: attendo il volume di sistema",
  synced: "volume sincronizzato",
  timeout: "in mute: volume di sistema non letto",
  manual: "mute tolto a mano",
};

/** Stato di /api/system riletto di continuo finché la vista è aperta. */
function useSystemStatus() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const stopped = useRef(false);

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    const tick = async () => {
      if (!document.hidden && !stopped.current) {
        try {
          const next = await systemApi.status(true);
          if (cancelled) return;
          setStatus(next);
          setOffline(false);
        } catch {
          if (cancelled) return;
          setOffline(true);
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const stop = useCallback(() => {
    stopped.current = true;
  }, []);
  return { status, setStatus, offline, stop };
}

interface PanelProps {
  status: SystemStatus;
  onStatus: (status: SystemStatus) => void;
}

function useAction(onStatus: (status: SystemStatus) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (action: () => Promise<SystemStatus>) => {
      setBusy(true);
      setError(null);
      try {
        onStatus(await action());
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [onStatus],
  );
  return { busy, error, run };
}

const clampDb = (value: number) => Math.min(DB_CEILING, Math.max(DB_FLOOR, Math.round(value * 10) / 10));
const parseDb = (text: string): number | null => {
  const value = Number(text.replace(",", "."));
  return text.trim() === "" || !Number.isFinite(value) ? null : clampDb(value);
};

function DbField(props: {
  label: string;
  hint: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="sys-field">
      <span className="sys-field-label">{props.label}</span>
      <span className="sys-field-input">
        <input
          type="number"
          inputMode="decimal"
          min={DB_FLOOR}
          max={DB_CEILING}
          step={1}
          value={props.value}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.target.value)}
        />
        <span>dB</span>
      </span>
      <span className="sys-field-hint">{props.hint}</span>
    </label>
  );
}

function Switch(props: { checked: boolean; disabled: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      className="sys-switch"
      disabled={props.disabled}
      onClick={props.onToggle}
    >
      <span className="sys-switch-track">
        <span className="sys-switch-thumb" />
      </span>
      <span>{props.label}</span>
    </button>
  );
}

/** Wording unico per lo stato della protezione mute, usato in Stato e in Volume. */
function safetyTone(sync: SystemStatus["volume_sync"]): "ok" | "warn" | "off" {
  return sync.safety === "synced" ? "ok" : sync.safety === "manual" || sync.safety === "off" ? "off" : "warn";
}

function UnmuteButton({ status, onStatus }: PanelProps) {
  const sync = status.volume_sync;
  const { busy, error, run } = useAction(onStatus);
  const stuck = sync.enabled
    ? sync.safety === "muted-waiting" || sync.safety === "timeout"
    : sync.muted_by_safety;
  if (!stuck) return null;
  return (
    <>
      <button
        type="button"
        className="ghost-button"
        disabled={busy || !sync.camilla_connected}
        onClick={() => run(() => systemApi.unmute())}
      >
        {t("Togli mute")}
      </button>
      {error && <span className="sys-error">{error}</span>}
    </>
  );
}

function VolumeTab({ status, onStatus }: PanelProps) {
  const sync = status.volume_sync;
  const { busy, error, run } = useAction(onStatus);
  const windows = sync.windows;
  const [enabled, setEnabled] = useState(sync.enabled);
  const [bidi, setBidi] = useState(sync.bidirectional);
  const [mute, setMute] = useState(sync.mute_until_synced);
  const [minText, setMinText] = useState(String(sync.db_min));
  const [maxText, setMaxText] = useState(String(sync.db_max));
  // l'ultima configurazione letta dal server: se cambia (altro client) il draft la segue solo se non sporco
  const server = `${sync.enabled}|${sync.bidirectional}|${sync.mute_until_synced}|${sync.db_min}|${sync.db_max}`;
  const seen = useRef(server);

  const min = parseDb(minText);
  const max = parseDb(maxText);
  const dirty =
    enabled !== sync.enabled ||
    bidi !== sync.bidirectional ||
    mute !== sync.mute_until_synced ||
    (min !== null && min !== sync.db_min) ||
    (max !== null && max !== sync.db_max);
  const invalid = min === null || max === null || min > max;

  useEffect(() => {
    if (seen.current === server) return;
    seen.current = server;
    setEnabled(sync.enabled);
    setBidi(sync.bidirectional);
    setMute(sync.mute_until_synced);
    setMinText(String(sync.db_min));
    setMaxText(String(sync.db_max));
  }, [server, sync]);

  const apply = () => {
    if (invalid) return;
    const patch: Parameters<typeof systemApi.setVolumeSync>[0] = {};
    if (enabled !== sync.enabled) patch.enabled = enabled;
    if (bidi !== sync.bidirectional) patch.bidirectional = bidi;
    if (mute !== sync.mute_until_synced) patch.mute_until_synced = mute;
    if (min !== sync.db_min) patch.db_min = min;
    if (max !== sync.db_max) patch.db_max = max;
    void run(() => systemApi.setVolumeSync(patch));
  };
  const revert = () => {
    setEnabled(sync.enabled);
    setBidi(sync.bidirectional);
    setMute(sync.mute_until_synced);
    setMinText(String(sync.db_min));
    setMaxText(String(sync.db_max));
  };

  if (!sync.available) {
    return (
      <section className="panel sys-panel sys-panel-wide">
        <header className="panel-head">
          <h2>{t("Volume di sistema")}</h2>
        </header>
        <p className="panel-note">{t("Non disponibile su questo sistema: serve Windows, Linux con PipeWire o PulseAudio (comando pactl), oppure macOS con gli strumenti da riga di comando (xcode-select --install). Il volume si regola dai fader.")}</p>
      </section>
    );
  }

  const preview = scalePreview(min ?? sync.db_min, max ?? sync.db_max);

  return (
    <>
      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>{t("Sincronizzazione")}</h2>
          <span className="panel-sub">{t("segue il volume del PC sul fader {target}", { target: sync.target })}</span>
        </header>
        <div className="sys-row">
          <Switch
            checked={enabled}
            disabled={busy}
            label={enabled ? t("Sincronizzazione attiva") : t("Sincronizzazione spenta")}
            onToggle={() => setEnabled(!enabled)}
          />
          {sync.enabled && (
            <span className="sys-badge" data-tone={sync.camilla_connected ? "ok" : "warn"}>
              <span className="led" />
              {sync.camilla_connected ? t("collegato a CamillaDSP") : t("CamillaDSP non raggiungibile")}
            </span>
          )}
        </div>
        <div className="sys-row">
          <Switch
            checked={bidi}
            disabled={busy}
            label={t("Bidirezionale: muovere il fader Main in Studio cambia anche il volume di sistema")}
            onToggle={() => setBidi(!bidi)}
          />
        </div>
        <div className="sys-row">
          <Switch
            checked={mute}
            disabled={busy}
            label={t("Mute all'avvio fino alla sincronizzazione")}
            onToggle={() => setMute(!mute)}
          />
        </div>
        <div className="sys-row">
          <span className="sys-badge" data-tone={safetyTone(sync)}>
            <span className="led" />
            {sync.enabled ? t("Protezione: {stato}", { stato: t(SAFETY_LABEL[sync.safety]) }) : t("Protezione: inattiva (sincronizzazione spenta)")}
          </span>
          <UnmuteButton status={status} onStatus={onStatus} />
        </div>
        {!sync.enabled && sync.muted_by_safety && (
          <p className="sys-error">
            {t("La sincronizzazione è spenta ma il suono potrebbe essere rimasto in mute di sicurezza: usa «Togli mute».")}
          </p>
        )}
        {sync.enabled && sync.safety === "timeout" && (
          <p className="sys-error">
            {t("In mute: volume di sistema non letto. Il suono resta spento finché non arriva la lettura o togli il mute a mano.")}
          </p>
        )}
        {!sync.enabled && (
          <p className="panel-note">
            {t("Con la sincronizzazione spenta non c'è nessun mute automatico: CamillaDSP parte con il volume che aveva. La protezione funziona solo con la sincronizzazione accesa.")}
          </p>
        )}
        <div className="sys-actions">
          <button
            type="button"
            className="ghost-button cfg-primary remote-apply"
            data-dirty={dirty}
            disabled={busy || !dirty || invalid}
            onClick={apply}
          >
            {t("Applica")}
          </button>
          {dirty && (
            <button type="button" className="ghost-button" disabled={busy} onClick={revert}>
              {t("Annulla")}
            </button>
          )}
          {dirty && <span className="panel-note">{t("Modifiche non ancora applicate.")}</span>}
        </div>
        {(error ?? sync.error) && <p className="sys-error">{error ?? sync.error}</p>}
        <p className="panel-note">
          {t("Prima di accenderla chiudi")} <code>volume_sync.py</code>{t(", altrimenti i due si contendono il fader.")}
        </p>
      </section>

      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>{t("Scala")}</h2>
          <span className="panel-sub">{t("da volume di sistema a dB")}</span>
        </header>
        <div className="sys-readout" data-muted={windows?.muted ?? false} data-live={sync.enabled}>
          <div className="sys-readout-values">
            <span className="sys-readout-big">{windows ? `${windows.percent}%` : "—"}</span>
            <span className="sys-readout-arrow" aria-hidden="true">
              →
            </span>
            <span className="sys-readout-big">{formatDb(sync.db)}</span>
            {windows?.muted && <span className="sys-tag">{t("mute")}</span>}
          </div>
          <div className="sys-bar" aria-hidden="true">
            <i style={{ width: `${windows ? windows.percent : 0}%` }} />
          </div>
          <div className="sys-readout-caption">
            {windows
              ? sync.enabled
                ? t("Volume di sistema → valore inviato a CamillaDSP")
                : t("Anteprima: con la sincronizzazione spenta non viene inviato nulla")
              : t("Lettura del volume di sistema…")}
          </div>
        </div>
        <div className="sys-fields">
          <DbField label={t("Minimo")} hint={t("con il volume di sistema al minimo")} value={minText} disabled={busy} onChange={setMinText} />
          <DbField label={t("Massimo")} hint={t("con il volume di sistema al 100%")} value={maxText} disabled={busy} onChange={setMaxText} />
        </div>
        {invalid && <p className="sys-error">{t("Valori non validi: il minimo non può superare il massimo.")}</p>}
        <table className="sys-scale">
          <thead>
            <tr>
              <th>{volumeSystemName(sync.backend)}</th>
              <th>CamillaDSP</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((row) => (
              <tr key={row.percent}>
                <td>{row.percent}%</td>
                <td>{row.db === null ? t("silenzio") : formatDb(row.db)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="panel-note">
          {t("La scala è lineare, come in")} <code>volume_sync.py</code>{t(": 50% sta a metà tra minimo e massimo; allo 0% esatto CamillaDSP va in silenzio. Il massimo può arrivare a +{n} dB.", { n: DB_CEILING })}
        </p>
      </section>
    </>
  );
}

function ProcessCard({ status, onStatus }: PanelProps) {
  const locked = useEditLock((s) => s.locked);
  const proc = status.camilladsp;
  const { busy, error, run } = useAction(onStatus);
  const confirmThen = (question: string, action: "stop" | "restart") => {
    if (window.confirm(question)) void run(() => systemApi.camilla(action));
  };

  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>CamillaDSP</h2>
        <span className="panel-sub">{t("processo")}</span>
      </header>
      <div className="sys-row">
        <span
          className="sys-badge"
          data-tone={proc.state === "managed" || proc.state === "attached" ? "ok" : proc.state === "waiting" ? "warn" : "off"}
        >
          <span className="led" />
          {t(PROCESS_LABEL[proc.state])}
        </span>
      </div>
      <dl className="sys-facts">
        <div>
          <dt>PID</dt>
          <dd>{proc.pid ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("Acceso da")}</dt>
          <dd>{formatDuration(proc.uptime_s)}</dd>
        </div>
        <div>
          <dt>{t("Riavvii automatici")}</dt>
          <dd>{proc.restarts}</dd>
        </div>
        <div>
          <dt>{t("Ultima chiusura")}</dt>
          <dd>
            {proc.last_exit
              ? `${formatTime(proc.last_exit.at)} · ${proc.last_exit.signal ?? t("codice {code}", { code: String(proc.last_exit.code) })}`
              : "—"}
          </dd>
        </div>
      </dl>
      {proc.manage ? (
        <>
          <div className="sys-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={locked || busy || proc.state === "managed" || proc.state === "attached"}
              onClick={() => run(() => systemApi.camilla("start"))}
            >
              {t("Avvia")}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={locked || busy || proc.state !== "managed"}
              onClick={() => confirmThen(t("Riavviare CamillaDSP? L'audio si interrompe per qualche secondo."), "restart")}
            >
              {t("Riavvia")}
            </button>
            <button
              type="button"
              className="ghost-button sys-danger"
              disabled={locked || busy || (proc.state !== "managed" && proc.state !== "waiting")}
              onClick={() => confirmThen(t("Fermare CamillaDSP? L'audio si interrompe."), "stop")}
            >
              {t("Ferma")}
            </button>
          </div>
          {locked && <p className="panel-note">{t("Blocco modifiche attivo: avvio, riavvio e arresto sono disabilitati.")}</p>}
          {proc.state === "attached" && (
            <p className="panel-note">
              {t("CamillaDSP era già in esecuzione quando Studio è partito: Studio non ne avvia un secondo e non lo ferma. Se viene chiuso, Studio lo riavvia da sé.")}
            </p>
          )}
        </>
      ) : (
        <p className="panel-note">{t("Studio non gestisce il processo: vedi la scheda «Avvio».")}</p>
      )}
      {proc.startup_error && <StartupErrorBox err={proc.startup_error} />}
      {(error ?? proc.error) && <p className="sys-error">{error ?? proc.error}</p>}
    </section>
  );
}

function SummaryCards({ status, onStatus }: PanelProps) {
  const locked = useEditLock((s) => s.locked);
  const [remote, setRemote] = useState<RemoteAccessStatus | null>(null);
  useEffect(() => {
    remoteApi.get().then(setRemote, () => setRemote(null));
  }, []);
  const { studio, volume_sync: sync } = status;
  const protection = sync.enabled ? t(SAFETY_LABEL[sync.safety]) : t("sincronizzazione spenta");

  return (
    <section className="panel sys-panel sys-panel-wide">
      <header className="panel-head">
        <h2>{t("In sintesi")}</h2>
      </header>
      <div className="sys-cards">
        <div className="sys-card">
          <h3 className="sys-subhead">Studio</h3>
          <p className="sys-card-main">v{studio.version}</p>
          <p className="panel-note">
            {t("PID {pid} · acceso da {durata}", { pid: studio.pid, durata: formatDuration(studio.uptime_s) })}
          </p>
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">Volume sync</h3>
          {sync.available ? (
            <>
              <span className="sys-badge" data-tone={sync.enabled ? safetyTone(sync) : "off"}>
                <span className="led" />
                {sync.enabled ? t("Attivo") : t("Spento")}
              </span>
              <p className="panel-note">{t("Protezione mute: {stato}.", { stato: protection })}</p>
              <div className="sys-actions">
                <UnmuteButton status={status} onStatus={onStatus} />
              </div>
            </>
          ) : (
            <p className="panel-note">{t("Non disponibile su questo sistema.")}</p>
          )}
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">{t("Blocco modifiche")}</h3>
          <span className="sys-badge" data-tone={locked ? "warn" : "ok"}>
            <span className="led" />
            {locked ? t("Attivo") : t("Non attivo")}
          </span>
          <p className="panel-note">{locked ? t("Config e processo non si possono cambiare.") : t("Le modifiche sono permesse.")}</p>
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">{t("Accesso remoto")}</h3>
          <p className="sys-card-main">
            {remote ? t(MODE_SHORT[remote.mode]) : "—"}
          </p>
          <p className="panel-note">
            <code>
              {studio.bind_address}
              {remote ? `:${remote.port}` : ""}
            </code>
            {remote && remote.lan_urls[0] && (
              <>
                {" "}
                · <code>{remote.lan_urls[0]}</code>
              </>
            )}
          </p>
        </div>
      </div>
      {studio.lan_exposed && (
        <p className="sys-error" role="alert">
          <span className="sys-badge" data-tone="warn">
            <span className="led" />
            {t("Accessibile in rete")}
          </span>{" "}
          {t("Studio ascolta su")} <code>{studio.bind_address}</code>{t(": i dispositivi della rete locale ammessi possono pilotare CamillaDSP e leggere o modificare le config. Limita l'accesso (o scegli «Solo questo PC») nella scheda «Accesso remoto».")}
        </p>
      )}
    </section>
  );
}

const MODE_SHORT: Record<RemoteMode, string> = {
  local: "Solo questo PC",
  lan: "Tutta la rete",
  allowlist: "Solo IP consentiti",
};

function UpdateHowTo({ windows }: { windows: boolean }) {
  return (
    <>
      <p className="panel-note">{t("Per aggiornare, nella cartella di Studio esegui:")}</p>
      {windows ? (
        <p className="sys-command">
          <code>git pull</code> {t("poi")} <code>npm.cmd ci</code> {t("e")} <code>npm.cmd run build</code>
        </p>
      ) : (
        <p className="sys-command">
          <code>git pull &amp;&amp; npm ci &amp;&amp; npm run build</code>
        </p>
      )}
      <p className="panel-note">
        {t("oppure rilancia")} <code>{windows ? "install.ps1" : "./install.sh"}</code>
        {t(". Poi riavvia Studio.")}
      </p>
    </>
  );
}

const SELF_UPDATE_STEPS: Array<{ id: SelfUpdateStep; label: string }> = [
  { id: "fetch", label: "Download da GitHub" },
  { id: "checkout", label: "Passaggio alla nuova versione" },
  { id: "deps", label: "Dipendenze" },
  { id: "build", label: "Interfaccia" },
  { id: "restart", label: "Riavvio di Studio" },
];

/**
 * Dopo "Aggiorna ora" Studio si riavvia: si aspetta che risponda con la nuova versione e si
 * ricarica la pagina (l'interfaccia nuova è già pronta in dist/).
 */
function useReloadAfterUpdate(self: SelfUpdateStatus | undefined) {
  // si ricorda la versione attesa appena il server dice "restarting": quando la nuova Studio
  // risponde lo stato torna "idle" (o manca, con versioni vecchie), ma l'attesa deve continuare
  const [target, setTarget] = useState<string | null>(null);
  const restartingTo = self?.state === "restarting" ? self.target : null;
  useEffect(() => {
    if (restartingTo) setTarget(restartingTo);
  }, [restartingTo]);
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const started = Date.now();
    const tick = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const body = (await res.json()) as { version?: string };
        if (!cancelled && body.version === target) {
          window.location.reload();
          return;
        }
      } catch {
        // Studio si sta riavviando
      }
      if (!cancelled && Date.now() - started < 180_000) window.setTimeout(tick, 1000);
    };
    const timer = window.setTimeout(tick, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [target]);
  return target;
}

function SelfUpdateBox({ status, onStatus, actions }: PanelProps & { actions: ReactNode }) {
  const self = status.self_update;
  const update = status.update;
  const { busy, error, run } = useAction(onStatus);
  const locked = useEditLock((s) => s.locked);
  const waitingFor = useReloadAfterUpdate(self);
  const row = (button: ReactNode) => (
    <div className="sys-actions">
      {button}
      {actions}
    </div>
  );
  if (!self) {
    return (
      <>
        {update.available && <UpdateHowTo windows={status.platform === "win32"} />}
        {row(null)}
      </>
    );
  }
  if (waitingFor && self.state !== "running" && self.state !== "failed") {
    return <p className="panel-note">{t("Studio si sta riavviando: la pagina si ricarica da sola.")}</p>;
  }
  const working = self.state === "running" || self.state === "restarting";
  if (!working && !update.available) return row(null);
  const current = self.step ? SELF_UPDATE_STEPS.findIndex((s) => s.id === self.step) : -1;
  const install = () => {
    const question = t(
      "Installare la versione {v}? Studio la scarica, la prepara e si riavvia da solo. CamillaDSP resta acceso: la musica non si ferma.",
      { v: update.latest ?? "" },
    );
    if (window.confirm(question)) void run(() => systemApi.updateInstall());
  };
  return (
    <>
      {working || self.state === "failed" ? (
        <ol className="sys-steps">
          {SELF_UPDATE_STEPS.map((s, i) => {
            const state =
              self.state === "failed" && i === current ? "failed" : i < current || (self.state === "restarting" && i <= current) ? "done" : i === current ? "active" : "todo";
            return (
              <li key={s.id} data-state={state}>
                <span className="led" />
                {t(s.label)}
              </li>
            );
          })}
        </ol>
      ) : null}
      {self.state === "restarting" && <p className="panel-note">{t("Studio si sta riavviando: la pagina si ricarica da sola.")}</p>}
      {self.state === "failed" && self.error && <p className="sys-error">{self.error}</p>}
      {self.state === "failed" && self.log.length > 0 && (
        <details className="sys-log-details">
          <summary>{t("Dettagli")}</summary>
          <pre className="sys-log">{self.log.join("\n")}</pre>
        </details>
      )}
      {!working && update.available && !self.supported && (
        <>
          {self.reason && <p className="panel-note">{self.reason}</p>}
          <UpdateHowTo windows={status.platform === "win32"} />
        </>
      )}
      {!working &&
        row(
          update.available && self.supported ? (
            <button type="button" className="ghost-button cfg-primary" disabled={busy || locked} title={locked ? t("Modifiche bloccate") : undefined} onClick={install}>
              {self.state === "failed" ? t("Riprova") : t("Aggiorna ora")}
            </button>
          ) : null,
        )}
      {error && <p className="sys-error">{error}</p>}
    </>
  );
}

function UpdatesPanel({ status, onStatus }: PanelProps) {
  const update = status.update;
  const { busy, error, run } = useAction(onStatus);
  const checking = busy || update.checking;
  const formatDate = (iso: string | null) => {
    const ms = iso ? Date.parse(iso) : Number.NaN;
    return Number.isFinite(ms) ? new Date(ms).toLocaleDateString(locale()) : null;
  };
  const published = formatDate(update.published_at);

  let badge: { tone: "ok" | "warn" | "off"; text: string };
  if (update.forced_off) badge = { tone: "off", text: t("Disattivato dall'ambiente (STUDIO_NO_UPDATE_CHECK=1)") };
  else if (!update.enabled) badge = { tone: "off", text: t("Controllo disattivato") };
  else if (update.available) badge = { tone: "warn", text: t("Versione {v} disponibile", { v: update.latest ?? "" }) };
  else if (checking && update.checked_at === null) badge = { tone: "off", text: t("Controllo in corso…") };
  else if (update.latest !== null && update.error === null) badge = { tone: "ok", text: t("Studio è aggiornato") };
  else if (update.checked_at === null) badge = { tone: "off", text: t("Non ancora controllato") };
  else badge = { tone: "off", text: t("Stato sconosciuto") };

  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>{t("Aggiornamenti")}</h2>
        <span className="panel-sub">v{update.current}</span>
      </header>
      <div className="sys-row">
        <span className="sys-badge" data-tone={badge.tone}>
          <span className="led" />
          {badge.text}
        </span>
        {update.available && update.url && (
          <a href={update.url} target="_blank" rel="noopener noreferrer">
            {t("Note di rilascio")}
          </a>
        )}
      </div>
      <dl className="sys-facts">
        <div>
          <dt>{t("Versione installata")}</dt>
          <dd>v{update.current}</dd>
        </div>
        <div>
          <dt>{t("Ultima versione")}</dt>
          <dd>
            {update.latest ? `v${update.latest}` : "—"}
            {update.latest && published ? ` · ${published}` : ""}
          </dd>
        </div>
        <div>
          <dt>{t("Ultimo controllo")}</dt>
          <dd>{update.checked_at === null ? "—" : new Date(update.checked_at).toLocaleString(locale())}</dd>
        </div>
      </dl>
      <SelfUpdateBox
        status={status}
        onStatus={onStatus}
        actions={
          <button
            type="button"
            className="ghost-button"
            disabled={!update.enabled || checking}
            onClick={() => run(() => systemApi.updateCheck({ check_now: true }))}
          >
            {checking ? t("Controllo in corso…") : t("Controlla ora")}
          </button>
        }
      />
      <Switch
        checked={update.enabled}
        disabled={update.forced_off || busy}
        label={t("Controlla gli aggiornamenti")}
        onToggle={() => run(() => systemApi.updateCheck({ enabled: !update.enabled }))}
      />
      <p className="panel-note">{t("Contatta GitHub una volta al giorno per sapere se c'è una nuova versione; non invia dati personali.")}</p>
      {(error ?? update.error) && <p className="sys-error">{error ?? update.error}</p>}
    </section>
  );
}

function LogsPanel({ status }: { status: SystemStatus }) {
  const [log, setLog] = useState<LogTail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLPreElement>(null);

  const open = async (id: string) => {
    setError(null);
    try {
      setLog(await systemApi.log(id));
    } catch (err) {
      setError((err as Error).message);
    }
  };
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [log]);

  return (
    <section className="panel sys-panel sys-panel-wide">
      <header className="panel-head">
        <h2>Log</h2>
        <span className="panel-sub">{t("cartella data/")}</span>
      </header>
      <div className="sys-actions">
        {status.logs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className="ghost-button"
            aria-pressed={log?.id === entry.id}
            onClick={() => open(entry.id)}
          >
            {entry.label}
          </button>
        ))}
        {log && (
          <>
            <button type="button" className="ghost-button" onClick={() => open(log.id)}>
              {t("Aggiorna")}
            </button>
            <button type="button" className="ghost-button" onClick={() => setLog(null)}>
              {t("Chiudi")}
            </button>
          </>
        )}
      </div>
      {error && <p className="sys-error">{error}</p>}
      {log &&
        (log.exists ? (
          <>
            <pre className="sys-log" ref={body} tabIndex={0}>
              {log.text || t("(vuoto)")}
            </pre>
            <p className="panel-note">
              {log.truncated ? t("Ultime righe · ") : ""}
              {Math.max(1, Math.round(log.size / 1024)).toLocaleString(locale())} kB
            </p>
          </>
        ) : (
          <p className="panel-note">
            {t("Questo log non esiste ancora: viene creato quando")}{" "}
            {log.id === "studio"
              ? status.platform === "win32"
                ? t("Studio parte con start-studio-hidden.vbs.")
                : t("Studio parte in background (avvio automatico o start-studio.sh --background).")
              : t("è Studio ad avviare CamillaDSP (camilladsp.manage: true).")}
          </p>
        ))}
    </section>
  );
}


function ShutdownPanel({ status, onShutdown }: { status: SystemStatus; onShutdown: () => void }) {
  const [stopCamilla, setStopCamilla] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owned = status.camilladsp.state === "managed";
  const { studio } = status;

  const shutdown = async () => {
    const alsoCamilla = owned && stopCamilla;
    const question = alsoCamilla
      ? t("Spegnere Camilla Studio e fermare anche CamillaDSP? L'audio si interrompe.")
      : t("Spegnere Camilla Studio?");
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    try {
      await systemApi.shutdown(alsoCamilla);
      onShutdown();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="panel sys-panel sys-panel-wide">
      <header className="panel-head">
        <h2>{t("Spegni Studio")}</h2>
      </header>
      <p className="panel-note">
        {t("Chiude il server di Camilla Studio (utile quando è partito nascosto). CamillaDSP continua a suonare, a meno che lo abbia avviato Studio e tu scelga di fermarlo.")}
      </p>
      <label className="sys-check" data-disabled={!owned}>
        <input
          type="checkbox"
          checked={owned && stopCamilla}
          disabled={!owned || busy}
          onChange={(event) => setStopCamilla(event.target.checked)}
        />
        <span>{t("Ferma anche CamillaDSP")}{!owned && t(" (non avviato da Studio)")}</span>
      </label>
      <div className="sys-actions">
        <button type="button" className="ghost-button sys-danger" disabled={busy || !studio.can_shutdown} onClick={shutdown}>
          {t("Spegni Studio")}
        </button>
      </div>
      {error && <p className="sys-error">{error}</p>}
    </section>
  );
}

function autostartSub(kind: SystemStatus["autostart"]["kind"]): string {
  if (kind === "windows") return t("con Windows");
  if (kind === "systemd") return t("all'accesso, servizio systemd");
  if (kind === "launchd") return t("all'accesso, LaunchAgent");
  return "";
}

function StartupTab({ status }: { status: SystemStatus }) {
  const proc = status.camilladsp;
  const { autostart } = status;
  const windows = status.platform === "win32";
  return (
    <>
      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>{t("CamillaDSP gestito")}</h2>
          <span className="panel-sub">{t("sola lettura")}</span>
        </header>
        {proc.manage ? (
          <>
            <p className="panel-note">{t("Studio avvia CamillaDSP nascosto e lo riavvia da sé se cade. Comando:")}</p>
            <p className="sys-command">
              <code>
                {proc.exe} {(proc.launch_args ?? proc.args).join(" ")}
              </code>
            </p>
            {proc.next_config && (
              <p className="panel-note">
                {proc.next_config.path ? (
                  <>
                    {t("Config al prossimo avvio:")} <code>{proc.next_config.path}</code>{" "}
                    {proc.next_config.source === "statefile" ? t("(dallo statefile)") : t("(da camilladsp.args)")}
                  </>
                ) : (
                  t("Nessuna config indicata: né lo statefile né camilladsp.args ne contengono una.")
                )}
                {proc.next_config.warning === "state_config_missing" && (
                  <>
                    {" "}
                    {t("Attenzione: lo statefile indica una config che non esiste:")} <code>{proc.next_config.statefile_config}</code>
                  </>
                )}
              </p>
            )}
            <p className="panel-note">
              {t("Per cambiarlo modifica")} <code>camilladsp</code> {t("in")} <code>studio.yml</code> {t("e riavvia Studio.")}
            </p>
          </>
        ) : (
          <p className="panel-note">
            {t("Studio non gestisce il processo: CamillaDSP va avviato a parte. Per farlo avviare a Studio (nascosto, senza finestre, con riavvio automatico) imposta")} <code>camilladsp.manage: true</code> {t("in")} <code>studio.yml</code> {t("e riavvia Studio.")}
          </p>
        )}
      </section>

      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>{t("Avvio automatico")}</h2>
          <span className="panel-sub">{autostartSub(autostart.kind)}</span>
        </header>
        {windows ? (
          <p className="panel-note">
            <code>start-studio-hidden.vbs</code> {t("avvia Studio nascosto, senza finestre nella barra delle applicazioni, e apre il browser quando è pronto.")} <code>start-studio.bat</code> {t("resta per vedere i messaggi a schermo.")}
          </p>
        ) : (
          <p className="panel-note">
            <code>start-studio.sh</code> {t("avvia Studio nel terminale e apre il browser quando è pronto; con")} <code>--background</code> {t("resta acceso anche chiudendo il terminale (messaggi in data/studio.log).")}
          </p>
        )}
        {autostart.supported ? (
          <>
            <p className="sys-row">
              <span className="sys-badge" data-tone={autostart.installed ? "ok" : "off"}>
                <span className="led" />
                {autostart.installed ? t("Avvio automatico: attivo") : t("Avvio automatico: non attivo")}
              </span>
            </p>
            <p className="panel-note">
              {t("Per")} {autostart.installed ? t("toglierlo") : t("attivarlo")}
              {windows ? t(", clic destro → «Esegui con PowerShell» su:") : t(", esegui in un terminale:")}
            </p>
            <p className="sys-command">
              <code>
                {windows ? "" : "sh "}
                {autostart.installed ? autostart.uninstall_script : autostart.install_script}
              </code>
            </p>
            {autostart.kind === "systemd" && !autostart.installed && (
              <p className="panel-note">
                {t("Per farlo partire all'accensione anche senza accedere (Raspberry Pi senza schermo) aggiungi")} <code>--boot</code>
                {t(": abilita il «linger» dell'utente con loginctl.")}
              </p>
            )}
          </>
        ) : (
          <p className="panel-note">{t("L'avvio automatico con gli script inclusi non è disponibile su questo sistema.")}</p>
        )}
      </section>

      {windows && (
        <section className="panel sys-panel sys-panel-wide">
          <header className="panel-head">
            <h2>{t("Icona nella barra di sistema")}</h2>
          </header>
          <p className="panel-note">
            {t("Quando Studio parte nascosto (avvio automatico o")} <code>start-studio-hidden.vbs</code>{t(") compare un'icona vicino all'orologio, nella freccina delle app in background. Clic: apre Studio nel browser. Tasto destro: sincronizza volume (on/off), riavvia CamillaDSP, esci (lasciando acceso CamillaDSP) o esci e ferma CamillaDSP. L'icona è grigia quando CamillaDSP è fermo o il suono è in mute di sicurezza.")}
          </p>
        </section>
      )}
    </>
  );
}

function PreferencesTab() {
  const lang = useLang((s) => s.lang);
  const saved = readStartView();
  const [start, setStart] = useState(saved);
  const [applied, setApplied] = useState(saved);
  const dirty = start !== applied;
  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>{t("Preferenze di questa interfaccia")}</h2>
        <span className="panel-sub">{t("solo per questo dispositivo")}</span>
      </header>
      <label className="gr-meta">
        <span>{t("Pagina iniziale")}</span>
        <select
          className="eq-input"
          value={start}
          onChange={(e) => {
            if (isViewId(e.target.value)) setStart(e.target.value);
          }}
        >
          {START_VIEW_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="panel-note">{t("È la pagina che si apre all'avvio di Studio su questo browser.")}</p>
      <label className="gr-meta">
        <span>{t("Lingua")}</span>
        <select className="eq-input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          <option value="it">Italiano</option>
          <option value="en">English</option>
        </select>
      </label>
      <div className="sys-actions">
        <button
          type="button"
          className="ghost-button cfg-primary remote-apply"
          data-dirty={dirty}
          disabled={!dirty}
          onClick={() => {
            writeStartView(start);
            setApplied(start);
          }}
        >
          {t("Applica")}
        </button>
        {dirty && <span className="panel-note">{t("Modifiche non ancora applicate.")}</span>}
      </div>
    </section>
  );
}

export function SystemView() {
  const { status, setStatus, offline, stop } = useSystemStatus();
  const [shutDown, setShutDown] = useState(false);
  const [tab, setTab] = useState<SystemTabId>(() => readSystemTab());
  const updateAvailable = status?.update?.available;
  const updateLatest = status?.update?.latest;
  useEffect(() => {
    if (updateAvailable !== undefined) setUpdateAvailable(updateAvailable, updateLatest ?? null);
  }, [updateAvailable, updateLatest]);

  const select = (next: SystemTabId) => {
    setTab(next);
    writeSystemTab(next);
  };

  if (shutDown) {
    return (
      <div className="empty">
        <div className="empty-title">{t("Camilla Studio è stato spento")}</div>
        <p>
          {t("Puoi chiudere questa scheda. Per riaccenderlo usa")}{" "}
          {status && status.platform !== "win32" ? (
            <code>start-studio.sh</code>
          ) : (
            <>
              <code>start-studio-hidden.vbs</code> {t("oppure")} <code>start-studio.bat</code>
            </>
          )}
          .
        </p>
      </div>
    );
  }
  if (!status) {
    return (
      <div className="empty">
        <div className="empty-title">{offline ? t("Server di Studio non raggiungibile") : t("Lettura dello stato…")}</div>
        {offline && <p>{t("Nuovo tentativo automatico tra poco.")}</p>}
      </div>
    );
  }

  return (
    <div className="system-shell">
      <div className="sys-tabs" role="tablist" aria-label={t("Sezioni di Sistema")}>
        {SYSTEM_TABS.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            id={`sys-tab-${tb.id}`}
            aria-selected={tab === tb.id}
            aria-controls="sys-tabpanel"
            className="sys-tab"
            onClick={() => select(tb.id)}
          >
            {t(tb.label)}
          </button>
        ))}
      </div>
      <div className="system-view" role="tabpanel" id="sys-tabpanel" aria-labelledby={`sys-tab-${tab}`} data-offline={offline}>
        {offline && (
          <p className="sys-error sys-panel-wide">{t("Server di Studio non raggiungibile: i dati qui sotto non sono aggiornati.")}</p>
        )}
        {tab === "stato" && (
          <>
            <SummaryCards status={status} onStatus={setStatus} />
            <ProcessCard status={status} onStatus={setStatus} />
            <UpdatesPanel status={status} onStatus={setStatus} />
            <LogsPanel status={status} />
            <ShutdownPanel
              status={status}
              onShutdown={() => {
                stop();
                setShutDown(true);
              }}
            />
          </>
        )}
        {tab === "volume" && <VolumeTab status={status} onStatus={setStatus} />}
        {tab === "remoto" && <RemotePanel />}
        {tab === "avvio" && <StartupTab status={status} />}
        {tab === "preferenze" && <PreferencesTab />}
      </div>
    </div>
  );
}
