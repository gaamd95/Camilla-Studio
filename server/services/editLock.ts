import type { StateStore } from "./stateStore.ts";

/**
 * Blocco modifiche globale: con il lucchetto chiuso Studio lascia passare solo letture e
 * i comandi di volume/mute ("ascoltare", non configurare). Lo stato sta in data/state.json.
 */
export class EditLock {
  private readonly state: StateStore;
  constructor(state: StateStore) {
    this.state = state;
  }

  get locked(): boolean {
    return this.state.get().edit_lock === true;
  }

  set(locked: boolean): void {
    this.state.update({ edit_lock: locked });
  }
}

/** Comandi CamillaDSP v4.1.3 di scrittura che restano consentiti a lucchetto chiuso (volume e mute). */
export const LOCK_ALLOWED_WRITES: ReadonlySet<string> = new Set([
  "SetVolume",
  "SetMute",
  "AdjustVolume",
  "ToggleMute",
  "SetFaderVolume",
  "SetFaderMute",
  "SetFaderExternalVolume",
  "AdjustFaderVolume",
  "ToggleFaderMute",
  // azzera solo il contatore dei clip mostrato nei meter
  "ResetClippedSamples",
]);

/** Get*, Read*, Validate* sono letture (vedi anche isReadOnlyCommand nel client). */
export function isCommandAllowedWhenLocked(name: string): boolean {
  return /^(Get|Read|Validate)[A-Z]/.test(name) || LOCK_ALLOWED_WRITES.has(name);
}

/**
 * Nome del comando in un messaggio del browser (`"Nome"` oppure `{"Nome": ...}`);
 * null se il messaggio non è un comando riconoscibile.
 */
export function commandOfMessage(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      if (keys.length === 1) return keys[0];
    }
  } catch {
    // non JSON
  }
  return null;
}

/** Risposta di rifiuto, nello stesso formato di CamillaDSP. */
export function lockedReply(command: string | null): string {
  if (command === null) return JSON.stringify({ Invalid: { error: "EditLocked" } });
  return JSON.stringify({ [command]: { result: "EditLocked" } });
}

/** Route REST che modificano config, file o processo CamillaDSP. Layout e volume sync restano liberi. */
export function isLockedRoute(method: string, url: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  const p = url.split("?")[0];
  return (
    p === "/api/configs" ||
    p.startsWith("/api/configs/") ||
    p === "/api/coeffs" ||
    p.startsWith("/api/coeffs/") ||
    p.startsWith("/api/backups") ||
    p.startsWith("/api/system/camilladsp/") ||
    p === "/api/system/update-install"
  );
}
