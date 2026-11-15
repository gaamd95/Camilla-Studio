import { useCallback, useEffect, useRef, useState } from "react";
import { systemApi } from "../api/system.ts";
import type { CamillaProcessState, LogTail, SystemStatus } from "../api/system.ts";
import { useEditLock } from "../state/lock.ts";
import { RemotePanel } from "./RemotePanel.tsx";
import { PrefsPanel } from "./PrefsPanel.tsx";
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

function RangeField(props: {
  label: string;
  hint: string;
  value: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(props.value));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(String(props.value));
  }, [props.value]);

  const commit = () => {
    editing.current = false;
    const value = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(value) || value === props.value) {
      setText(String(props.value));
      return;
    }
    props.onCommit(Math.min(DB_CEILING, Math.max(DB_FLOOR, Math.round(value * 10) / 10)));
  };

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
          value={text}
          disabled={props.disabled}
          onFocus={() => {
            editing.current = true;
          }}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <span>dB</span>
      </span>
      <span className="sys-field-hint">{props.hint}</span>
    </label>
  );
}

function VolumePanel({ status, onStatus }: PanelProps) {
  const sync = status.volume_sync;
  const { busy, error, run } = useAction(onStatus);
  const windows = sync.windows;

  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>Volume di Windows</h2>
        <span className="panel-sub">segue il volume del PC sul fader {sync.target}</span>
      </header>

      {!sync.available ? (
        <p className="panel-note">
          Disponibile solo su Windows: su questo sistema il volume si regola dai fader.
        </p>
      ) : (
        <>
          <div className="sys-row">
            <button
              type="button"
              role="switch"
              aria-checked={sync.enabled}
              className="sys-switch"
              disabled={busy}
              onClick={() => run(() => systemApi.setVolumeSync({ enabled: !sync.enabled }))}
            >
              <span className="sys-switch-track">
                <span className="sys-switch-thumb" />
              </span>
              <span>{sync.enabled ? "Sincronizzazione attiva" : "Sincronizzazione spenta"}</span>
            </button>
            {sync.enabled && (
              <span className="sys-badge" data-tone={sync.camilla_connected ? "ok" : "warn"}>
                <span className="led" />
                {sync.camilla_connected ? "collegato a CamillaDSP" : "CamillaDSP non raggiungibile"}
              </span>
            )}
          </div>

          <div className="sys-row">
            <button
              type="button"
              role="switch"
              aria-checked={sync.mute_until_synced}
              className="sys-switch"
              disabled={busy}
              onClick={() => run(() => systemApi.setVolumeSync({ mute_until_synced: !sync.mute_until_synced }))}
            >
              <span className="sys-switch-track">
                <span className="sys-switch-thumb" />
              </span>
              <span>Mute all'avvio fino alla sincronizzazione</span>
            </button>
            {sync.enabled && sync.safety !== "off" && (
              <span
                className="sys-badge"
                data-tone={sync.safety === "synced" ? "ok" : sync.safety === "manual" ? "off" : "warn"}
              >
                <span className="led" />
                {SAFETY_LABEL[sync.safety]}
              </span>
            )}
            {sync.enabled && (sync.safety === "muted-waiting" || sync.safety === "timeout") && (
              <button
                type="button"
                className="ghost-button"
                disabled={busy || !sync.camilla_connected}
                onClick={() => run(() => systemApi.unmute())}
              >
                Togli mute
              </button>
            )}
          </div>
          <div className="sys-row">
            <button
              type="button"
              role="switch"
              aria-checked={sync.bidirectional}
              className="sys-switch"
              disabled={busy}
              onClick={() => run(() => systemApi.setVolumeSync({ bidirectional: !sync.bidirectional }))}
            >
              <span className="sys-switch-track">
                <span className="sys-switch-thumb" />
              </span>
              <span>Bidirezionale: muovere il fader Main in Studio cambia anche il volume di Windows</span>
            </button>
          </div>
          {!sync.enabled && sync.muted_by_safety && (
            <p className="sys-error">
              La sincronizzazione è spenta ma il suono potrebbe essere rimasto in mute di sicurezza.{" "}
              <button
                type="button"
                className="ghost-button"
                disabled={busy}
                onClick={() => run(() => systemApi.unmute())}
              >
                Togli mute
              </button>
            </p>
          )}
          {sync.enabled && sync.safety === "timeout" && (
            <p className="sys-error">
              In mute: volume di Windows non letto. Il suono resta spento finché non arriva la lettura o
              togli il mute a mano.
            </p>
          )}
          {!sync.enabled && (
            <p className="panel-note">
              Con la sincronizzazione spenta non c'è nessun mute automatico: CamillaDSP parte con il volume
              che aveva. La protezione funziona solo con la sincronizzazione accesa.
            </p>
          )}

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
            <RangeField
              label="Minimo"
              hint="con Windows al minimo"
              value={sync.db_min}
              disabled={busy}
              onCommit={(db_min) => run(() => systemApi.setVolumeSync({ db_min }))}
            />
            <RangeField
              label="Massimo"
              hint="con Windows al 100%"
              value={sync.db_max}
              disabled={busy}
              onCommit={(db_max) => run(() => systemApi.setVolumeSync({ db_max }))}
            />
          </div>

          {(error ?? sync.error) && <p className="sys-error">{error ?? sync.error}</p>}
          <p className="panel-note">
            La scala è lineare, come in <code>volume_sync.py</code>: 50% sta a metà tra minimo e massimo; allo
            0% esatto CamillaDSP va in silenzio. Il massimo può arrivare a +{DB_CEILING} dB. Prima di
            accenderla chiudi <code>volume_sync.py</code>, altrimenti i due si contendono il fader.
          </p>
        </>
      )}
    </section>
  );
}

