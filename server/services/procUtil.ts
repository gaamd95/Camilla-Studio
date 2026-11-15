import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Nome dell'eseguibile del processo `pid` (es. "camilladsp.exe"), null se non esiste o non
 * si riesce a determinarlo. Su Windows usa `tasklist`, altrove `ps`.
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
    const out = execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8", timeout: 5000 });
    return out.trim() || null;
  } catch {
    return null;
  }
}
