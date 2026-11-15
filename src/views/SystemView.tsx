import { useCallback, useEffect, useRef, useState } from "react";
import { remoteApi, systemApi } from "../api/system.ts";
import type { CamillaProcessState, LogTail, RemoteAccessStatus, RemoteMode, SystemStatus } from "../api/system.ts";
import { useEditLock } from "../state/lock.ts";
import { RemotePanel } from "./RemotePanel.tsx";
import { START_VIEW_OPTIONS, isViewId, readStartView, writeStartView } from "../state/startView.ts";
import { SYSTEM_TABS, readSystemTab, scalePreview, writeSystemTab } from "./system/tabs.ts";
import type { SystemTabId } from "./system/tabs.ts";
import "./system.css";

const POLL_MS = 500;
const DB_FLOOR = -80;
const DB_CEILING = 10;

const formatDb = (db: number | null) =>
  db === null ? "—" : `${db.toLocaleString("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} dB`;

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d} g ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${s} s`;
  return `${s} s`;
}

const formatTime = (ms: number) => new Date(ms).toLocaleTimeString("it-IT");

const PROCESS_LABEL: Record<CamillaProcessState, string> = {
  managed: "Gestito da Studio",
  attached: "In esecuzione, avviato da fuori",
  waiting: "Caduto: nuovo tentativo tra poco",
  stopped: "Fermo",
};

const SAFETY_LABEL: Record<SystemStatus["volume_sync"]["safety"], string> = {
  off: "nessun mute automatico",
  "muted-waiting": "in mute: attendo il volume di Windows",
  synced: "volume sincronizzato",
  timeout: "in mute: volume di Windows non letto",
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
        Togli mute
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
          <h2>Volume di Windows</h2>
        </header>
        <p className="panel-note">Disponibile solo su Windows: su questo sistema il volume si regola dai fader.</p>
      </section>
    );
  }

  const preview = scalePreview(min ?? sync.db_min, max ?? sync.db_max);

  return (
    <>
      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>Sincronizzazione</h2>
          <span className="panel-sub">segue il volume del PC sul fader {sync.target}</span>
        </header>
        <div className="sys-row">
          <Switch
            checked={enabled}
            disabled={busy}
            label={enabled ? "Sincronizzazione attiva" : "Sincronizzazione spenta"}
            onToggle={() => setEnabled(!enabled)}
          />
          {sync.enabled && (
            <span className="sys-badge" data-tone={sync.camilla_connected ? "ok" : "warn"}>
              <span className="led" />
              {sync.camilla_connected ? "collegato a CamillaDSP" : "CamillaDSP non raggiungibile"}
            </span>
          )}
        </div>
        <div className="sys-row">
          <Switch
            checked={bidi}
            disabled={busy}
            label="Bidirezionale: muovere il fader Main in Studio cambia anche il volume di Windows"
            onToggle={() => setBidi(!bidi)}
          />
        </div>
        <div className="sys-row">
          <Switch
            checked={mute}
            disabled={busy}
            label="Mute all'avvio fino alla sincronizzazione"
            onToggle={() => setMute(!mute)}
          />
        </div>
        <div className="sys-row">
          <span className="sys-badge" data-tone={safetyTone(sync)}>
            <span className="led" />
            {sync.enabled ? `Protezione: ${SAFETY_LABEL[sync.safety]}` : "Protezione: inattiva (sincronizzazione spenta)"}
          </span>
          <UnmuteButton status={status} onStatus={onStatus} />
        </div>
        {!sync.enabled && sync.muted_by_safety && (
          <p className="sys-error">
            La sincronizzazione è spenta ma il suono potrebbe essere rimasto in mute di sicurezza: usa «Togli mute».
          </p>
        )}
        {sync.enabled && sync.safety === "timeout" && (
          <p className="sys-error">
            In mute: volume di Windows non letto. Il suono resta spento finché non arriva la lettura o togli il mute
            a mano.
          </p>
        )}
        {!sync.enabled && (
          <p className="panel-note">
            Con la sincronizzazione spenta non c'è nessun mute automatico: CamillaDSP parte con il volume che aveva.
            La protezione funziona solo con la sincronizzazione accesa.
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
            Applica
          </button>
          {dirty && (
            <button type="button" className="ghost-button" disabled={busy} onClick={revert}>
              Annulla
            </button>
          )}
          {dirty && <span className="panel-note">Modifiche non ancora applicate.</span>}
        </div>
        {(error ?? sync.error) && <p className="sys-error">{error ?? sync.error}</p>}
        <p className="panel-note">
          Prima di accenderla chiudi <code>volume_sync.py</code>, altrimenti i due si contendono il fader.
        </p>
      </section>

      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>Scala</h2>
          <span className="panel-sub">da volume di Windows a dB</span>
        </header>
        <div className="sys-readout" data-muted={windows?.muted ?? false} data-live={sync.enabled}>
          <div className="sys-readout-values">
            <span className="sys-readout-big">{windows ? `${windows.percent}%` : "—"}</span>
            <span className="sys-readout-arrow" aria-hidden="true">
              →
            </span>
            <span className="sys-readout-big">{formatDb(sync.db)}</span>
            {windows?.muted && <span className="sys-tag">mute</span>}
          </div>
          <div className="sys-bar" aria-hidden="true">
            <i style={{ width: `${windows ? windows.percent : 0}%` }} />
          </div>
          <div className="sys-readout-caption">
            {windows
              ? sync.enabled
                ? "Volume di Windows → valore inviato a CamillaDSP"
                : "Anteprima: con la sincronizzazione spenta non viene inviato nulla"
              : "Lettura del volume di Windows…"}
          </div>
        </div>
        <div className="sys-fields">
          <DbField label="Minimo" hint="con Windows al minimo" value={minText} disabled={busy} onChange={setMinText} />
          <DbField label="Massimo" hint="con Windows al 100%" value={maxText} disabled={busy} onChange={setMaxText} />
        </div>
        {invalid && <p className="sys-error">Valori non validi: il minimo non può superare il massimo.</p>}
        <table className="sys-scale">
          <thead>
            <tr>
              <th>Windows</th>
              <th>CamillaDSP</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((row) => (
              <tr key={row.percent}>
                <td>{row.percent}%</td>
                <td>{row.db === null ? "silenzio" : formatDb(row.db)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="panel-note">
          La scala è lineare, come in <code>volume_sync.py</code>: 50% sta a metà tra minimo e massimo; allo 0% esatto
          CamillaDSP va in silenzio. Il massimo può arrivare a +{DB_CEILING} dB.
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
        <span className="panel-sub">processo</span>
      </header>
      <div className="sys-row">
        <span
          className="sys-badge"
          data-tone={proc.state === "managed" || proc.state === "attached" ? "ok" : proc.state === "waiting" ? "warn" : "off"}
        >
          <span className="led" />
          {PROCESS_LABEL[proc.state]}
        </span>
      </div>
      <dl className="sys-facts">
        <div>
          <dt>PID</dt>
          <dd>{proc.pid ?? "—"}</dd>
        </div>
        <div>
          <dt>Acceso da</dt>
          <dd>{formatDuration(proc.uptime_s)}</dd>
        </div>
        <div>
          <dt>Riavvii automatici</dt>
          <dd>{proc.restarts}</dd>
        </div>
        <div>
          <dt>Ultima chiusura</dt>
          <dd>
            {proc.last_exit
              ? `${formatTime(proc.last_exit.at)} · ${proc.last_exit.signal ?? `codice ${proc.last_exit.code}`}`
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
              Avvia
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={locked || busy || proc.state !== "managed"}
              onClick={() => confirmThen("Riavviare CamillaDSP? L'audio si interrompe per qualche secondo.", "restart")}
            >
              Riavvia
            </button>
            <button
              type="button"
              className="ghost-button sys-danger"
              disabled={locked || busy || (proc.state !== "managed" && proc.state !== "waiting")}
              onClick={() => confirmThen("Fermare CamillaDSP? L'audio si interrompe.", "stop")}
            >
              Ferma
            </button>
          </div>
          {locked && <p className="panel-note">Blocco modifiche attivo: avvio, riavvio e arresto sono disabilitati.</p>}
          {proc.state === "attached" && (
            <p className="panel-note">
              CamillaDSP era già in esecuzione quando Studio è partito: Studio non ne avvia un secondo e non lo ferma.
              Se viene chiuso, Studio lo riavvia da sé.
            </p>
          )}
        </>
      ) : (
        <p className="panel-note">Studio non gestisce il processo: vedi la scheda «Avvio».</p>
      )}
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
  const protection = sync.enabled ? SAFETY_LABEL[sync.safety] : "sincronizzazione spenta";

  return (
    <section className="panel sys-panel sys-panel-wide">
      <header className="panel-head">
        <h2>In sintesi</h2>
      </header>
      <div className="sys-cards">
        <div className="sys-card">
          <h3 className="sys-subhead">Studio</h3>
          <p className="sys-card-main">v{studio.version}</p>
          <p className="panel-note">
            PID {studio.pid} · acceso da {formatDuration(studio.uptime_s)}
          </p>
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">Volume sync</h3>
          {sync.available ? (
            <>
              <span className="sys-badge" data-tone={sync.enabled ? safetyTone(sync) : "off"}>
                <span className="led" />
                {sync.enabled ? "Attivo" : "Spento"}
              </span>
              <p className="panel-note">Protezione mute: {protection}.</p>
              <div className="sys-actions">
                <UnmuteButton status={status} onStatus={onStatus} />
              </div>
            </>
          ) : (
            <p className="panel-note">Solo su Windows.</p>
          )}
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">Blocco modifiche</h3>
          <span className="sys-badge" data-tone={locked ? "warn" : "ok"}>
            <span className="led" />
            {locked ? "Attivo" : "Non attivo"}
          </span>
          <p className="panel-note">{locked ? "Config e processo non si possono cambiare." : "Le modifiche sono permesse."}</p>
        </div>
        <div className="sys-card">
          <h3 className="sys-subhead">Accesso remoto</h3>
          <p className="sys-card-main">
            {remote ? MODE_SHORT[remote.mode] : "—"}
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
            Accessibile in rete
          </span>{" "}
          Studio ascolta su <code>{studio.bind_address}</code>: i dispositivi della rete locale ammessi possono pilotare
          CamillaDSP e leggere o modificare le config. Limita l'accesso (o scegli «Solo questo PC») nella scheda «Accesso
          remoto».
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
        <span className="panel-sub">cartella data/</span>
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
              Aggiorna
            </button>
            <button type="button" className="ghost-button" onClick={() => setLog(null)}>
              Chiudi
            </button>
          </>
        )}
      </div>
      {error && <p className="sys-error">{error}</p>}
      {log &&
        (log.exists ? (
          <>
            <pre className="sys-log" ref={body} tabIndex={0}>
              {log.text || "(vuoto)"}
            </pre>
            <p className="panel-note">
              {log.truncated ? "Ultime righe · " : ""}
              {Math.max(1, Math.round(log.size / 1024)).toLocaleString("it-IT")} kB
            </p>
          </>
        ) : (
          <p className="panel-note">
            Questo log non esiste ancora: viene creato quando{" "}
            {log.id === "studio"
              ? "Studio parte con start-studio-hidden.vbs."
              : "è Studio ad avviare CamillaDSP (camilladsp.manage: true)."}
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
      ? "Spegnere Camilla Studio e fermare anche CamillaDSP? L'audio si interrompe."
      : "Spegnere Camilla Studio?";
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
        <h2>Spegni Studio</h2>
      </header>
      <p className="panel-note">
        Chiude il server di Camilla Studio (utile quando è partito nascosto). CamillaDSP continua a suonare, a meno che
        lo abbia avviato Studio e tu scelga di fermarlo.
      </p>
      <label className="sys-check" data-disabled={!owned}>
        <input
          type="checkbox"
          checked={owned && stopCamilla}
          disabled={!owned || busy}
          onChange={(event) => setStopCamilla(event.target.checked)}
        />
        <span>Ferma anche CamillaDSP{!owned && " (non avviato da Studio)"}</span>
      </label>
      <div className="sys-actions">
        <button type="button" className="ghost-button sys-danger" disabled={busy || !studio.can_shutdown} onClick={shutdown}>
          Spegni Studio
        </button>
      </div>
      {error && <p className="sys-error">{error}</p>}
    </section>
  );
}

function StartupTab({ status }: { status: SystemStatus }) {
  const proc = status.camilladsp;
  const { autostart } = status;
  return (
    <>
      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>CamillaDSP gestito</h2>
          <span className="panel-sub">sola lettura</span>
        </header>
        {proc.manage ? (
          <>
            <p className="panel-note">Studio avvia CamillaDSP nascosto e lo riavvia da sé se cade. Comando:</p>
            <p className="sys-command">
              <code>
                {proc.exe} {proc.args.join(" ")}
              </code>
            </p>
            <p className="panel-note">
              Per cambiarlo modifica <code>camilladsp</code> in <code>studio.yml</code> e riavvia Studio.
            </p>
          </>
        ) : (
          <p className="panel-note">
            Studio non gestisce il processo: CamillaDSP va avviato a parte. Per farlo avviare a Studio (nascosto, senza
            finestre, con riavvio automatico) imposta <code>camilladsp.manage: true</code> in <code>studio.yml</code> e
            riavvia Studio.
          </p>
        )}
      </section>

      <section className="panel sys-panel">
        <header className="panel-head">
          <h2>Avvio automatico</h2>
          <span className="panel-sub">con Windows</span>
        </header>
        <p className="panel-note">
          <code>start-studio-hidden.vbs</code> avvia Studio nascosto, senza finestre nella barra delle applicazioni, e apre
          il browser quando è pronto. <code>start-studio.bat</code> resta per vedere i messaggi a schermo.
        </p>
        {autostart.supported ? (
          <>
            <p className="sys-row">
              <span className="sys-badge" data-tone={autostart.installed ? "ok" : "off"}>
                <span className="led" />
                {autostart.installed ? "Avvio automatico con Windows: attivo" : "Avvio automatico con Windows: non attivo"}
              </span>
            </p>
            <p className="panel-note">
              Per {autostart.installed ? "toglierlo" : "attivarlo"}, clic destro → «Esegui con PowerShell» su:
            </p>
            <p className="sys-command">
              <code>{autostart.installed ? autostart.uninstall_script : autostart.install_script}</code>
            </p>
          </>
        ) : (
          <p className="panel-note">L'avvio automatico con gli script inclusi è previsto solo su Windows.</p>
        )}
      </section>

      <section className="panel sys-panel sys-panel-wide">
        <header className="panel-head">
          <h2>Icona nella barra di sistema</h2>
        </header>
        <p className="panel-note">
          Quando Studio parte nascosto (avvio automatico o <code>start-studio-hidden.vbs</code>) compare un'icona
          vicino all'orologio, nella freccina delle app in background. Clic: apre Studio nel browser. Tasto destro:
          sincronizza volume (on/off), riavvia CamillaDSP, esci (lasciando acceso CamillaDSP) o esci e ferma
          CamillaDSP. L'icona è grigia quando CamillaDSP è fermo o il suono è in mute di sicurezza.
        </p>
      </section>
    </>
  );
}

function PreferencesTab() {
  const saved = readStartView();
  const [start, setStart] = useState(saved);
  const [applied, setApplied] = useState(saved);
  const dirty = start !== applied;
  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>Preferenze di questa interfaccia</h2>
        <span className="panel-sub">solo per questo dispositivo</span>
      </header>
      <label className="gr-meta">
        <span>Pagina iniziale</span>
        <select
          className="eq-input"
          value={start}
          onChange={(e) => {
            if (isViewId(e.target.value)) setStart(e.target.value);
          }}
        >
          {START_VIEW_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <p className="panel-note">È la pagina che si apre all'avvio di Studio su questo browser.</p>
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
          Applica
        </button>
        {dirty && <span className="panel-note">Modifiche non ancora applicate.</span>}
      </div>
    </section>
  );
}

export function SystemView() {
  const { status, setStatus, offline, stop } = useSystemStatus();
  const [shutDown, setShutDown] = useState(false);
  const [tab, setTab] = useState<SystemTabId>(() => readSystemTab());

  const select = (next: SystemTabId) => {
    setTab(next);
    writeSystemTab(next);
  };

  if (shutDown) {
    return (
      <div className="empty">
        <div className="empty-title">Camilla Studio è stato spento</div>
        <p>
          Puoi chiudere questa scheda. Per riaccenderlo usa <code>start-studio-hidden.vbs</code> oppure{" "}
          <code>start-studio.bat</code>.
        </p>
      </div>
    );
  }
  if (!status) {
    return (
      <div className="empty">
        <div className="empty-title">{offline ? "Server di Studio non raggiungibile" : "Lettura dello stato…"}</div>
        {offline && <p>Nuovo tentativo automatico tra poco.</p>}
      </div>
    );
  }

  return (
    <div className="system-shell">
      <div className="sys-tabs" role="tablist" aria-label="Sezioni di Sistema">
        {SYSTEM_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`sys-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="sys-tabpanel"
            className="sys-tab"
            onClick={() => select(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="system-view" role="tabpanel" id="sys-tabpanel" aria-labelledby={`sys-tab-${tab}`} data-offline={offline}>
        {offline && (
          <p className="sys-error sys-panel-wide">Server di Studio non raggiungibile: i dati qui sotto non sono aggiornati.</p>
        )}
        {tab === "stato" && (
          <>
            <SummaryCards status={status} onStatus={setStatus} />
            <ProcessCard status={status} onStatus={setStatus} />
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