function ProcessPanel({ status, onStatus }: PanelProps) {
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
        <span className="sys-badge" data-tone={proc.state === "managed" || proc.state === "attached" ? "ok" : proc.state === "waiting" ? "warn" : "off"}>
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
          {proc.state === "attached" && (
            <p className="panel-note">
              CamillaDSP era già in esecuzione quando Studio è partito: Studio non ne avvia un secondo e non lo
              ferma. Se viene chiuso, Studio lo riavvia da sé.
            </p>
          )}
          <p className="sys-command">
            <code>
              {proc.exe} {proc.args.join(" ")}
            </code>
          </p>
        </>
      ) : (
        <p className="panel-note">
          Studio non gestisce il processo: CamillaDSP va avviato a parte. Per farlo avviare a Studio (nascosto,
          senza finestre, con riavvio automatico) imposta <code>camilladsp.manage: true</code> in{" "}
          <code>studio.yml</code> e riavvia Studio.
        </p>
      )}
      {(error ?? proc.error) && <p className="sys-error">{error ?? proc.error}</p>}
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

function PowerPanel({ status, onShutdown }: { status: SystemStatus; onShutdown: () => void }) {
  const [stopCamilla, setStopCamilla] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owned = status.camilladsp.state === "managed";
  const { autostart, studio } = status;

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
        <h2>Avvio e spegnimento</h2>
        <span className="panel-sub">
          Studio {studio.version} · PID {studio.pid} · acceso da {formatDuration(studio.uptime_s)}
        </span>
      </header>

      {studio.lan_exposed && (
        <p className="sys-error" role="alert">
          <span className="sys-badge" data-tone="warn">
            <span className="led" />
            Accessibile in rete
          </span>{" "}
          Studio ascolta su <code>{studio.bind_address}</code>: i dispositivi della rete locale ammessi possono
          pilotare CamillaDSP e leggere o modificare le config. Limita l'accesso (o scegli «Solo questo PC»)
          nel pannello «Accesso da altri dispositivi».
        </p>
      )}

      <div className="sys-columns">
        <div>
          <h3 className="sys-subhead">Avvio senza finestre</h3>
          <p className="panel-note">
            <code>start-studio-hidden.vbs</code> avvia Studio nascosto, senza finestre nella barra delle
            applicazioni, e apre il browser quando è pronto. <code>start-studio.bat</code> resta per vedere i
            messaggi a schermo.
          </p>
          {autostart.supported ? (
            <>
              <p className="sys-row">
                <span className="sys-badge" data-tone={autostart.installed ? "ok" : "off"}>
                  <span className="led" />
                  {autostart.installed
                    ? "Avvio automatico con Windows: attivo"
                    : "Avvio automatico con Windows: non attivo"}
                </span>
              </p>
              <p className="panel-note">
                Per {autostart.installed ? "toglierlo" : "attivarlo"}, clic destro → «Esegui con PowerShell»
                su:
              </p>
              <p className="sys-command">
                <code>{autostart.installed ? autostart.uninstall_script : autostart.install_script}</code>
              </p>
            </>
          ) : (
            <p className="panel-note">L'avvio automatico con gli script inclusi è previsto solo su Windows.</p>
          )}
        </div>

        <div>
          <h3 className="sys-subhead">Spegni Studio</h3>
          <p className="panel-note">
            Chiude il server di Camilla Studio (utile quando è partito nascosto). CamillaDSP continua a
            suonare, a meno che lo abbia avviato Studio e tu scelga di fermarlo.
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
            <button
              type="button"
              className="ghost-button sys-danger"
              disabled={busy || !studio.can_shutdown}
              onClick={shutdown}
            >
              Spegni Studio
            </button>
          </div>
          {error && <p className="sys-error">{error}</p>}
        </div>
      </div>
    </section>
  );
}

export function SystemView() {
  const { status, setStatus, offline, stop } = useSystemStatus();
  const [shutDown, setShutDown] = useState(false);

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
    <div className="system-view" data-offline={offline}>
      {offline && <p className="sys-error sys-panel-wide">Server di Studio non raggiungibile: i dati qui sotto non sono aggiornati.</p>}
      <VolumePanel status={status} onStatus={setStatus} />
      <ProcessPanel status={status} onStatus={setStatus} />
      <RemotePanel />
      <PrefsPanel />
      <LogsPanel status={status} />
      <PowerPanel
        status={status}
        onShutdown={() => {
          stop();
          setShutDown(true);
        }}
      />
    </div>
  );
}
