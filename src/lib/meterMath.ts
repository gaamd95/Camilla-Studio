/** Fondo scala dei meter, in dB. */
export const METER_MIN_DB = -100;
export const METER_MAX_DB = 0;

/** Sotto questa soglia il livello si mostra come "-∞". */
export const SILENCE_THRESHOLD_DB = -200;

/** Posizione sul meter, 0 (fondo) … 1 (0 dBFS), lineare in dB. */
export function dbToFraction(db: number, min = METER_MIN_DB, max = METER_MAX_DB): number {
  if (!Number.isFinite(db) || db <= min) return 0;
  if (db >= max) return 1;
  return (db - min) / (max - min);
}

export function formatDb(db: number, digits = 1): string {
  if (!Number.isFinite(db) || db <= SILENCE_THRESHOLD_DB) return "-∞";
  return db.toFixed(digits);
}

/**
 * Indicatore di picco con tenuta: resta fermo sul massimo per `holdMs`,
 * poi scende di `decayDbPerSec`.
 */
export class PeakHold {
  private value = -Infinity;
  private heldAt = 0;
  private lastUpdate = 0;
  private readonly holdMs: number;
  private readonly decayDbPerSec: number;

  constructor(holdMs = 1500, decayDbPerSec = 20) {
    this.holdMs = holdMs;
    this.decayDbPerSec = decayDbPerSec;
  }

  update(db: number, nowMs: number): number {
    if (db >= this.value) {
      this.value = db;
      this.heldAt = nowMs;
    } else if (nowMs - this.heldAt > this.holdMs) {
      const elapsed = Math.min(nowMs - this.lastUpdate, nowMs - this.heldAt - this.holdMs);
      this.value = Math.max(db, this.value - (this.decayDbPerSec * elapsed) / 1000);
    }
    this.lastUpdate = nowMs;
    return this.value;
  }

  reset(): void {
    this.value = -Infinity;
  }
}

/** Etichetta di un canale: quella della config se c'è, altrimenti "In 1", "Out 3", … */
export function channelLabel(
  labels: ReadonlyArray<string | null> | null | undefined,
  index: number,
  prefix: string,
): string {
  const label = labels?.[index];
  return label && label.trim() !== "" ? label : `${prefix} ${index + 1}`;
}
