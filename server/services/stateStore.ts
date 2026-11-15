import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Piccolo stato persistente di Studio (data/state.json): le scelte fatte
 * dall'interfaccia, che hanno la precedenza su studio.yml senza riscriverlo.
 */
export interface StudioState {
  volume_sync?: {
    enabled?: boolean;
    db_min?: number;
    db_max?: number;
    mute_until_synced?: boolean;
    bidirectional?: boolean;
  };
}

export class StateStore {
  readonly file: string;
  private state: StudioState;

  constructor(dataDir: string, warn: (message: string) => void = () => {}) {
    this.file = path.join(dataDir, "state.json");
    this.state = {};
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) this.state = raw as StudioState;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        warn(`data/state.json illeggibile, lo ignoro: ${(err as Error).message}`);
      }
    }
  }

  get(): StudioState {
    return this.state;
  }

  /** Unisce le modifiche e scrive il file (scrittura atomica: file temporaneo + rename). */
  update(patch: StudioState): void {
    this.state = {
      ...this.state,
      ...patch,
      volume_sync: { ...this.state.volume_sync, ...patch.volume_sync },
    };
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    renameSync(temp, this.file);
  }
}
