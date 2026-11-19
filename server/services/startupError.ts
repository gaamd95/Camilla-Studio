// Camilla Studio - motivo per cui il CamillaDSP gestito si è chiuso, letto dal suo log.
//
// Il server manda solo un codice (kind) e la riga originale: il testo per l'utente lo
// sceglie l'interfaccia nella sua lingua.

import { tailFile } from "./logFiles.ts";

export type StartupErrorKind =
  /** Dispositivo di cattura o riproduzione assente o non apribile (driver ASIO, WASAPI, ALSA, CoreAudio…). */
  | "device"
  /** Il dispositivo c'è ma non accetta formato, frequenza di campionamento o numero di canali della config. */
  | "device_format"
  /** File dei coefficienti di un filtro Conv mancante o illeggibile. */
  | "coeff_file"
  /** File di config indicato non trovato o illeggibile. */
  | "config_missing"
  /** Config non valida (errore di sintassi o di validazione). */
  | "config_invalid"
  /** Porta del websocket già occupata da un altro programma. */
  | "port_in_use"
  /** Chiuso con un errore non riconosciuto: si mostra la riga così com'è. */
  | "unknown";

export interface StartupError {
  kind: StartupErrorKind;
  /** Riga del log da cui viene il riconoscimento (senza spazi ai lati). */
  detail: string;
  /** Solo per kind "device": lato del dispositivo, se si capisce dal messaggio. */
  side?: "capture" | "playback";
  /** Nome del dispositivo o del driver, se il messaggio lo riporta tra virgolette. */
  device?: string;
  /** Solo per kind "device": dispositivi che CamillaDSP dice di avere trovato (es. i driver ASIO installati). */
  available?: string[];
  /** Percorso del file (coefficienti o config), se il messaggio lo riporta. */
  file?: string;
  /** Quando è stato rilevato (ms). */
  at?: number;
}

/** Riga che Studio scrive nel log prima di ogni avvio (vedi CamillaProcess.spawnNow). */
export const START_MARKER = /^=====\s.*Camilla Studio avvia/;

/** Righe del log dopo l'ultimo avvio di Studio (tutte, se il segnaposto non c'è). */
export function linesSinceLastStart(text: string): string[] {
  const lines = text.split(/\r?\n/);
  let start = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (START_MARKER.test(lines[i])) {
      start = i + 1;
      break;
    }
  }
  return lines
    .slice(start)
    .map((l) => l.replace(ANSI, "").trim())
    .filter((l) => l !== "");
}

/** Codici colore ANSI: CamillaDSP colora "ERROR" anche quando scrive su file. */
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/** Riga con il motivo preciso di una config non valida (CamillaDSP la scrive dopo "Invalid config file!"). */
const CONFIG_REASON = /missing field|unknown field|unknown variant|invalid type|invalid value|duplicate field|at line \d+ column \d+/i;

const quoted = (line: string, after?: RegExp): string | undefined => {
  const source = after ? line.slice((after.exec(line)?.index ?? 0)) : line;
  const m = /'([^']+)'|"([^"]+)"|`([^`]+)`/.exec(source);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
};

/**
 * Elenco `Available devices: ["A", "B"]` che CamillaDSP aggiunge quando un driver ASIO non si carica.
 * Si scartano i nomi che CamillaDSP stesso accorcia con "..." (inutilizzabili così come sono).
 */
export function availableDevices(line: string): string[] | undefined {
  const m = /available devices:\s*\[([^\]]*)\]/i.exec(line);
  if (!m) return undefined;
  const names = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)]
    .map((x) => x[1].replace(/\\(.)/g, "$1").trim())
    .filter((n) => n !== "" && !n.endsWith("..."));
  return names.length > 0 ? [...new Set(names)] : undefined;
}

const sideOf = (line: string): "capture" | "playback" | undefined =>
  /playback/i.test(line) ? "playback" : /capture/i.test(line) ? "capture" : undefined;

