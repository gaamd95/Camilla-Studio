// Camilla Studio - piccola curva di risposta per i blocchi raggruppati della Pipeline.

import { useMemo } from "react";
import { logFreqGrid } from "../eq/freq.ts";
import { groupMagnitudeDb } from "../pipeline/groups.ts";
import type { CamillaConfig } from "../types/camilla.ts";

const POINTS = 72;
const F_MIN = 20;
const F_MAX = 20000;

export interface MiniCurveProps {
  config: CamillaConfig;
  names: readonly string[];
  width?: number;
  height?: number;
  /** Disegno attenuato (blocco in bypass). */
  dim?: boolean;
}

/**
 * Modulo della risposta combinata, 20 Hz – 20 kHz in scala logaritmica.
 * La scala verticale si adatta (almeno ±6 dB, al massimo −30…+18 dB).
 */
export function MiniCurve({ config, names, width = 96, height = 30, dim = false }: MiniCurveProps) {
  const samplerate = config.devices.samplerate;
  const freqs = useMemo(() => logFreqGrid(F_MIN, Math.min(F_MAX, samplerate / 2 - 1), POINTS), [samplerate]);
  const shape = useMemo(() => {
    const db = groupMagnitudeDb(config, names, freqs);
    if (!db) return null;
    let lo = -6;
    let hi = 6;
    for (const v of db) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    lo = Math.max(-30, Math.floor(lo));
    hi = Math.min(18, Math.ceil(hi));
    const pad = 2;
    const y = (v: number) => pad + ((hi - Math.min(hi, Math.max(lo, v))) / (hi - lo)) * (height - 2 * pad);
    const x = (i: number) => (i / (db.length - 1)) * width;
    const line = Array.from(db, (v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const zero = y(0);
    return { line, fill: `${line}L${width},${zero.toFixed(1)}L0,${zero.toFixed(1)}Z`, zero };
  }, [config, names, freqs, width, height]);

  if (!shape) return null;
  return (
    <svg className="mini-curve" data-dim={dim} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1={0} x2={width} y1={shape.zero} y2={shape.zero} className="mini-curve-zero" />
      <path d={shape.fill} className="mini-curve-fill" />
      <path d={shape.line} className="mini-curve-line" />
    </svg>
  );
}
