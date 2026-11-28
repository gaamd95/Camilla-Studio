// Camilla Studio - riavvio dopo "Aggiorna ora".
//
// Un processo Node staccato aspetta che la Studio che si sta chiudendo esca (al massimo 30 s), poi la
// riavvia come l'avvio automatico, senza aprire il browser:
//   Windows        wscript start-studio-hidden.vbs /nobrowser (riapre anche l'icona vicino all'orologio)
//   Linux / macOS  sh start-studio.sh --background --no-browser
// Il codice sta qui e non in un file a parte perché parte dopo il passaggio alla nuova versione:
// non deve dipendere dai file che quella versione contiene.

import { spawn } from "node:child_process";

const SCRIPT = `
const { spawn } = require("node:child_process");
const path = require("node:path");
const [pid, root] = [Number(process.argv[1]), process.argv[2]];
const alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(500);
  await sleep(500);
  const child = process.platform === "win32"
    ? spawn("wscript.exe", [path.join(root, "start-studio-hidden.vbs"), "/nobrowser"], { cwd: root, detached: true, stdio: "ignore", windowsHide: true })
    : spawn("sh", [path.join(root, "start-studio.sh"), "--background", "--no-browser"], { cwd: root, detached: true, stdio: "ignore" });
  child.unref();
})();
`;

/** Lancia il processo che riavvierà Studio quando `pid` sarà uscito. */
export function spawnRelauncher(rootDir: string, pid = process.pid): void {
  const child = spawn(process.execPath, ["-e", SCRIPT, String(pid), rootDir], {
    cwd: rootDir,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}
