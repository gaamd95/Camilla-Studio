import { useEffect, useMemo, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { formatDb } from "../lib/meterMath.ts";
import {
  MIXER_GAIN_MAX_DB,
  MIXER_GAIN_MIN_DB,
  clampMixerDb,
  setMixerDestMute,
  setMixerSourceGain,
  setMixerSourceInverted,
  setMixerSourceMute,
  sourceDb,
  toggleMixerSource,
} from "../pipeline/edit.ts";
import { applyStructural, clearError, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, Mixer, MixerSource } from "../types/camilla.ts";
import "./mixer.css";

const FINE = 0.02;
const COARSE = 0.2;

interface CellProps {
  source: MixerSource;
  rowMuted: boolean;
  label: string;
  onGain: (db: number) => void;
  onInvert: () => void;
  onMute: () => void;
  onRemove: () => void;
}

/** Cella collegata: guadagno (trascinamento verticale, doppio clic per scrivere), Ø, mute, scollega. */
function SourceCell({ source, rowMuted, label, onGain, onInvert, onMute, onRemove }: CellProps) {
  const db = sourceDb(source);
  // durante il trascinamento conta solo lo stato locale: si invia una volta alla fine
  const [dragDb, setDragDb] = useState<number | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const shown = dragDb ?? db;
  const text = Number.isFinite(shown) ? formatDb(shown) : "−∞";

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || typing !== null) return;
    const el = event.currentTarget;
    el.setPointerCapture(event.pointerId);
    let acc = clampMixerDb(Number.isFinite(db) ? db : MIXER_GAIN_MIN_DB);
    let lastY = event.clientY;
    let moved = false;
    const move = (e: PointerEvent) => {
      const dy = lastY - e.clientY;
      lastY = e.clientY;
      if (dy === 0) return;
      moved = true;
      acc = Math.min(MIXER_GAIN_MAX_DB, Math.max(MIXER_GAIN_MIN_DB, acc + dy * (e.shiftKey ? FINE : COARSE)));
      setDragDb(clampMixerDb(acc));
    };
    const finish = (e: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", finish);
      el.removeEventListener("pointercancel", finish);
      setDragDb(null);
      if (moved && e.type === "pointerup") onGain(clampMixerDb(acc));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
  };

  const commitTyped = () => {
    if (typing === null) return;
    const value = Number(typing.replace(",", "."));
    setTyping(null);
    if (typing.trim() !== "" && Number.isFinite(value) && clampMixerDb(value) !== db) onGain(clampMixerDb(value));
  };

  const dim = rowMuted || source.mute === true;
  return (
    <div className="mx-cell mx-on" data-dim={dim} data-dragging={dragDb !== null}>
      {typing === null ? (
        <div
          className="mx-gain"
          role="slider"
          tabIndex={0}
          aria-label={`Guadagno ${label}`}
          aria-valuemin={MIXER_GAIN_MIN_DB}
          aria-valuemax={MIXER_GAIN_MAX_DB}
          aria-valuenow={Number.isFinite(shown) ? shown : MIXER_GAIN_MIN_DB}
          title="Trascina in verticale (Maiusc: fine). Doppio clic per scrivere il valore."
          onPointerDown={onPointerDown}
          onDoubleClick={() => setTyping(Number.isFinite(db) ? String(db) : "-60")}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.1 : 1;
            if (e.key === "ArrowUp") onGain(clampMixerDb((Number.isFinite(db) ? db : -60) + step));
            else if (e.key === "ArrowDown") onGain(clampMixerDb((Number.isFinite(db) ? db : -60) - step));
            else if (e.key === "Enter") setTyping(Number.isFinite(db) ? String(db) : "-60");
          }}
        >
          {text}
          <small>dB{(source.scale ?? "dB") === "linear" ? " (lin)" : ""}</small>
        </div>
      ) : (
        <input
          className="mx-input"
          autoFocus
          inputMode="decimal"
          value={typing}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setTyping(e.currentTarget.value)}
          onBlur={commitTyped}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") setTyping(null);
          }}
        />
      )}
      <div className="mx-buttons">
        <button
          type="button"
          className="mx-mini"
          aria-pressed={source.inverted === true}
          title="Inverti la fase"
          onClick={onInvert}
        >
          Ø
        </button>
        <button
          type="button"
          className="mx-mini mx-mute"
          aria-pressed={source.mute === true}
          title="Silenzia questa sorgente"
          onClick={onMute}
        >
          M
        </button>
        <button type="button" className="mx-mini" title="Scollega" aria-label={`Scollega ${label}`} onClick={onRemove}>
          ×
        </button>
      </div>
    </div>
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

  const ins = Array.from({ length: mixer.channels.in }, (_, i) => i);
  const outs = Array.from({ length: mixer.channels.out }, (_, i) => i);
  const apply = (next: CamillaConfig) => applyStructural(next);

  return (
    <div
      className="mx-matrix"
      style={{ gridTemplateColumns: `minmax(70px, 110px) repeat(${ins.length}, minmax(112px, 1fr)) 44px` }}
      role="grid"
      aria-label={`Matrice del mixer ${name}`}
    >
      <div className="mx-corner">
        <span>uscite ↓</span>
        <span>ingressi →</span>
      </div>
      {ins.map((i) => (
        <div key={i} className="mx-head mx-in" role="columnheader">
          {inLabel(i)}
        </div>
      ))}
      <div className="mx-head" title="Silenzia l'uscita">
        M
      </div>
      {outs.map((dest) => {
        const mapping = mixer.mapping.find((m) => m.dest === dest);
        const rowMuted = mapping?.mute === true;
        return (
          <div key={dest} className="mx-row" role="row">
            <div className="mx-head mx-out" role="rowheader" data-muted={rowMuted}>
              {outLabel(dest)}
            </div>
            {ins.map((channel) => {
              const source = mapping?.sources.find((s) => s.channel === channel);
              const label = `${inLabel(channel)} → ${outLabel(dest)}`;
              if (!source) {
                return (
                  <button
                    key={channel}
                    type="button"
                    className="mx-cell mx-off"
                    aria-label={`Collega ${label}`}
                    title={`Collega ${label}`}
                    onClick={() => apply(toggleMixerSource(config, name, dest, channel))}
                  >
                    <span aria-hidden="true">+</span>
                  </button>
                );
              }
              return (
                <SourceCell
                  key={channel}
                  source={source}
                  rowMuted={rowMuted}
                  label={label}
                  onGain={(db) => apply(setMixerSourceGain(config, name, dest, channel, db))}
                  onInvert={() => apply(setMixerSourceInverted(config, name, dest, channel, source.inverted !== true))}
                  onMute={() => apply(setMixerSourceMute(config, name, dest, channel, source.mute !== true))}
                  onRemove={() => apply(toggleMixerSource(config, name, dest, channel))}
                />
              );
            })}
            <button
              type="button"
              className="mx-mini mx-rowmute"
              aria-pressed={rowMuted}
              title={`Silenzia l'uscita ${outLabel(dest)}`}
              onClick={() => apply(setMixerDestMute(config, name, dest, !rowMuted))}
            >
              M
            </button>
          </div>
        );
      })}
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
      <section className="panel">
        <header className="eq-toolbar">
          {names.length > 1 && (
            <div className="chips" role="tablist" aria-label="Mixer">
              {names.map((n) => (
                <button key={n} type="button" role="tab" className="chip" aria-selected={n === name} onClick={() => setSelected(n)}>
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
          <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title="Ripristina (Ctrl+Y)">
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
          <div className="mx-scroll">
            <MixerMatrix name={name} mixer={mixer} config={config} />
          </div>
        ) : (
          <p className="eq-hint">La config non contiene mixer.</p>
        )}
        <p className="eq-hint">
          Clic su + per collegare un ingresso a un&apos;uscita; trascina il valore in verticale per il guadagno
          (Maiusc per la regolazione fine, doppio clic per scriverlo). Ogni modifica viene inviata una sola volta,
          al rilascio.
        </p>
      </section>
    </div>
  );
}
