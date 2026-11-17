export const SYSTEM_TABS = [
  { id: "stato", label: "Stato" },
  { id: "volume", label: "Volume" },
  { id: "remoto", label: "Accesso remoto" },
  { id: "avvio", label: "Avvio" },
  { id: "preferenze", label: "Preferenze" },
] as const;

export type SystemTabId = (typeof SYSTEM_TABS)[number]["id"];
export const SYSTEM_TAB_KEY = "camilla-studio.systemTab";
export const DEFAULT_SYSTEM_TAB: SystemTabId = "stato";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function isSystemTab(value: unknown): value is SystemTabId {
  return SYSTEM_TABS.some((t) => t.id === value);
}

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Ultima sotto-scheda aperta su questo dispositivo; se manca o non è valida vale Stato. */
export function readSystemTab(storage: StorageLike | null = defaultStorage()): SystemTabId {
  try {
    const value = storage?.getItem(SYSTEM_TAB_KEY);
    if (isSystemTab(value)) return value;
  } catch {
    // storage non disponibile
  }
  return DEFAULT_SYSTEM_TAB;
}

export function writeSystemTab(tab: SystemTabId, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(SYSTEM_TAB_KEY, tab);
  } catch {
    // storage non disponibile
  }
}

/** Anteprima della scala lineare del volume sync: percentuale del volume di sistema -> dB. */
export function scalePreview(dbMin: number, dbMax: number): Array<{ percent: number; db: number | null }> {
  return [0, 25, 50, 75, 100].map((percent) => ({
    percent,
    // allo 0% esatto CamillaDSP va in silenzio
    db: percent === 0 ? null : Math.round((dbMin + ((dbMax - dbMin) * percent) / 100) * 10) / 10,
  }));
}
