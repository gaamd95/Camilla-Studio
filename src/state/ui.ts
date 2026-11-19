import { create } from "zustand";
import { readStartView } from "./startView.ts";

export type ViewId = "meters" | "channels" | "eq" | "mixer" | "pipeline" | "filters" | "configs" | "devices" | "system";

export interface UiState {
  view: ViewId;
  /** Canale selezionato nella vista EQ (-1 = Main). */
  eqChannel: number;
  /** Filtro da preselezionare nella vista EQ (nome), se presente. */
  eqSelected: string | null;
}

export const useUi = create<UiState>(() => ({ view: readStartView(), eqChannel: 0, eqSelected: null }));

export const setView = (view: ViewId): void => useUi.setState({ view });
export const setEqChannel = (eqChannel: number): void => useUi.setState({ eqChannel, eqSelected: null });
/** Apre la vista EQ su un canale (-1 = Main), con un filtro già selezionato. */
export const openEq = (eqChannel: number, filterName?: string): void =>
  useUi.setState({ view: "eq", eqChannel, eqSelected: filterName ?? null });
