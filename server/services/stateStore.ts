import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Piccolo stato persistente di Studio (data/state.json): le scelte fatte
 * dall'interfaccia, che hanno la precedenza su studio.yml senza riscriverlo.
 */
export interface StudioState {
  /** Blocco modifiche globale (lucchetto nella barra in alto). */
  edit_lock?: boolean;
  /** Accesso da altri dispositivi: ha la precedenza su bind_address di studio.yml. */
  remote_access?: {
    mode: "local" | "lan" | "allowlist";
    allowed_ips: string[];
    /** PIN per i client non locali, come `salt:hash` (scrypt, esadecimale). */
    pin?: string;
  };
  volume_sync?: {
    enabled?: boolean;
    db_min?: number;
    db_max?: number;
    mute_until_synced?: boolean;
    bidirectional?: boolean;
  };
  /** Controllo aggiornamenti: interruttore e ultimo risultato (per non richiedere subito dopo un riavvio). */
  update_check?: {
    enabled?: boolean;
    checked_at?: number;
    latest?: string;
    url?: string;
    published_at?: string;
  };
  /**
   * Ultimi elenchi di dispositivi letti da CamillaDSP (pagina Dispositivi), per tipo: servono a
   * proporre i nomi quando CamillaDSP è spento e non si può interrogare.
   */
  device_cache?: Partial<Record<"capture" | "playback", Record<string, CachedDeviceList>>>;
}

export interface CachedDeviceList {
  devices: Array<{ value: string; label: string }>;
  at: number;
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
      ...(patch.volume_sync ? { volume_sync: { ...this.state.volume_sync, ...patch.volume_sync } } : {}),
      ...(patch.update_check ? { update_check: { ...this.state.update_check, ...patch.update_check } } : {}),
    };
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    renameSync(temp, this.file);
  }
}
