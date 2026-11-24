import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { NumberField } from "../components/NumberField.tsx";
import { PATCH_MAX_DB, PATCH_MIN_DB, formatGain, patchCells } from "../mixer/patch.ts";
import type { PatchCell } from "../mixer/patch.ts";
import { rowMuted, setRowMute } from "../channels/mute.ts";
import {
  setMixerSourceGainLinked as setMixerSourceGain,
  setMixerSourceInvertedLinked as setMixerSourceInverted,
  setMixerSourceMuteLinked as setMixerSourceMute,
  toggleMixerSourceLinked as toggleMixerSource,
} from "../channels/linked.ts";
import { inputChannelCount, inputMuteTitle, inputMuted, setInputMute } from "../channels/inputs.ts";
import {
  clampMixerDb,
  mixerSteps,
  deviceFit,
  fitPipelineToDevices,
  createFirstMixer,
} from "../pipeline/edit.ts";
import { applyStructural, clearError, endGesture, previewStructural, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, Mixer } from "../types/camilla.ts";
import { MixerCables } from "./MixerCables.tsx";
import "./mixer.css";
import { dec, t } from "../i18n/index.ts";
import { Help } from "../components/Help.tsx";
import { createWheelClassifier, wheelDeltaY } from "../lib/wheel.ts";

const COARSE = 0.2;
const FINE = 0.02;
const WHEEL = 0.5;
const WHEEL_FINE = 0.1;
const WHEEL_DEBOUNCE_MS = 400;
const DRAG_THRESHOLD = 3;

const clampUi = (db: number) => clampMixerDb(Math.min(PATCH_MAX_DB, Math.max(PATCH_MIN_DB, db)));
const keyOf = (dest: number, channel: number) => `${dest}:${channel}`;
const finiteDb = (db: number) => (Number.isFinite(db) ? db : PATCH_MIN_DB);

interface Sel {
  dest: number;
  channel: number;
}


/** Valore leggibile: "−3,0 dB" con una cifra decimale e la virgola. */
export function readableDb(db: number): string {
  if (!Number.isFinite(db)) return db > 0 ? "+∞" : "−∞";
  const r = Math.round(db * 10) / 10;
  const s = dec(Math.abs(r).toFixed(1));
  return r > 0 ? `+${s}` : r < 0 ? `−${s}` : s;
}

function Dot({ cell, db }: { cell: PatchCell; db: number }) {
  if (!cell.connected) {
    return <span className="mx-none" aria-hidden="true">—</span>;
  }
  const muted = cell.muted;
  return (
    <span className="mx-num" data-muted={muted} aria-hidden="true">
      <b>{readableDb(db)}</b>
      <small>dB</small>
      {(cell.inverted || muted) && (
        <span className="mx-flags">
          {cell.inverted && <i className="mx-flag">Ø</i>}
          {muted && <i className="mx-flag mx-flag-mute">M</i>}
        </span>
      )}
    </span>
  );
}

interface InspectorProps {
  config: CamillaConfig;
  name: string;
  cell: PatchCell;
  label: string;
  /** Nome dell'uscita, per il mute dell'uscita. */
  outName: string;
  liveDb: number | null;
  onPreview: (db: number | null) => void;
  onSet: (db: number) => void;
  onClose: () => void;
}

