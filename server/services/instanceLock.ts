import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { processImageName } from "./procUtil.ts";

export class InstanceLockError extends Error {
  readonly pid: number | null;
  constructor(message: string, pid: number | null) {
    super(message);
    this.pid = pid;
  }
}

export interface InstanceLock {
  release(): void;
}

/** Un PID è "una istanza di Studio" se vive ed è un processo node (i PID di Windows si riusano). */
export function isStudioPidAlive(pid: number): boolean {
  const image = processImageName(pid);
  return image !== null && /^node(\.exe)?$/i.test(image);
}

/**
 * Lock esclusivo (data/studio.lock, con il PID): impedisce a due Studio di pilotare lo stesso
 * CamillaDSP. Un lock con PID non più vivo (Studio ucciso di forza) è considerato scaduto.
 */
export function acquireInstanceLock(
  file: string,
  isAlive: (pid: number) => boolean = isStudioPidAlive,
  pid = process.pid,
): InstanceLock {
  mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(file, String(pid), { flag: "wx" });
      return {
        release() {
          try {
            if (Number.parseInt(readFileSync(file, "utf8"), 10) === pid) rmSync(file, { force: true });
          } catch {
            // già rimosso
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    let owner: number | null = null;
    try {
      const n = Number.parseInt(readFileSync(file, "utf8"), 10);
      owner = Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      // sparito nel frattempo: si riprova
      continue;
    }
    if (owner !== null && owner !== pid && isAlive(owner)) {
      throw new InstanceLockError(`Camilla Studio è già avviato (PID ${owner})`, owner);
    }
    rmSync(file, { force: true }); // lock scaduto
  }
  throw new InstanceLockError("Impossibile ottenere il lock di istanza", null);
}
