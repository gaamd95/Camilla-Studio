import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Volume di sistema su macOS. Node non parla con CoreAudio: il lettore è un piccolo programma in C
 * (volumeReaderMac.c), compilato al primo uso in data/ con gli strumenti da riga di comando di Apple.
 * Il nome contiene l'impronta del sorgente: dopo un aggiornamento che lo cambia si ricompila da solo.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, "volumeReaderMac.c");
const DATA = path.join(HERE, "..", "..", "data");

export function macReaderPath(dir = DATA): string {
  return path.join(dir, `volume-reader-${createHash("sha256").update(readFileSync(SOURCE)).digest("hex").slice(0, 12)}`);
}

/** Il lettore c'è già, o si può compilare? (senza gli strumenti, `cc` aprirebbe solo la finestra che li propone) */
export function hasMacVolume(dir = DATA): boolean {
  if (existsSync(macReaderPath(dir))) return true;
  try {
    execFileSync("xcode-select", ["-p"], { stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/** Percorso del lettore, compilato se manca. */
export function buildMacReader(dir = DATA): string {
  const exe = macReaderPath(dir);
  if (existsSync(exe)) return exe;
  mkdirSync(dir, { recursive: true });
  const partial = `${exe}.${process.pid}`;
  execFileSync("cc", ["-O2", "-Wall", "-o", partial, SOURCE, "-framework", "CoreAudio", "-framework", "AudioToolbox", "-framework", "CoreFoundation"], {
    stdio: ["ignore", "ignore", "pipe"],
    timeout: 60_000,
  });
  renameSync(partial, exe);
  return exe;
}

export function spawnMacReader(): ChildProcess {
  return spawn(buildMacReader(), [], { stdio: ["pipe", "pipe", "pipe"] });
}
