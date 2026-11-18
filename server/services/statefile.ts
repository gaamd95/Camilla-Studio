import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";

/** Numero di fader di CamillaDSP nello statefile: Main + 4 Aux. */
const FADER_COUNT = 5;

export type StatefileMuteResult = "written" | "created" | "invalid" | "error";

/** Volume iniziale (dB) dello statefile creato da Studio: basso, in attesa del volume di Windows. */
const DEFAULT_VOLUME = [-30, 0, 0, 0, 0];

export interface MuteOptions {
  /** config_path da scrivere se lo statefile non esiste ancora (ultimo argomento di camilladsp). */
  configPath?: string | null;
}

/**
 * Mette in mute un fader nello statefile di CamillaDSP, così al prossimo avvio il processo
 * nasce già muto. Scrittura atomica (file temporaneo + rename); gli altri campi restano.
 * Se il file manca ne crea uno minimo (tutti i fader muti, volume -30 dB sul Main): senza di
 * esso CamillaDSP partirebbe al volume predefinito, non muto.
 * Non lancia mai: se il file non è leggibile restituisce il motivo e non tocca nulla.
 */
export function muteInStatefile(
  file: string,
  faderIndex = 0,
  log?: (message: string) => void,
  options: MuteOptions = {},
): StatefileMuteResult {
  const missing = !existsSync(file);
  let doc: Record<string, unknown> = {};
  if (missing) {
    doc = {
      ...(options.configPath ? { config_path: options.configPath } : {}),
      mute: Array.from({ length: FADER_COUNT }, () => true),
      volume: [...DEFAULT_VOLUME],
    };
    log?.(`Statefile non trovato (${file}): ne creo uno minimo con tutti i fader in mute`);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
    } catch {
      // l'errore vero esce alla scrittura
    }
  }
  if (!missing) {
  try {
    const parsed: unknown = parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("non è una mappa");
    doc = parsed as Record<string, unknown>;
  } catch (err) {
    log?.(`Statefile illeggibile (${file}): ${(err as Error).message}`);
    return "invalid";
  }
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
  return missing ? "created" : "written";
}

/**
 * config_path scritto nello statefile di CamillaDSP. undefined se il file manca o non si legge,
 * null se il file c'è ma non indica una config.
 */
export function readStatefileConfigPath(file: string): string | null | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const parsed: unknown = parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const value = (parsed as Record<string, unknown>).config_path;
    return typeof value === "string" && value.trim() !== "" ? value : null;
  } catch {
    return undefined;
  }
}
