import { execFileSync } from "node:child_process";
import { readlinkSync } from "node:fs";
import path from "node:path";

/**
 * Nome dell'eseguibile del processo `pid` (es. "camilladsp.exe", "node"), null se non esiste o
 * non si riesce a determinarlo.
 * - Windows: `tasklist`
 * - Linux: il link /proc/<pid>/exe. Non si usa `ps -o comm=`, che su Linux è il nome del thread
 *   principale: un processo può cambiarlo (Node, per esempio, lo rinomina).
 * - macOS e altri: `ps -o comm=` (percorso completo dell'eseguibile), ridotto al nome del file
 */
export function processImageName(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === "win32") {
      const root = process.env.SystemRoot ?? "C:/Windows";
      const out = execFileSync(path.join(root, "System32", "tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5000,
      });
      const m = /^"([^"]+)","(\d+)"/m.exec(out);
      return m && Number(m[2]) === pid ? m[1] : null;
    }
    if (process.platform === "linux") {
      try {
        return imageFromPath(readlinkSync(`/proc/${pid}/exe`));
      } catch (err) {
        // ENOENT: il processo non esiste; per gli altri errori (es. permessi) si prova con ps
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      }
    }
    const out = execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8", timeout: 5000 });
    return imageFromPath(out);
  } catch {
    return null;
  }
}

/** "/usr/bin/node" → "node"; toglie il suffisso " (deleted)" che Linux aggiunge agli eseguibili rimpiazzati. */
export function imageFromPath(raw: string): string | null {
  const trimmed = raw.trim().replace(/ \(deleted\)$/, "");
  if (!trimmed) return null;
  return path.posix.basename(trimmed.replace(/\\/g, "/")) || null;
}
