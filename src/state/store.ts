import { create } from "zustand";
import type { ConnectionStatus } from "../api/camillaWs.ts";
import type {
  CamillaConfig,
  ChannelLabels,
  Fader,
  ProcessingState,
  SignalLevels,
  StopReason,
} from "../types/camilla.ts";

export interface PublicSettings {
  camilla_host: string;
  camilla_port: number;
  bind_address: string;
  port: number;
  source: "studio.yml" | "studio.example.yml" | "defaults";
}

export interface StudioState {
  connection: ConnectionStatus;
  settings: PublicSettings | null;

  version: string | null;
  state: ProcessingState | null;
  stopReason: StopReason | null;
  captureRate: number | null;
  rateAdjust: number | null;
  bufferLevel: number | null;
  processingLoad: number | null;
  resamplerLoad: number | null;
  clippedSamples: number | null;

  faders: Fader[];
  labels: ChannelLabels | null;
  config: CamillaConfig | null;
  configPath: string | null;
  /**
   * Etichette salvate su file ma non ancora in CamillaDSP (lo scrive solo un
   * Reload): hanno la precedenza su quelle lette dal websocket.
   */
  labelOverride: { capture: Array<string | null> | null; playback: Array<string | null> | null };
}

const disconnected = {
  state: null,
  stopReason: null,
  captureRate: null,
  rateAdjust: null,
  bufferLevel: null,
  processingLoad: null,
  resamplerLoad: null,
  clippedSamples: null,
} satisfies Partial<StudioState>;

export const useStudio = create<StudioState>(() => ({
  connection: "closed",
  settings: null,
  version: null,
  faders: [],
  labels: null,
  config: null,
  configPath: null,
  labelOverride: { capture: null, playback: null },
  ...disconnected,
}));

/** Azzera i valori "vivi" quando la connessione cade (la config resta visibile). */
export function clearLiveValues(): void {
  useStudio.setState(disconnected);
}

/**
 * I livelli cambiano 25 volte al secondo: stanno fuori dallo store, così i
 * meter li leggono dal proprio requestAnimationFrame senza ridisegnare React.
 */
export const levels: { current: SignalLevels | null; updatedAt: number } = {
  current: null,
  updatedAt: 0,
};
