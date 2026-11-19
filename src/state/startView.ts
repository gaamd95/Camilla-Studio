import type { ViewId } from "./ui.ts";

export const START_VIEW_KEY = "camilla-studio.startView";
export const DEFAULT_START_VIEW: ViewId = "meters";

/** Tutte le viste della barra laterale, nell'ordine in cui vengono mostrate. */
export const START_VIEW_OPTIONS: Array<{ id: ViewId; label: string }> = [
  { id: "meters", label: "Ascolto" },
  { id: "channels", label: "Canali" },
  { id: "eq", label: "EQ" },
  { id: "mixer", label: "Matrice" },
  { id: "pipeline", label: "Pipeline" },
  { id: "filters", label: "Filtri" },
  { id: "devices", label: "Dispositivi" },
  { id: "configs", label: "Config" },
  { id: "system", label: "Sistema" },
];

export function isViewId(value: unknown): value is ViewId {
  return START_VIEW_OPTIONS.some((o) => o.id === value);
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Pagina iniziale scelta su questo dispositivo; se manca o non è valida vale Ascolto. */
export function readStartView(storage: StorageLike | null = defaultStorage()): ViewId {
  try {
    const value = storage?.getItem(START_VIEW_KEY);
    if (isViewId(value)) return value;
  } catch {
    // storage non disponibile
  }
  return DEFAULT_START_VIEW;
}

export function writeStartView(view: ViewId, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(START_VIEW_KEY, view);
  } catch {
    // storage non disponibile: la scelta vale solo fino alla chiusura
  }
}
