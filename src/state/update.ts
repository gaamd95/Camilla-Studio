import { useEffect } from "react";
import { create } from "zustand";
import { systemApi } from "../api/system.ts";

/**
 * "Aggiornamento disponibile" per il pallino sul menu Sistema. Il controllo vero lo fa il server
 * (una volta al giorno); qui si rilegge /api/system ogni tanto, e la vista Sistema lo aggiorna a ogni lettura.
 */
export const useUpdateAvailable = create<{ available: boolean; latest: string | null }>(() => ({
  available: false,
  latest: null,
}));

export function setUpdateAvailable(available: boolean, latest: string | null): void {
  const now = useUpdateAvailable.getState();
  if (now.available !== available || now.latest !== latest) useUpdateAvailable.setState({ available, latest });
}

const POLL_MS = 30 * 60 * 1000;

/** Da montare una volta (App): legge lo stato all'avvio e poi ogni 30 minuti. */
export function useUpdatePoll(): void {
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const status = await systemApi.status();
        if (!cancelled && status.update) setUpdateAvailable(status.update.available, status.update.latest);
      } catch {
        // server non raggiungibile o PIN richiesto: resta lo stato noto
      }
    };
    void tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
}
