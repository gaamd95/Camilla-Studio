import { useEffect } from "react";
import { create } from "zustand";
import { systemApi } from "../api/system.ts";
import type { CamillaProcessState, StartupError } from "../api/system.ts";
import { useStudio } from "./store.ts";

/**
 * Stato del processo CamillaDSP (da /api/system) quando l'interfaccia non è connessa:
 * serve a spiegare "Non connesso" con il motivo letto dal log (dispositivo assente, config non valida…).
 */
export const useCamillaStatus = create<{
  startupError: StartupError | null;
  state: CamillaProcessState | null;
  manage: boolean;
}>(() => ({ startupError: null, state: null, manage: false }));

const POLL_MS = 4000;

/** Da montare una volta (App): rilegge lo stato del processo finché CamillaDSP non è connesso. */
export function useCamillaStatusPoll(): void {
  const connected = useStudio((s) => s.connection === "open");
  useEffect(() => {
    if (connected) {
      useCamillaStatus.setState({ startupError: null });
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const status = await systemApi.status();
          if (!cancelled) {
            useCamillaStatus.setState({
              startupError: status.camilladsp.startup_error ?? null,
              state: status.camilladsp.state,
              manage: status.camilladsp.manage,
            });
          }
        } catch {
          // server non raggiungibile o PIN richiesto: resta lo stato noto
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [connected]);
}
