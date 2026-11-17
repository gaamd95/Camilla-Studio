// Camilla Studio - lettore del volume di sistema su Linux (PulseAudio / PipeWire, tramite pactl).
// Stesso protocollo di volumeReader.ps1 (Windows), avviato da server/services/volumeSync.ts:
//   stdout: una riga JSON a ogni cambio di volume, mute o uscita predefinita
//     {"scalar":0.42,"muted":false,"device":"alsa_output.pci-0000_00_1f.3.analog-stereo"}
//     {"scalar":null,"muted":null,"device":null,"error":"no_device"}
//   e ripete l'ultimo stato ogni 5 secondi (segnale di vita);
//   stdin: {"set":0.42} (scalare 0..1) e {"mute":true}, solo con la sincronizzazione bidirezionale.
// Termina quando stdin si chiude (il server non c'è più) o se `pactl subscribe` si ferma
// (il server lo riavvia).
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { isVolumeEvent, pactlCommand, pactlEnv, parseSinkMute, parseSinkVolume, rawVolumeArg } from "./pulseVolume.ts";

const HEARTBEAT_MS = 5000;
const DEBOUNCE_MS = 40;
const SINK = "@DEFAULT_SINK@";

const { file, prefix } = pactlCommand();
const env = pactlEnv();

function pactl(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, [...prefix, ...args], { env, timeout: 5000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

let last = "";
function emit(line: string): void {
  last = line;
  process.stdout.write(line + "\n");
}

async function read(): Promise<void> {
  try {
    const device = (await pactl(["get-default-sink"])).trim();
    if (!device || device === "@DEFAULT_SINK@") {
      emit(JSON.stringify({ scalar: null, muted: null, device: null, error: "no_device" }));
      return;
    }
    const [volumeText, muteText] = await Promise.all([pactl(["get-sink-volume", SINK]), pactl(["get-sink-mute", SINK])]);
    const scalar = parseSinkVolume(volumeText);
    const muted = parseSinkMute(muteText);
    if (scalar === null) {
      emit(JSON.stringify({ scalar: null, muted: null, device, error: "no_device" }));
      return;
    }
    const line = JSON.stringify({ scalar: Math.round(scalar * 10000) / 10000, muted: muted ?? false, device });
    if (line !== last) emit(line);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") {
      emit(JSON.stringify({ scalar: null, muted: null, device: null, error: "pactl_missing" }));
      process.exit(2);
    }
    // es. "Connection failure: Connection refused": nessun server audio per questo utente
    const detail = (e.message ?? String(err)).split("\n").filter(Boolean).pop() ?? "errore";
    emit(JSON.stringify({ scalar: null, muted: null, device: null, error: `pactl: ${detail.trim()}` }));
  }
}

// letture coalescenti: una raffica di eventi produce una sola lettura
let timer: NodeJS.Timeout | null = null;
let reading = false;
let again = false;
function schedule(): void {
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    await read();
    reading = false;
    if (again) {
      again = false;
      schedule();
    }
  }, DEBOUNCE_MS);
}

const sub = spawn(file, [...prefix, "subscribe"], { env, stdio: ["ignore", "pipe", "pipe"] });
sub.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "ENOENT") emit(JSON.stringify({ scalar: null, muted: null, device: null, error: "pactl_missing" }));
  process.exit(2);
});
sub.on("exit", (code) => {
  process.stderr.write(`pactl subscribe terminato (codice ${code})\n`);
  process.exit(1);
});
createInterface({ input: sub.stdout }).on("line", (line) => {
  if (isVolumeEvent(line)) schedule();
});

// comandi dal server
createInterface({ input: process.stdin })
  .on("line", (line) => {
    let cmd: unknown;
    try {
      cmd = JSON.parse(line);
    } catch {
      return;
    }
    if (!cmd || typeof cmd !== "object") return;
    const c = cmd as Record<string, unknown>;
    if (typeof c.set === "number" && Number.isFinite(c.set)) {
      void pactl(["set-sink-volume", SINK, rawVolumeArg(c.set)]).catch(() => {});
    }
    if (typeof c.mute === "boolean") {
      void pactl(["set-sink-mute", SINK, c.mute ? "1" : "0"]).catch(() => {});
    }
  })
  .on("close", () => {
    sub.kill();
    process.exit(0);
  });

setInterval(() => {
  if (last) process.stdout.write(last + "\n");
}, HEARTBEAT_MS);

schedule();
