import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { t } from "../i18n/index.ts";
import { FADER_MAX_DB, FADER_MIN_DB } from "../components/FaderStrip.tsx";
import { MeterBank } from "../components/MeterBank.tsx";
import { NowPlayingBar } from "../components/NowPlaying.tsx";
import { formatDb } from "../lib/meterMath.ts";
import { FADER_NAMES } from "../types/camilla.ts";
import type { Fader } from "../types/camilla.ts";

/** true sotto i 700 px di larghezza: la vista Ascolto passa al formato "telecomando". */
export function usePhoneLayout(): boolean {
  const query = "(max-width: 700px)";
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatch(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return match;
}

const toFraction = (db: number) => Math.min(1, Math.max(0, (db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB)));

/** Fader orizzontale: si trascina col pollice. */
function HFader({
  name,
  volume,
  mute,
  enabled,
  big = false,
  badge,
  extra,
  onVolume,
  onMute,
}: {
  name: string;
  volume: number | null;
  mute: boolean;
  enabled: boolean;
  big?: boolean;
  badge?: ReactNode;
  /** Elemento in più nella riga del titolo (es. il pulsante Aux). */
  extra?: ReactNode;
  onVolume: (db: number) => void;
  onMute: (mute: boolean) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? volume;
  const fraction = shown === null ? 0 : toFraction(shown);
  return (
    <div className={big ? "hfader hfader-big" : "hfader"} data-muted={mute}>
      <div className="hfader-head">
        <span className="hfader-name">{name}</span>
        {badge}
        <span className="hfader-value">
          {shown === null ? "—" : formatDb(shown)}
          <small>dB</small>
        </span>
        {extra}
      </div>
      <div className="hfader-row">
        <div className="hfader-rail" style={{ ["--f" as string]: fraction }}>
          <div className="hfader-level" />
          <div className="hfader-cap" />
          <input
            className="hfader-input"
            type="range"
            aria-label={t("Volume {name}", { name })}
            min={FADER_MIN_DB}
            max={FADER_MAX_DB}
            step={0.5}
            value={shown ?? FADER_MIN_DB}
            disabled={!enabled || shown === null}
            onChange={(e) => {
              const db = Number(e.currentTarget.value);
              setDrag(db);
              onVolume(db);
            }}
            onPointerUp={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}
            onLostPointerCapture={() => setDrag(null)}
            onBlur={() => setDrag(null)}
          />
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
      </div>
    </div>
  );
}

export interface PhoneListenProps {
  faders: Fader[];
  enabled: boolean;
  capture: string[];
  playback: string[];
  clipped: number | null;
  syncIndex: number;
  syncBadge: ReactNode;
  onVolume: (fader: number, db: number) => void;
  onMute: (fader: number, mute: boolean) => void;
  onResetClip: () => void;
}

/**
 * Ascolto sul telefono.
 * - Una sola zona che scorre: i livelli di ingressi e uscite (qualsiasi numero di canali).
 *   Niente scorrimenti annidati, che su iOS muovono la pagina invece del pannello.
 * - Main agganciato in basso, sempre a portata di pollice.
 * - Gli Aux si aprono a schermo intero dal pulsante accanto al Main.
 */
export function PhoneListen({ faders, enabled, capture, playback, clipped, syncIndex, syncBadge, onVolume, onMute, onResetClip }: PhoneListenProps) {
  const [auxOpen, setAuxOpen] = useState(false);

  useEffect(() => {
    if (!auxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAuxOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [auxOpen]);

  const auxStrip = (i: number) => (
    <HFader
      key={FADER_NAMES[i]}
      name={FADER_NAMES[i]}
      volume={faders[i]?.volume ?? null}
      mute={faders[i]?.mute ?? false}
      enabled={enabled}
      badge={syncIndex === i ? syncBadge : undefined}
      onVolume={(db) => onVolume(i, db)}
      onMute={(m) => onMute(i, m)}
    />
  );
  const auxMuted = [1, 2, 3, 4].filter((i) => faders[i]?.mute).length;

  return (
    <div className="phone-listen">
      <div className="pl-levels">
        <header className="pl-meters-head">
          <h2 className="pl-label">{t("Livelli")}</h2>
          <span className="pl-count">
            {capture.length} in · {playback.length} out
          </span>
          {clipped !== null && clipped > 0 && (
            <button type="button" className="pl-clip" onClick={onResetClip}>
              {clipped} clip · {t("Azzera")}
            </button>
          )}
        </header>
        <div className="pl-group">
          <h3 className="pl-sublabel">{t("Ingressi")}</h3>
          <MeterBank horizontal side="capture" labels={capture} />
        </div>
        <div className="pl-group">
          <h3 className="pl-sublabel">{t("Uscite")}</h3>
          <MeterBank horizontal side="playback" labels={playback} />
        </div>
      </div>

      <div className="pl-dock">
        <NowPlayingBar compact />
        <HFader
          big
          name={FADER_NAMES[0]}
          volume={faders[0]?.volume ?? null}
          mute={faders[0]?.mute ?? false}
          enabled={enabled}
          badge={syncIndex === 0 ? syncBadge : undefined}
          onVolume={(db) => onVolume(0, db)}
          onMute={(m) => onMute(0, m)}
          extra={
            <button type="button" className="pl-aux-open" aria-haspopup="dialog" onClick={() => setAuxOpen(true)}>
              Aux
              {auxMuted > 0 && <span className="pl-aux-dot" title={t("{n} Aux in mute", { n: auxMuted })} />}
            </button>
          }
        />
      </div>

      {auxOpen && (
        <div className="pl-aux-sheet" role="dialog" aria-modal="true" aria-label="Aux">
          <header className="pl-aux-head">
            <h2 className="pl-label">Aux</h2>
            <button type="button" className="ghost-button pl-aux-close" onClick={() => setAuxOpen(false)} aria-label={t("Chiudi")}>
              ✕
            </button>
          </header>
          <div className="pl-aux-list">{[1, 2, 3, 4].map(auxStrip)}</div>
        </div>
      )}
    </div>
  );
}
