import { useEffect, useRef } from "react";
import { METER_MIN_DB, PeakHold, dbToFraction, formatDb } from "../lib/meterMath.ts";
import { levels } from "../state/store.ts";

const TICKS = [0, -6, -12, -24, -36, -48, -60, -80, -100];

/** Discesa della barra tra un aggiornamento e l'altro, in dB al secondo. */
const RELEASE_DB_PER_SEC = 45;
/** Il led di clip resta acceso per questo tempo dopo un picco a 0 dBFS. */
const CLIP_HOLD_MS = 2500;
const READOUT_INTERVAL_MS = 150;

interface ChannelRefs {
  rms: HTMLDivElement | null;
  peak: HTMLDivElement | null;
  hold: HTMLDivElement | null;
  clip: HTMLSpanElement | null;
  readout: HTMLSpanElement | null;
}

interface ChannelState {
  rms: number;
  peak: number;
  hold: PeakHold;
  clipUntil: number;
}

export interface MeterBankProps {
  side: "capture" | "playback";
  labels: string[];
  /** Canale da leggere per ogni meter (default: 0, 1, 2, ...). */
  indices?: number[];
  /** Barre orizzontali sottili (vista Ascolto sul telefono). */
  horizontal?: boolean;
}

/**
 * Gruppo di meter verticali (RMS pieno, picco più tenue, tacca di tenuta del
 * picco, led di clip). Il disegno avviene in requestAnimationFrame scrivendo
 * direttamente negli stili, senza passare da React.
 */
export function MeterBank({ side, labels, indices, horizontal = false }: MeterBankProps) {
  const refs = useRef<ChannelRefs[]>([]);
  const count = labels.length;
  const indexKey = indices?.join(",") ?? "";

  useEffect(() => {
    const states: ChannelState[] = Array.from({ length: count }, () => ({
      rms: -Infinity,
      peak: -Infinity,
      hold: new PeakHold(),
      clipUntil: 0,
    }));
    let frame = 0;
    let last = performance.now();
    let lastReadout = 0;

    const draw = (now: number) => {
      const dt = Math.min(now - last, 250);
      last = now;
      const current = levels.current;
      const rmsIn = current?.[`${side}_rms`];
      const peakIn = current?.[`${side}_peak`];
      const release = (RELEASE_DB_PER_SEC * dt) / 1000;
      const showReadout = now - lastReadout >= READOUT_INTERVAL_MS;
      if (showReadout) lastReadout = now;

      for (let i = 0; i < count; i++) {
        const el = refs.current[i];
        const st = states[i];
        if (!el) continue;
        const src = indices?.[i] ?? i;
        const rms = rmsIn?.[src] ?? -Infinity;
        const peak = peakIn?.[src] ?? -Infinity;

        st.rms = Math.max(rms, st.rms - release, METER_MIN_DB - 1);
        st.peak = Math.max(peak, st.peak - release, METER_MIN_DB - 1);
        const held = current ? st.hold.update(peak, now) : (st.hold.reset(), -Infinity);
        if (peak >= 0) st.clipUntil = now + CLIP_HOLD_MS;

        const clip = (f: number) => (horizontal ? `inset(0 ${(1 - f) * 100}% 0 0)` : `inset(${(1 - f) * 100}% 0 0 0)`);
        if (el.rms) el.rms.style.clipPath = clip(dbToFraction(st.rms));
        if (el.peak) el.peak.style.clipPath = clip(dbToFraction(st.peak));
        if (el.hold) {
          const fraction = dbToFraction(held);
          if (horizontal) el.hold.style.left = `${fraction * 100}%`;
          else el.hold.style.bottom = `${fraction * 100}%`;
          el.hold.style.opacity = fraction > 0 ? "1" : "0";
          el.hold.dataset.hot = held > -3 ? "true" : "false";
        }
        if (el.clip) el.clip.dataset.on = now < st.clipUntil ? "true" : "false";
        if (showReadout && el.readout) el.readout.textContent = formatDb(held);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side, count, indexKey, horizontal]);

  return (
    <div className={horizontal ? "meter-bank meter-bank-h" : "meter-bank"}>
      {!horizontal && (
        <div className="meter-scale" aria-hidden="true">
          {TICKS.map((db) => (
            <span key={db} style={{ bottom: `${dbToFraction(db) * 100}%` }}>
              {db}
            </span>
          ))}
        </div>
      )}
      {labels.map((label, i) => (
        <div className="meter" key={i}>
          <span
            className="meter-clip"
            title="Clip"
            ref={(node) => {
              (refs.current[i] ??= emptyRefs()).clip = node;
            }}
          />
          <div className="meter-track">
            <div
              className="meter-fill meter-fill-peak"
              ref={(node) => {
                (refs.current[i] ??= emptyRefs()).peak = node;
              }}
            />
            <div
              className="meter-fill meter-fill-rms"
              ref={(node) => {
                (refs.current[i] ??= emptyRefs()).rms = node;
              }}
            />
            <div
              className="meter-hold"
              ref={(node) => {
                (refs.current[i] ??= emptyRefs()).hold = node;
              }}
            />
            <div className="meter-grid" aria-hidden="true">
              {TICKS.map((db) => (
                <i key={db} style={horizontal ? { left: `${dbToFraction(db) * 100}%` } : { bottom: `${dbToFraction(db) * 100}%` }} />
              ))}
            </div>
          </div>
          <span
            className="meter-readout"
            ref={(node) => {
              (refs.current[i] ??= emptyRefs()).readout = node;
            }}
          >
            -∞
          </span>
          <span className="meter-label" title={label}>
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}

function emptyRefs(): ChannelRefs {
  return { rms: null, peak: null, hold: null, clip: null, readout: null };
}
