import { withLang } from "../i18n/index.ts";
import { useEffect } from "react";
import { create } from "zustand";

/**
 * Blocco modifiche globale. Lo stato vero sta sul server (data/state.json): qui se ne tiene una copia,
 * rinfrescata ogni pochi secondi per vedere i cambi fatti da altri dispositivi.
 */
export const useEditLock = create<{ locked: boolean; known: boolean }>(() => ({ locked: false, known: false }));

export const LOCKED_TEXT = "Modifiche bloccate";
export const UNLOCK_HINT = "Sblocca per modificare";

export const isEditLocked = (): boolean => useEditLock.getState().locked;

async function call(init?: RequestInit): Promise<boolean> {
  const response = await fetch("/api/system/edit-lock", withLang(init));
  if (!response.ok) throw new Error(`edit-lock ${response.status}`);
  return ((await response.json()) as { locked: boolean }).locked;
}

export async function refreshEditLock(): Promise<void> {
  try {
    useEditLock.setState({ locked: await call(), known: true });
  } catch {
    // server non raggiungibile: resta lo stato noto
  }
}

export async function setEditLock(locked: boolean): Promise<void> {
  useEditLock.setState({ locked });
  try {
    useEditLock.setState({
      locked: await call({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ locked }) }),
      known: true,
    });
  } catch {
    await refreshEditLock();
  }
}

/** Da montare una volta nell'App: legge lo stato e lo tiene aggiornato. */
export function useEditLockSync(intervalMs = 4000): void {
  useEffect(() => {
    void refreshEditLock();
    const timer = window.setInterval(() => void refreshEditLock(), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
}
