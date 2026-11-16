import { withLang } from "../i18n/index.ts";
import { camilla } from "./client.ts";
import { adoptRemoteConfig } from "./eq.ts";
import { clearLiveValues, levels, useStudio } from "./store.ts";
import type { PublicSettings } from "./store.ts";

const LEVELS_INTERVAL_MS = 40; // 25 Hz
const FADERS_INTERVAL_MS = 60;
const STATUS_INTERVAL_MS = 500;

export { camilla };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isOpen = () => camilla.connectionStatus === "open";

/** Ripete `task` a intervalli regolari, senza mai accavallare due esecuzioni. */
async function loop(intervalMs: number, task: () => Promise<void>, pauseWhenHidden = false) {
  for (;;) {
    const started = performance.now();
    if (isOpen() && !(pauseWhenHidden && document.hidden)) {
      try {
        await task();
      } catch {
        // connessione caduta o comando rifiutato: si riprova al prossimo giro
      }
    }
    // da scollegati si ricontrolla spesso, così i valori arrivano appena torna la connessione
    const wait = isOpen() ? intervalMs - (performance.now() - started) : 100;
    await sleep(Math.max(0, wait));
  }
}

async function pollLevels() {
  levels.current = await camilla.getSignalLevelsSinceLast();
  levels.updatedAt = performance.now();
}

async function pollFaders() {
  useStudio.setState({ faders: await camilla.getFaders() });
}

async function pollStatus() {
  const [
    state,
    stopReason,
    captureRate,
    rateAdjust,
    bufferLevel,
    processingLoad,
    resamplerLoad,
    clippedSamples,
  ] = await Promise.all([
    camilla.getState(),
    camilla.getStopReason(),
    camilla.getCaptureRate(),
    camilla.getRateAdjust(),
    camilla.getBufferLevel(),
    camilla.getProcessingLoad(),
    camilla.getResamplerLoad(),
    camilla.getClippedSamples(),
  ]);
  useStudio.setState({
    state,
    stopReason,
    captureRate,
    rateAdjust,
    bufferLevel,
    processingLoad,
    resamplerLoad,
    clippedSamples,
  });
}

/** Dati che cambiano di rado: alla connessione e quando la finestra torna in primo piano. */
export async function refreshConfig() {
  if (!isOpen()) return;
  try {
    const [version, labels, config, configPath] = await Promise.all([
      camilla.getVersion(),
      camilla.getChannelLabels(),
      camilla.getConfig(),
      camilla.getConfigFilePath(),
    ]);
    const override = useStudio.getState().labelOverride;
    useStudio.setState({
      version,
      configPath,
      labels: { capture: override.capture ?? labels.capture, playback: override.playback ?? labels.playback },
    });
    // la config passa dall'editor: così non scavalca una modifica in corso
    // e un cambiamento fatto da fuori viene segnalato
    adoptRemoteConfig(config, false);
  } catch {
    // si riproverà alla prossima connessione
  }
}

async function loadSettings() {
  try {
    const response = await fetch("/api/settings", withLang());
    if (response.ok) useStudio.setState({ settings: (await response.json()) as PublicSettings });
  } catch {
    // backend non raggiungibile: lo si capisce già dallo stato della connessione
  }
}

let started = false;

export function startSession() {
  if (started) return;
  started = true;

  camilla.onStatus((connection) => {
    useStudio.setState({ connection });
    if (connection === "open") {
      void refreshConfig();
    } else if (connection === "closed") {
      levels.current = null;
      clearLiveValues();
    }
  });
  camilla.connect();
  void loadSettings();

  window.addEventListener("focus", () => void refreshConfig());

  void loop(LEVELS_INTERVAL_MS, pollLevels, true);
  void loop(FADERS_INTERVAL_MS, pollFaders);
  void loop(STATUS_INTERVAL_MS, pollStatus);
}
