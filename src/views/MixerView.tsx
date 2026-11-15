import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { NumberField } from "../components/NumberField.tsx";
import { PATCH_MAX_DB, PATCH_MIN_DB, formatGain, gainBrightness, gainFraction, patchCells } from "../mixer/patch.ts";
import type { PatchCell } from "../mixer/patch.ts";
import {
  clampMixerDb,
  setMixerDestMute,
  setMixerSourceGain,
  setMixerSourceInverted,
  setMixerSourceMute,
  toggleMixerSource,
} from "../pipeline/edit.ts";
import { applyStructural, clearError, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, Mixer } from "../types/camilla.ts";
import "./mixer.css";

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

const R = 17;
const CIRC = 2 * Math.PI * R;

function Dot({ cell, db }: { cell: PatchCell; db: number }) {
  if (!cell.connected) {
    return (
      <svg viewBox="0 0 40 40" className="mx-dot" aria-hidden="true">
        <circle cx="20" cy="20" r="3" className="mx-empty" />
      </svg>
    );
  }
  const muted = cell.mute || cell.rowMute;
  const frac = gainFraction(db);
  return (
    <svg viewBox="0 0 40 40" className="mx-dot" data-muted={muted} aria-hidden="true">
      {muted ? (
        <circle cx="20" cy="20" r={R} className="mx-muted-ring" />
      ) : (
        <>
          <circle cx="20" cy="20" r={R} className="mx-track" />
          <circle
            cx="20"
            cy="20"
            r={R}
            className="mx-arc"
            strokeDasharray={`${CIRC * frac} ${CIRC}`}
            transform="rotate(-90 20 20)"
          />
          <circle cx="20" cy="20" r="11" className="mx-fill" opacity={gainBrightness(db)} />
        </>
      )}
      {cell.inverted && (
        <text x="20" y="24.5" textAnchor="middle" className="mx-phase">
          Ø
        </text>
      )}
    </svg>
  );
}

interface InspectorProps {
  config: CamillaConfig;
  name: string;
  cell: PatchCell;
  label: string;
  liveDb: number | null;
  onPreview: (db: number | null) => void;
  onSet: (db: number) => void;
  onClose: () => void;
}

function Inspector({ config, name, cell, label, liveDb, onPreview, onSet, onClose }: InspectorProps) {
  const num = finiteDb(liveDb ?? cell.db);
  const apply = (next: CamillaConfig) => applyStructural(next);
  const commitSlider = (el: HTMLInputElement) => {
    const v = clampUi(Number(el.value));
    onPreview(null);
    if (v !== cell.db) onSet(v);
  };
  return (
    <aside className="mx-insp" aria-label="Dettaglio collegamento">
      <header>
        <strong>{label}</strong>
        <button type="button" className="mx-x" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>
      <NumberField
        label="Guadagno"
        unit="dB"
        value={Math.round(num * 10) / 10}
        min={PATCH_MIN_DB}
        max={PATCH_MAX_DB}
        step={0.1}
        onCommit={(v) => onSet(clampUi(v))}
      />
      <input
        type="range"
        className="mx-slider"
        min={PATCH_MIN_DB}
        max={PATCH_MAX_DB}
        step={0.1}
        value={Math.min(PATCH_MAX_DB, num)}
        aria-label="Guadagno"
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
          Ø Fase
        </button>
        <button
          type="button"
          className="mx-btn mx-btn-mute"
          aria-pressed={cell.mute}
          onClick={() => apply(setMixerSourceMute(config, name, cell.dest, cell.channel, !cell.mute))}
        >
          Mute
        </button>
        <button
          type="button"
          className="mx-btn"
          onClick={() => apply(toggleMixerSource(config, name, cell.dest, cell.channel))}
        >
          Scollega
        </button>
      </div>
    </aside>
  );
}