interface Rule {
  kind: Exclude<StartupErrorKind, "unknown">;
  test: RegExp;
  extract?: (line: string) => Partial<StartupError>;
}

const RULES: Rule[] = [
  {
    kind: "port_in_use",
    test: /address already in use|address in use|only one usage of each socket address|os error (98|48|10048)\b/i,
  },
  {
    kind: "coeff_file",
    test: /coefficient file|coeff(icient)?s? .*(not found|no such file|cannot find)|conv\b.*(no such file|not found|cannot find the file)/i,
    extract: (line) => ({ file: quoted(line, /coefficient|file/i) }),
  },
  {
    kind: "config_missing",
    test: /(could not|unable to|failed to|cannot) (open|read|find|load) (the )?config(uration)? file|config(uration)? file .*(not found|no such file|cannot find|does not exist)/i,
    extract: (line) => ({ file: quoted(line, /config/i) }),
  },
  {
    kind: "config_invalid",
    test: /invalid config|config(uration)? (file )?(error|is invalid|validation)|could not parse|parse error|yaml error|missing field|unknown field|unknown variant|invalid type|invalid value|duplicate field/i,
  },
  {
    kind: "device_format",
    test: /(doesn't|does not|don't|cannot|can't) support (the )?(requested |given )?(sample )?(format|rate|samplerate|sample rate|channels|number of channels)|unsupported (sample )?(format|rate|samplerate|sample rate)|(format|sample ?rate) (is )?not supported/i,
    extract: (line) => ({ side: sideOf(line), device: quoted(line, /device|driver/i) }),
  },
  {
    kind: "device",
    test: new RegExp(
      [
        "(asio|wasapi|alsa|coreaudio|core audio|pulse|pulseaudio|jack|bluez)\\b.*(error|failed|not found|unable|could not|cannot|no such)",
        "(capture|playback) (device )?(open |opening )?(error|failed)",
        "(could not|unable to|failed to|cannot) (find|open|load|get|initiali[sz]e)\\b.*(device|driver)",
        "(device|driver)\\b.*(not found|not available|unavailable|no such|does not exist|could not be opened|busy)",
        "no (capture|playback|audio)? ?device",
        "snd_pcm_open",
      ].join("|"),
      "i",
    ),
    extract: (line) => ({
      side: sideOf(line),
      device: quoted(line, /device|driver/i) ?? quoted(line),
      available: availableDevices(line),
    }),
  },
];

const ERROR_LINE = /\b(error|failed|panicked|fatal)\b/i;

/**
 * Riconosce l'errore nelle righe del log di un avvio. Si cercano prima le cause più specifiche
 * (porta, coefficienti, config), poi i dispositivi; se nessuna regola vale e c'è una riga di errore
 * si restituisce "unknown" con quella riga. null se il log non contiene errori.
 */
export function parseStartupError(lines: string[]): StartupError | null {
  const candidates = lines.filter((l) => !START_MARKER.test(l));
  for (const rule of RULES) {
    let line = candidates.find((l) => rule.test.test(l));
    if (line && rule.kind === "config_invalid" && !CONFIG_REASON.test(line)) {
      // "Invalid config file!" da solo non dice niente: si mostra anche la riga col motivo.
      const reason = candidates.find((l) => CONFIG_REASON.test(l));
      if (reason) line = `${line} ${reason}`;
    }
    if (line) {
      const extra = rule.extract?.(line) ?? {};
      const out: StartupError = { kind: rule.kind, detail: line };
      for (const [k, v] of Object.entries(extra)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
      return out;
    }
  }
  const last = [...candidates].reverse().find((l) => ERROR_LINE.test(l));
  return last ? { kind: "unknown", detail: last } : null;
}

/** Errore dell'ultimo avvio letto dal file di log (al massimo 64 kB dalla fine). */
export function startupErrorFromLog(file: string): StartupError | null {
  const tail = tailFile(file, 400, 64 * 1024);
  if (!tail.exists) return null;
  return parseStartupError(linesSinceLastStart(tail.text));
}
