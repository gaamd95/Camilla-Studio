// Camilla Studio - lettore del brano in riproduzione su Linux (MPRIS, tramite playerctl).
// Stesso protocollo di nowPlayingReader.ps1 (Windows), avviato da server/services/nowPlaying.ts:
//   stdout: {"art":{...}} quando cambia la copertina, poi una riga di stato quando cambia
//   (e ogni 5 secondi come segnale di vita); {"state":"none"} senza lettori attivi.
//   stdin: {"cmd":"play_pause"|"next"|"previous"} e {"cmd":"seek","position":42}.
// Termina quando stdin si chiude (il server non c'è più).
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { PLAYERCTL_FORMAT, imageType, parsePlayerctl, playerctlCommand } from "./mpris.ts";

const INTERVAL_MS = 700;
const HEARTBEAT_MS = 5000;
const MAX_ART_BYTES = 2 * 1024 * 1024;

const { file, prefix } = playerctlCommand();
const env = { ...process.env, LC_ALL: "C", LANG: "C" };

function playerctl(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, [...prefix, ...args], { env, timeout: 3000 }, (err, stdout) => {
      if (err) reject(Object.assign(err, { stdout }));
      else resolve(stdout);
    });
  });
}

let last = "";
let lastWrite = 0;
function emit(line: string, force = false): void {
  const now = Date.now();
  if (!force && line === last && now - lastWrite < HEARTBEAT_MS) return;
  last = line;
  lastWrite = now;
  process.stdout.write(line + "\n");
}

let artUrl: string | null = null;
let artId = 0;
let artLoaded = false;

async function loadArt(url: string): Promise<{ type: string; data: Buffer } | null> {
  if (url.startsWith("file://")) {
    const path = fileURLToPath(url);
    if ((await stat(path)).size > MAX_ART_BYTES) return null;
    return { type: imageType(path), data: await readFile(path) };
  }
  if (/^https?:\/\//.test(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length === 0 || data.length > MAX_ART_BYTES) return null;
    return { type: type.startsWith("image/") ? type : imageType(url), data };
  }
  return null;
}

async function read(): Promise<void> {
  let text: string;
  try {
    text = await playerctl(["metadata", "--format", PLAYERCTL_FORMAT]);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ENOENT") {
      emit(JSON.stringify({ state: "none", error: "playerctl_missing" }), true);
      process.exit(2);
    }
    // "No players found" o lettore senza metadati
    emit(JSON.stringify({ state: "none" }));
    return;
  }
  const track = parsePlayerctl(text);
  if (!track) {
    emit(JSON.stringify({ state: "none" }));
    return;
  }
  if (track.artUrl !== artUrl) {
    artUrl = track.artUrl;
    artLoaded = false;
    if (artUrl) {
      try {
        const art = await loadArt(artUrl);
        if (art) {
          artId++;
          artLoaded = true;
          emit(JSON.stringify({ art: { id: artId, type: art.type, data: art.data.toString("base64") } }), true);
        }
      } catch {
        // copertina non leggibile: si mostra il segnaposto
      }
    }
  }
  emit(
    JSON.stringify({
      state: track.state,
      app: track.player,
      title: track.title,
      artist: track.artist,
      album: track.album,
      position: track.position,
      duration: track.duration,
      updated: track.position === null ? null : Date.now(),
      art_id: artLoaded ? artId : null,
      // MPRIS ha CanGoNext ecc., ma playerctl non li espone nel formato: si assumono disponibili
      can: { play_pause: true, next: true, previous: true, seek: track.duration !== null },
    }),
  );
}

let busy = false;
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await read();
  } finally {
    busy = false;
  }
}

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
    const args =
      c.cmd === "play_pause"
        ? ["play-pause"]
        : c.cmd === "next"
          ? ["next"]
          : c.cmd === "previous"
            ? ["previous"]
            : c.cmd === "seek" && typeof c.position === "number" && c.position >= 0
              ? ["position", String(c.position)]
              : null;
    if (!args) return;
    void playerctl(args)
      .catch(() => {})
      .then(() => {
        last = "";
        return tick();
      });
  })
  .on("close", () => process.exit(0));

setInterval(() => void tick(), INTERVAL_MS);
void tick();
