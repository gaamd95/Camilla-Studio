import { create } from "zustand";

export type ViewId = "meters" | "channels" | "eq" | "mixer" | "pipeline" | "configs" | "devices" | "system";

export interface UiState {
  view: ViewId;
  /** Canale selezionato nella vista EQ (-1 = Main). */
  eqChannel: number;
}

export const useUi = create<UiState>(() => ({ view: "channels", eqChannel: 0 }));

export const setView = (view: ViewId): void => useUi.setState({ view });
export const setEqChannel = (eqChannel: number): void => useUi.setState({ eqChannel });
/** Apre la vista EQ su un canale (-1 = Main). */
export const openEq = (eqChannel: number): void => useUi.setState({ view: "eq", eqChannel });