function Inspector({ config, name, cell, label, outName, liveDb, onPreview, onSet, onClose }: InspectorProps) {
  const num = finiteDb(liveDb ?? cell.db);
  const apply = (next: CamillaConfig) => applyStructural(next);
  const commitSlider = (el: HTMLInputElement) => {
    const v = clampUi(Number(el.value));
    onPreview(null);
    if (v !== cell.db) onSet(v);
  };
  return (
    <aside className="mx-insp" aria-label={t("Dettaglio collegamento")}>
      <header>
        <strong>{label}</strong>
        <button type="button" className="mx-x" onClick={onClose} aria-label={t("Chiudi")}>
          ×
        </button>
      </header>
      <NumberField
        label={t("Guadagno")}
        unit="dB"
        value={Math.round(num * 10) / 10}
        min={PATCH_MIN_DB}
        max={PATCH_MAX_DB}
        step={0.1}
        onCommit={(v) => onSet(clampUi(v))}
        onLive={(v) => previewStructural(setMixerSourceGain(useStudio.getState().config ?? config, name, cell.dest, cell.channel, clampUi(v)))}
        onLiveEnd={endGesture}
      />
      <input
        type="range"
        className="mx-slider"
        min={PATCH_MIN_DB}
        max={PATCH_MAX_DB}
        step={0.1}
        value={Math.min(PATCH_MAX_DB, num)}
        aria-label={t("Guadagno")}
        onChange={(e) => onPreview(Number(e.currentTarget.value))}
        onPointerUp={(e) => commitSlider(e.currentTarget)}
        onKeyUp={(e) => commitSlider(e.currentTarget)}
      />
      <div className="mx-insp-btns">
        <button
          type="button"
          className="mx-btn"
          aria-pressed={cell.inverted}
          onClick={() => apply(setMixerSourceInverted(config, name, cell.dest, cell.channel, !cell.inverted))}
        >
          {t("Ø Fase")}
        </button>
        <button
          type="button"
          className="mx-btn mx-btn-mute"
          aria-pressed={cell.mute}
          onClick={() => apply(setMixerSourceMute(config, name, cell.dest, cell.channel, !cell.mute))}
        >
          {t("Mute")}
        </button>
        <button
          type="button"
          className="mx-btn mx-btn-mute"
          aria-pressed={rowMuted(config, name, cell.dest)}
          title={t("Silenzia l'uscita {name}", { name: outName })}
          onClick={() => apply(setRowMute(config, name, cell.dest, !rowMuted(config, name, cell.dest)))}
        >
          {t("Mute uscita")}
        </button>
        <button
          type="button"
          className="mx-btn"
          onClick={() => apply(toggleMixerSource(config, name, cell.dest, cell.channel))}
        >
          {t("Scollega")}
        </button>
      </div>
    </aside>
  );
}

type ViewMode = "cavi" | "tabella";
const MODE_KEY = "camilla-studio.mixer-view";
function loadMode(): ViewMode {
  try {
    return localStorage.getItem(MODE_KEY) === "cavi" ? "cavi" : "tabella";
  } catch {
    return "tabella";
  }
}

