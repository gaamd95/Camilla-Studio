// Studio "finto" per il test leaveRunning: avvia il finto CamillaDSP con il gestore vero,
// aspetta che risponda, poi si chiude chiedendo di lasciarlo acceso (come "Esci (lascia acceso
// CamillaDSP)") ed esce. Uso: node leaveRunningHost.ts <porta> <file di log> <dummy.mjs>
import { CamillaProcess } from "../../server/services/camillaProcess.ts";

const [port, logFile, dummy] = process.argv.slice(2);
const proc = new CamillaProcess({
  settings: { manage: true, exe: process.execPath, args: [dummy, port] },
  camillaUrl: `ws://127.0.0.1:${port}`,
  logFile,
});
await proc.init();
await proc.start();
for (let i = 0; i < 100; i++) {
  const s = await proc.status();
  if (s.state === "managed" && s.pid) {
    console.log(`pid ${s.pid}`);
    break;
  }
  await new Promise((r) => setTimeout(r, 100));
}
await proc.shutdown(false);
process.exit(0);
