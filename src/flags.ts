/**
 * Scritture verso CamillaDSP.
 *
 * Da M3 sono attive, ma solo per i comandi di questo elenco: tutto il resto
 * (Reload, Stop, Exit, SetConfigFilePath, SetConfig, ...) viene rifiutato dal
 * client websocket finché una tappa successiva non lo prevede espressamente.
 * Con `WRITES_ENABLED = false` l'interfaccia torna in sola lettura.
 */
export const WRITES_ENABLED = true;

export const ALLOWED_WRITE_COMMANDS: ReadonlySet<string> = new Set([
  // fader e clipping
  "SetFaderVolume",
  "SetFaderMute",
  "ResetClippedSamples",
  // EQ: parametri al volo e cambi strutturali (in memoria, non toccano il file)
  "SetConfigValue",
  "SetConfigJson",
]);
