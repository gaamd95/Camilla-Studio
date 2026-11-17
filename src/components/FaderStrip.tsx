import { useState } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n/index.ts";
import { formatDb } from "../lib/meterMath.ts";

export const FADER_MIN_DB = -80;
export const FADER_MAX_DB = 0;
const MARKS = [0, -10, -20, -30, -40, -50, -60, -70, -80];

export interface FaderStripProps {
  name: string;
  volume: number | null;
  mute: boolean;
  /** Se false la striscia mostra soltanto: nessun comando viene inviato. */
  enabled: boolean;
  note?: ReactNode;
  onVolume: (db: number) => void;
  onMute: (mute: boolean) => void;
}

const toFraction = (db: number) =>
  Math.min(1, Math.max(0, (db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB)));

export function FaderStrip({ name, volume, mute, enabled, note, onVolume, onMute }: FaderStripProps) {
  // Durante il trascinamento vale la posizione del dito, non il valore riletto.
  const [dragValue, setDragValue] = useState<number | null>(null);
  const shown = dragValue ?? volume;
  const fraction = shown === null ? 0 : toFraction(shown);

  return (
    <div className="fader" data-muted={mute} data-enabled={enabled} data-empty={shown === null}>
      <span className="fader-name">{name}</span>
      <span className="fader-value">
        {shown === null ? "—" : formatDb(shown)}
        <small>dB</small>
      </span>

      <div className="fader-slot">
        <div className="fader-marks" aria-hidden="true">
          {MARKS.map((db) => (
            <span key={db} style={{ bottom: `${toFraction(db) * 100}%` }}>
              {db}
            </span>
          ))}
        </div>
        <div className="fader-rail">
          <div className="fader-level" style={{ height: `${fraction * 100}%` }} />
          <div className="fader-cap" style={{ bottom: `${fraction * 100}%` }} />
          <input
            className="fader-input"
            type="range"
            aria-label={t("Volume {name}", { name })}
            aria-orientation="vertical"
            min={FADER_MIN_DB}
            max={FADER_MAX_DB}
            step={0.5}
            value={shown ?? FADER_MIN_DB}
            disabled={!enabled || shown === null}
            onChange={(event) => {
              const db = Number(event.currentTarget.value);
              setDragValue(db);
              onVolume(db);
            }}
            onPointerUp={() => setDragValue(null)}
            onBlur={() => setDragValue(null)}
          />
        </div>
      </div>

      <button
        type="button"
        className="mute-button"
        aria-pressed={mute}
        disabled={!enabled || shown === null}
        onClick={() => onMute(!mute)}
      >
        {t("Mute")}
      </button>
      <span className="fader-note">{note ?? " "}</span>
    </div>
  );
}
