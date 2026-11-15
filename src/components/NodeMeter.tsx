import { useEffect, useRef } from "react";
import { METER_MIN_DB, PeakHold, dbToFraction } from "../lib/meterMath.ts";
import { levels } from "../state/store.ts";

/** Meter orizzontale per i nodi della Pipeline (RMS, picco, tenuta, clip). */

const RELEASE_DB_PER_SEC = 45;
const CLIP_HOLD_MS = 2500;

interface Instance {
  side: "capture" | "playback";
  channel: number;
  rms: HTMLElement | null;
  peak: HTMLElement | null;
  hold: HTMLElement | null;
  clip: HTMLElement | null;
  state: { rms: number; peak: number; hold: PeakHold; clipUntil: number };
}

// un solo requestAnimationFrame per tutti i meter, attivo finché ce n'è uno montato
const instances = new Set<Instance>();
let frame = 0;
let last = 0;

function tick(now: number): void {
  const dt = Math.min(now - last, 250);
  last = now;
  const current = levels.current;
  const release = (RELEASE_DB_PER_SEC * dt) / 1000;
  for (const m of instances) {
    const st = m.state;
    const rms = current?.[`${m.side}_rms`]?.[m.channel] ?? -Infinity;
    const peak = current?.[`${m.side}_peak`]?.[m.channel] ?? -Infinity;
    st.rms = Math.max(rms, st.rms - release, METER_MIN_DB - 1);
    st.peak = Math.max(peak, st.peak - release, METER_MIN_DB - 1);
    const held = current ? st.hold.update(peak, now) : (st.hold.reset(), -Infinity);
    if (peak >= 0) st.clipUntil = now + CLIP_HOLD_MS;
    if (m.rms) m.rms.style.clipPath = `inset(0 ${(1 - dbToFraction(st.rms)) * 100}% 0 0)`;
    if (m.peak) m.peak.style.clipPath = `inset(0 ${(1 - dbToFraction(st.peak)) * 100}% 0 0)`;
    if (m.hold) {
      const f = dbToFraction(held);
      m.hold.style.left = `${f * 100}%`;
      m.hold.style.opacity = f > 0 ? "1" : "0";
      m.hold.dataset.hot = held > -3 ? "true" : "false";
    }
    if (m.clip) m.clip.dataset.on = now < st.clipUntil ? "true" : "false";
  }
  frame = instances.size > 0 ? requestAnimationFrame(tick) : 0;
}

function register(m: Instance): () => void {
  instances.add(m);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  return () => {
    instances.delete(m);
    if (instances.size === 0 && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

export interface NodeMeterProps {
  side: "capture" | "playback";
  channel: number;
  /** "mini" è la versione sottile per le righe del Mixer. */
  size?: "normal" | "mini";
  className?: string;
}

export function NodeMeter({ side, channel, size = "normal", className }: NodeMeterProps) {
  const refs = useRef<Instance>({
    side,
    channel,
    rms: null,
    peak: null,
    hold: null,
    clip: null,
    state: { rms: -Infinity, peak: -Infinity, hold: new PeakHold(), clipUntil: 0 },
  });
  refs.current.side = side;
  refs.current.channel = channel;
  useEffect(() => register(refs.current), []);
  return (
    <span className={`nm${className ? ` ${className}` : ""}`} data-size={size} aria-hidden="true">
      <span className="nm-track">
        <i className="nm-fill nm-peak" ref={(n) => void (refs.current.peak = n)} />
        <i className="nm-fill nm-rms" ref={(n) => void (refs.current.rms = n)} />
        <i className="nm-hold" ref={(n) => void (refs.current.hold = n)} />
      </span>
      <b className="nm-clip" ref={(n) => void (refs.current.clip = n)} />
    </span>
  );
}