function MixerMatrix({ name, mixer, config, mode }: { name: string; mixer: Mixer; config: CamillaConfig; mode: ViewMode }) {
  const captureLabels = useChannelLabels("capture");
  const playbackLabels = useChannelLabels("playback");
  const mixerNames = (config.pipeline ?? []).flatMap((s) => (s.type === "Mixer" ? [s.name] : []));
  const isFirst = mixerNames[0] === name || mixerNames.length === 0;
  const inputsMixer = mixerSteps(config)[0] === name;
  const isLast = mixerNames[mixerNames.length - 1] === name || mixerNames.length === 0;
  const inLabel = (i: number) => (isFirst ? captureLabels[i] : undefined) ?? `In ${i + 1}`;
  const outLabel = (i: number) => {
    const own = mixer.labels?.[i];
    if (own && own.trim() !== "") return own;
    return (isLast ? playbackLabels[i] : undefined) ?? `Out ${i + 1}`;
  };

  const cells = useMemo(() => patchCells(mixer), [mixer]);
  // nel mixer d'uscita il mute di riga è il mute dell'uscita (uguale a Canali e Grafo)
  const outMuted = useMemo(() => Array.from({ length: mixer.channels.out }, (_, d) => rowMuted(config, name, d)), [config, name, mixer]);
  const [sel, setSel] = useState<Sel | null>(null);
  const [preview, setPreview] = useState<{ key: string; db: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ config, name, cells });
  latest.current = { config, name, cells };
  const wheel = useRef<{ timer: number; key: string; db: number } | null>(null);

  const send = useCallback((next: CamillaConfig) => applyStructural(next), []);
  const sendGain = useCallback(
    (dest: number, channel: number, db: number) => {
      const { config: c, name: n } = latest.current;
      send(setMixerSourceGain(c, n, dest, channel, clampUi(db)));
    },
    [send],
  );

  useEffect(() => {
    setSel(null);
    setPreview(null);
  }, [name, mixer.channels.in, mixer.channels.out]);

  // rotella: anteprima locale, un solo invio ~400 ms dopo l'ultimo scatto
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const kindOf = createWheelClassifier();
    const onWheel = (e: WheelEvent) => {
      // solo la rotella del mouse regola i guadagni: il trackpad fa scorrere la tabella
      if (kindOf(e) !== "mouse") return;
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-cell]");
      if (!target) return;
      const dest = Number(target.dataset.dest);
      const channel = Number(target.dataset.channel);
      const cell = latest.current.cells[dest]?.[channel];
      if (!cell?.connected) return;
      e.preventDefault();
      const key = keyOf(dest, channel);
      const w = wheel.current;
      const base = w && w.key === key ? w.db : finiteDb(cell.db);
      if (w) window.clearTimeout(w.timer);
      const step = e.shiftKey ? WHEEL_FINE : WHEEL;
      const db = clampUi(base + (wheelDeltaY(e) < 0 ? step : -step));
      // ogni scatto va subito a CamillaDSP; alla fine della rotella una sola voce di Annulla
      const timer = window.setTimeout(() => {
        wheel.current = null;
        setPreview(null);
        endGesture();
      }, WHEEL_DEBOUNCE_MS);
      wheel.current = { timer, key, db };
      setPreview({ key, db });
      const { config: c, name: n } = latest.current;
      previewStructural(setMixerSourceGain(c, n, dest, channel, db));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (wheel.current) window.clearTimeout(wheel.current.timer);
    };
  }, [sendGain]);

  const onCellPointerDown = (e: ReactPointerEvent<HTMLDivElement>, cell: PatchCell) => {
    if (e.button !== 0) return;
    setSel({ dest: cell.dest, channel: cell.channel });
    gridRef.current?.focus({ preventScroll: true });
    // col dito il trascinamento fa scorrere la tabella: il guadagno si regola dal riquadro a destra
    if (e.pointerType === "touch") return;
    if (!cell.connected) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const key = keyOf(cell.dest, cell.channel);
    let acc = finiteDb(cell.db);
    let lastY = e.clientY;
    const startY = e.clientY;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD) return;
      if (!dragging) {
        dragging = true;
        lastY = startY;
      }
      acc = Math.min(PATCH_MAX_DB, Math.max(PATCH_MIN_DB, acc + (lastY - ev.clientY) * (ev.shiftKey ? FINE : COARSE)));
      lastY = ev.clientY;
      setPreview({ key, db: clampUi(acc) });
    };
    const finish = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", finish);
      el.removeEventListener("pointercancel", finish);
      setPreview(null);
      if (dragging && ev.type === "pointerup" && clampUi(acc) !== cell.db) sendGain(cell.dest, cell.channel, acc);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const cur = sel ?? { dest: 0, channel: 0 };
    const maxD = mixer.channels.out - 1;
    const maxC = mixer.channels.in - 1;
    const move = (dd: number, dc: number) => {
      e.preventDefault();
      if (!sel) return setSel(cur);
      setSel({
        dest: Math.min(maxD, Math.max(0, cur.dest + dd)),
        channel: Math.min(maxC, Math.max(0, cur.channel + dc)),
      });
    };
    const cell = cells[cur.dest]?.[cur.channel];
    if (e.key === "ArrowUp") move(-1, 0);
    else if (e.key === "ArrowDown") move(1, 0);
    else if (e.key === "ArrowLeft") move(0, -1);
    else if (e.key === "ArrowRight") move(0, 1);
    else if (!cell) return;
    else if (e.key === "Enter") {
      e.preventDefault();
      send(toggleMixerSource(config, name, cur.dest, cur.channel));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (cell.connected) send(toggleMixerSource(config, name, cur.dest, cur.channel));
    } else if ((e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_") && cell.connected) {
      e.preventDefault();
      const step = (e.shiftKey ? 0.1 : 0.5) * (e.key === "+" || e.key === "=" ? 1 : -1);
      sendGain(cur.dest, cur.channel, finiteDb(cell.db) + step);
    }
  };

  const ins = Array.from({ length: mixer.channels.in }, (_, i) => i);
  const selCell = sel ? cells[sel.dest]?.[sel.channel] : undefined;
  const selKey = sel ? keyOf(sel.dest, sel.channel) : null;

  return (
    <div className="mx-layout">
      <div className="mx-scroll" ref={gridRef} tabIndex={0} onKeyDown={onKeyDown}>
        {mode === "cavi" ? (
          <MixerCables
            mixer={mixer}
            inLabel={inLabel}
            outLabel={outLabel}
            selKey={selKey}
            preview={preview}
            onSelect={(dest, channel) => {
              setSel({ dest, channel });
              gridRef.current?.focus({ preventScroll: true });
            }}
            onConnect={(dest, channel) => {
              setSel({ dest, channel });
              send(toggleMixerSource(config, name, dest, channel));
            }}
            onDisconnect={(dest, channel) => {
              setSel(null);
              send(toggleMixerSource(config, name, dest, channel));
            }}
            onReset={(dest, channel) => sendGain(dest, channel, 0)}
            destMuted={(dest) => outMuted[dest] === true}
            onToggleDestMute={(dest, mute) => send(setRowMute(config, name, dest, mute))}
          />
        ) : (
        <div
          className="mx-matrix"
          data-dense={ins.length > 6 || mixer.channels.out > 8}
          role="grid"
          aria-label={t("Matrice del mixer {name}", { name })}
          style={{ gridTemplateColumns: `minmax(56px, auto) repeat(${ins.length}, var(--mx-col)) 76px` }}
        >
          <div className="mx-corner" />
          {ins.map((i) => {
            // primo mixer: le colonne sono gli ingressi del DSP, con il loro mute (issue #13)
            const inMuted = inputsMixer && inputMuted(config, i);
            return (
              <div key={i} className="mx-colhead" role="columnheader" title={inLabel(i)} data-muted={inMuted}>
                <span className="mx-colname">{inLabel(i)}</span>
                {inputsMixer && i < inputChannelCount(config) && (
                  <button
                    type="button"
                    className="mute-button mx-colmute"
                    aria-pressed={inMuted}
                    title={inputMuteTitle(inMuted, inLabel(i))}
                    onClick={() => send(setInputMute(config, i, !inMuted))}
                  >
                    M
                  </button>
                )}
              </div>
            );
          })}
          <div className="mx-headcap" />
          {cells.map((row, dest) => {
            const rowMuted = outMuted[dest] === true;
            return (
              <div key={dest} className="mx-row" role="row">
                <div className="mx-rowhead" role="rowheader" data-muted={rowMuted} title={outLabel(dest)}>
                  {outLabel(dest)}
                </div>
                {row.map((cell) => {
                  const key = keyOf(dest, cell.channel);
                  const db = preview?.key === key ? preview.db : cell.db;
                  const label = `${inLabel(cell.channel)} → ${outLabel(dest)}`;
                  return (
                    <div
                      key={cell.channel}
                      className="mx-cell"
                      role="gridcell"
                      data-cell
                      data-dest={dest}
                      data-channel={cell.channel}
                      data-on={cell.connected}
                      data-sel={selKey === key}
                      aria-selected={selKey === key}
                      aria-label={cell.connected ? `${label}, ${formatGain(db)} dB` : t("Collega {label}", { label })}
                      title={
                        cell.connected
                          ? t("{label}: trascina in verticale per il guadagno, doppio clic = 0 dB", { label })
                          : t("Collega {label}", { label })
                      }
                      onPointerDown={(e) => onCellPointerDown(e, cell)}
                      onClick={() => {
                        if (!cell.connected) send(toggleMixerSource(config, name, dest, cell.channel));
                      }}
                      onDoubleClick={() => cell.connected && sendGain(dest, cell.channel, 0)}
                    >
                      <Dot cell={cell} db={db} />
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="mute-button mx-rowmute"
                  aria-pressed={rowMuted}
                  title={rowMuted ? t("Riattiva l'uscita {name}", { name: outLabel(dest) }) : t("Silenzia l'uscita {name}", { name: outLabel(dest) })}
                  onClick={() => send(setRowMute(config, name, dest, !rowMuted))}
                >
                  {t("Mute")}
                </button>
              </div>
            );
          })}
        </div>
        )}
      </div>
      {sel && selCell?.connected && (
        <Inspector
          config={config}
          name={name}
          cell={selCell}
          label={`${inLabel(sel.channel)} → ${outLabel(sel.dest)}`}
          outName={outLabel(sel.dest)}
          liveDb={preview && preview.key === selKey ? preview.db : null}
          onPreview={(db) => setPreview(db === null || !selKey ? null : { key: selKey, db })}
          onSet={(db) => sendGain(sel.dest, sel.channel, db)}
          onClose={() => setSel(null)}
        />
      )}
    </div>
  );
}

export function MixerView() {
  const config = useStudio((s) => s.config);
  const past = useEq((s) => s.past.length);
  const future = useEq((s) => s.future.length);
  const error = useEq((s) => s.error);
  const names = useMemo(() => Object.keys(config?.mixers ?? {}), [config?.mixers]);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setModeState] = useState<ViewMode>(loadMode);
  const setMode = (m: ViewMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignorato */
    }
  };
  const name = selected && names.includes(selected) ? selected : (names[0] ?? null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!config) {
    return (
      <section className="panel">
        <p className="eq-hint">{t("In attesa della configurazione di CamillaDSP…")}</p>
      </section>
    );
  }
  const mixer = name ? config.mixers?.[name] : undefined;
  const fit = deviceFit(config);

  return (
    <div className="mixer-view">
      <section className="panel mx-panel">
        <header className="eq-toolbar">
          <div className="mx-seg" role="tablist" aria-label={t("Vista")}>
            {(["cavi", "tabella"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
                {m === "cavi" ? t("Cavi") : t("Tabella")}
              </button>
            ))}
          </div>
          {names.length > 1 && (
            <div className="chips" role="tablist" aria-label={t("Mixer")}>
              {names.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="tab"
                  className="chip"
                  aria-selected={n === name}
                  onClick={() => setSelected(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {name && mixer && (
            <span className="mx-title">
              {name} · {mixer.channels.in} → {mixer.channels.out}
            </span>
          )}
          <Help label={t("Come si usa la matrice")}>
            {mode === "cavi"
              ? t("Trascina da un ingresso a un'uscita per collegare a 0 dB. Rotella del mouse sul valore = ±0,5 dB (Maiusc: fine); doppio clic = 0 dB; tasto destro o Canc = scollega.")
              : t("Clic su un punto vuoto: collega a 0 dB. Trascina in verticale (Maiusc: fine) o usa la rotella del mouse per il guadagno; doppio clic = 0 dB. Frecce, +/−, Invio, Canc da tastiera.")}
            {mode !== "cavi" && " "}
            {mode !== "cavi" && t("Col dito: trascina per scorrere la tabella, tocca una casella e regola il guadagno con il cursore nel riquadro.")}
          </Help>
          <div className="eq-toolbar-spacer" />
          <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title={t("Annulla (Ctrl+Z)")}>
            ↶ {t("Annulla")}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={future === 0}
            onClick={redo}
            title={t("Ripristina (Ctrl+Y)")}
          >
            ↷
          </button>
        </header>
        {error && (
          <div className="eq-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="ghost-button" onClick={clearError}>
              {t("Chiudi")}
            </button>
          </div>
        )}
        {fit.mismatch && (
          <div className="mx-fit" role="status">
            <span>
              {fit.first
                ? t("La scheda ha {cin} ingressi e {cout} uscite, il mixer ne gestisce {min} e {mout}: i canali in più non compaiono.", {
                    cin: fit.capture,
                    cout: fit.playback,
                    min: fit.first.inputs,
                    mout: fit.last?.outputs ?? 0,
                  })
                : t("La scheda ha {cin} ingressi e {cout} uscite ma non c'è un mixer che li colleghi.", { cin: fit.capture, cout: fit.playback })}
            </span>
            <button type="button" className="ghost-button cfg-primary" onClick={() => applyStructural(fitPipelineToDevices(config))}>
              {fit.first ? t("Adatta ai dispositivi") : t("Crea mixer")}
            </button>
          </div>
        )}
        {name && mixer ? (
          <MixerMatrix name={name} mixer={mixer} config={config} mode={mode} />
        ) : !fit.mismatch ? (
          <div className="mx-fit">
            <span>{t("La config non contiene mixer: ingressi e uscite sono collegati uno a uno.")}</span>
            <button type="button" className="ghost-button" onClick={() => applyStructural(createFirstMixer(config))}>
              {t("Crea mixer")}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