function MixerMatrix({ name, mixer, config }: { name: string; mixer: Mixer; config: CamillaConfig }) {
  const captureLabels = useChannelLabels("capture");
  const playbackLabels = useChannelLabels("playback");
  const mixerNames = (config.pipeline ?? []).flatMap((s) => (s.type === "Mixer" ? [s.name] : []));
  const isFirst = mixerNames[0] === name || mixerNames.length === 0;
  const isLast = mixerNames[mixerNames.length - 1] === name || mixerNames.length === 0;
  const inLabel = (i: number) => (isFirst ? captureLabels[i] : undefined) ?? `In ${i + 1}`;
  const outLabel = (i: number) => {
    const own = mixer.labels?.[i];
    if (own && own.trim() !== "") return own;
    return (isLast ? playbackLabels[i] : undefined) ?? `Out ${i + 1}`;
  };

  const cells = useMemo(() => patchCells(mixer), [mixer]);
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
    const onWheel = (e: WheelEvent) => {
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
      const db = clampUi(base + (e.deltaY < 0 ? step : -step));
      const timer = window.setTimeout(() => {
        wheel.current = null;
        setPreview(null);
        sendGain(dest, channel, db);
      }, WHEEL_DEBOUNCE_MS);
      wheel.current = { timer, key, db };
      setPreview({ key, db });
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
      <div className="mx-scroll">
        <div
          ref={gridRef}
          className="mx-matrix"
          tabIndex={0}
          role="grid"
          aria-label={`Matrice del mixer ${name}`}
          style={{ gridTemplateColumns: `minmax(56px, auto) repeat(${ins.length}, var(--mx-cell)) 34px` }}
          onKeyDown={onKeyDown}
        >
          <div />
          {ins.map((i) => (
            <div key={i} className="mx-colhead" role="columnheader" title={inLabel(i)}>
              {inLabel(i)}
            </div>
          ))}
          <div />
          {cells.map((row, dest) => {
            const rowMuted = row[0]?.rowMute === true;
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
                      aria-label={cell.connected ? `${label}, ${formatGain(db)} dB` : `Collega ${label}`}
                      title={
                        cell.connected
                          ? `${label}: trascina in verticale per il guadagno, doppio clic = 0 dB`
                          : `Collega ${label}`
                      }
                      onPointerDown={(e) => onCellPointerDown(e, cell)}
                      onClick={() => {
                        if (!cell.connected) send(toggleMixerSource(config, name, dest, cell.channel));
                      }}
                      onDoubleClick={() => cell.connected && sendGain(dest, cell.channel, 0)}
                    >
                      <Dot cell={cell} db={db} />
                      <span className="mx-val">{cell.connected ? formatGain(db) : ""}</span>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="mx-rowmute"
                  aria-pressed={rowMuted}
                  title={`Silenzia l'uscita ${outLabel(dest)}`}
                  onClick={() => send(setMixerDestMute(config, name, dest, !rowMuted))}
                >
                  M
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {sel && selCell?.connected && (
        <Inspector
          config={config}
          name={name}
          cell={selCell}
          label={`${inLabel(sel.channel)} → ${outLabel(sel.dest)}`}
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
        <p className="eq-hint">In attesa della configurazione di CamillaDSP…</p>
      </section>
    );
  }
  const mixer = name ? config.mixers?.[name] : undefined;

  return (
    <div className="mixer-view">
      <section className="panel mx-panel">
        <header className="eq-toolbar">
          {names.length > 1 && (
            <div className="chips" role="tablist" aria-label="Mixer">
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
          <div className="eq-toolbar-spacer" />
          <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title="Annulla (Ctrl+Z)">
            ↶ Annulla
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={future === 0}
            onClick={redo}
            title="Ripristina (Ctrl+Y)"
          >
            ↷
          </button>
        </header>
        {error && (
          <div className="eq-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="ghost-button" onClick={clearError}>
              Chiudi
            </button>
          </div>
        )}
        {name && mixer ? (
          <MixerMatrix name={name} mixer={mixer} config={config} />
        ) : (
          <p className="eq-hint">La config non contiene mixer.</p>
        )}
        <p className="eq-hint mx-hint">
          Clic su un punto vuoto: collega a 0 dB. Trascina in verticale (Maiusc: fine) o usa la rotella per il
          guadagno; doppio clic = 0 dB. Frecce, +/−, Invio, Canc da tastiera. Invio unico al rilascio.
        </p>
      </section>
    </div>
  );
}
