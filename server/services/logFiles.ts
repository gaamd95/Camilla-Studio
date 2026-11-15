import { closeSync, existsSync, fstatSync, openSync, readSync, renameSync, rmSync, statSync } from "node:fs";

/**
 * Rotazione semplice: se il file supera maxBytes diventa file.1 (e .1 → .2, …),
 * tenendo al massimo `keep` file vecchi. Va chiamata prima di aprire il file in scrittura.
 */
export function rotateIfLarge(file: string, maxBytes = 1024 * 1024, keep = 3): boolean {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return false;
  }
  if (size < maxBytes) return false;
  try {
    rmSync(`${file}.${keep}`, { force: true });
    for (let i = keep - 1; i >= 1; i--) {
      if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
    }
    renameSync(file, `${file}.1`);
    return true;
  } catch {
    // file in uso da un altro processo: si continua ad accodare
    return false;
  }
}

export interface LogTail {
  exists: boolean;
  size: number;
  /** true se il testo è solo la coda del file. */
  truncated: boolean;
  text: string;
}

/** Ultime righe di un file di log, leggendo al massimo maxBytes dalla fine. */
export function tailFile(file: string, maxLines = 300, maxBytes = 256 * 1024): LogTail {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return { exists: false, size: 0, truncated: false, text: "" };
  }
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    let lines = buffer.toString("utf8").split(/\r?\n/);
    let truncated = length < size;
    // la prima riga può essere tagliata a metà
    if (truncated) lines = lines.slice(1);
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length > maxLines) {
      lines = lines.slice(-maxLines);
      truncated = true;
    }
    return { exists: true, size, truncated, text: lines.join("\n") };
  } finally {
    closeSync(fd);
  }
}
