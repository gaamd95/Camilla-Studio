/**
 * Scritture verso CamillaDSP.
 *
 * Sono attive solo i comandi di questo elenco: tutto il resto
 * (Stop, Exit, SetConfig, ...) viene rifiutato dal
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
  // Config: "Carica in CamillaDSP" della vista Config (con conferma esplicita)
  "SetConfigFilePath",
  "Reload",
]);
