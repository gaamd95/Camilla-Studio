import { CamillaWs } from "../api/camillaWs.ts";
import { useEditLock } from "./lock.ts";
import { ALLOWED_WRITE_COMMANDS, WRITES_ENABLED } from "../flags.ts";

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

/** L'unica connessione del browser verso CamillaDSP (attraverso il proxy `/ws`). */
export const camilla = new CamillaWs({
  url: wsUrl,
  allowWrites: WRITES_ENABLED,
  allowedWrites: ALLOWED_WRITE_COMMANDS,
  isLocked: () => useEditLock.getState().locked,
});
