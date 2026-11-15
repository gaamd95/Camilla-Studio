import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { parse, stringify } from "yaml";

/** Numero di fader di CamillaDSP nello statefile: Main + 4 Aux. */
const FADER_COUNT = 5;

export type StatefileMuteResult = "written" | "missing" | "invalid" | "error";

/**
 * Mette in mute un fader nello statefile di CamillaDSP, così al prossimo avvio il processo
 * nasce già muto. Scrittura atomica (file temporaneo + rename); gli altri campi restano.
 * Non lancia mai: se il file manca o non è leggibile restituisce il motivo e non tocca nulla.
 */
export function muteInStatefile(
  file: string,
  faderIndex = 0,
  log?: (message: string) => void,
): StatefileMuteResult {
  if (!existsSync(file)) {
    log?.(`Statefile non trovato (${file}): CamillaDSP partirà senza mute preventivo`);
    return "missing";
  }
  let doc: Record<string, unknown>;
  try {
    const parsed: unknown = parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("non è una mappa");
    doc = parsed as Record<string, unknown>;
  } catch (err) {
    log?.(`Statefile illeggibile (${file}): ${(err as Error).message}`);
    return "invalid";
  }
  const mute = Array.isArray(doc.mute) ? [...(doc.mute as unknown[])] : [];
  while (mute.length < FADER_COUNT) mute.push(false);
  mute[faderIndex] = true;
  doc.mute = mute;

  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, stringify(doc), "utf8");
    renameSync(temp, file);
  } catch (err) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // niente da pulire
    }
    log?.(`Scrittura dello statefile non riuscita (${file}): ${(err as Error).message}`);
    return "error";
  }
  return "written";
}
