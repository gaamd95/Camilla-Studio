#!/usr/bin/env node
// Camilla Studio - finto CamillaDSP per provare l'interfaccia senza audio.
//
// Uso:  node scripts/demo-camilla.mjs [-p 1234] [-a 127.0.0.1] [-s statefile.yml] [config.yml]
//
// Parla il protocollo websocket di CamillaDSP 4.x quanto basta a Studio: tiene la config in
// memoria e applica SetConfigJson, SetConfigValue (puntatore JSON) e Reload/SetConfigFilePath
// (rilegge il file); volume, mute e fader; livelli e carico simulati. Non apre nessun
// dispositivo audio. La config attiva è quella dell'argomento, altrimenti config_path dello
// statefile. Studio (camilladsp.manage: false) va puntato con camilla_port alla stessa porta.
import { readFileSync } from "node:fs";
import path from "node:path";
import { WebSocketServer } from "ws";
import YAML from "yaml";

// ---------- argomenti (come camilladsp) ----------

const argv = process.argv.slice(2);
let port = 1234;
let address = "127.0.0.1";
let statefile = null;
let configPath = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "-p" || a === "--port") port = Number(argv[++i]);
  else if (a === "-a" || a === "--address") address = argv[++i];
  else if (a === "-s" || a === "--statefile") statefile = argv[++i];
  else if (a.startsWith("-")) {
    // altre opzioni di camilladsp (-w, -v, -o ...): ignorate; quelle con valore lo hanno subito dopo
    if (["-o", "--logfile", "-l", "--loglevel", "-g", "--gain", "-r", "--samplerate"].includes(a)) i++;
  } else configPath = a;
}

function readState() {
  if (!statefile) return {};
  try {
    return YAML.parse(readFileSync(statefile, "utf8")) ?? {};
  } catch {
    return {};
  }
}
if (!configPath) configPath = readState().config_path ?? null;

// ---------- stato ----------

const VERSION = "4.1.3";
let config = null;
let volume = [-30, 0, 0, 0, 0];
let mute = [true, false, false, false, false];
{
  const st = readState();
  if (Array.isArray(st.volume)) volume = volume.map((v, i) => (typeof st.volume[i] === "number" ? st.volume[i] : v));
  if (Array.isArray(st.mute)) mute = mute.map((m, i) => (typeof st.mute[i] === "boolean" ? st.mute[i] : m));
}
let clipped = 0;

function loadFile(file) {
  const text = readFileSync(file, "utf8");
  const parsed = YAML.parse(text);
  if (!parsed || typeof parsed !== "object" || !parsed.devices) throw new Error(`${file}: not a CamillaDSP config (no devices)`);
  return parsed;
}

if (configPath) {
  try {
    config = loadFile(configPath);
    console.log(`demo-camilla: config ${path.resolve(configPath)}`);
  } catch (err) {
    console.error(`demo-camilla: ${err.message}`);
    config = null;
  }
}

// ---------- puntatore JSON (RFC 6901) ----------

function setPointer(root, pointer, value) {
  if (!pointer.startsWith("/")) throw new Error("pointer must start with /");
  const parts = pointer
    .slice(1)
    .split("/")
    .map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"));
  let node = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = Array.isArray(node) ? Number(parts[i]) : parts[i];
    if (node === null || typeof node !== "object" || !(key in node)) throw new Error(`path not found: ${pointer}`);
    node = node[key];
  }
  const last = Array.isArray(node) ? Number(parts.at(-1)) : parts.at(-1);
  if (node === null || typeof node !== "object" || !(last in node)) throw new Error(`path not found: ${pointer}`);
  node[last] = value;
}

// ---------- valori simulati ----------

const channels = (side) => config?.devices?.[side]?.channels ?? 2;
const db = (base) => base + (Math.random() - 0.5) * 6;
const levels = () => {
  const cap = channels("capture");
  const play = channels("playback");
  const live = config !== null;
  const rms = (n, base) => Array.from({ length: n }, () => (live ? db(base) : -1000));
  return {
    capture_rms: rms(cap, -24),
    capture_peak: rms(cap, -14),
    playback_rms: rms(play, -27),
    playback_peak: rms(play, -17),
  };
};
const clampVol = (v) => Math.max(-150, Math.min(50, v));

// ---------- comandi ----------

const ok = (value = null) => ({ result: "Ok", value });
const fail = (value) => ({ result: "Error", value });

function handle(command, arg) {
  switch (command) {
    case "GetVersion":
      return ok(VERSION);
    case "GetState":
      return ok(config ? "Running" : "Inactive");
    case "GetStopReason":
      return ok("None");
    case "GetCaptureRate":
      return ok(config ? config.devices.samplerate : 0);
    case "GetRateAdjust":
      return ok(1.0);
    case "GetBufferLevel":
      return ok(config ? Math.round((config.devices.chunksize ?? 1024) * 1.5) : 0);
    case "GetProcessingLoad":
      return ok(config ? 3 + Math.random() * 2 : 0);
    case "GetResamplerLoad":
      return ok(0);
    case "GetClippedSamples":
      return ok(clipped);
    case "ResetClippedSamples":
      clipped = 0;
      return ok();
    case "GetSignalLevelsSinceLast":
    case "GetSignalLevels":
      return ok(levels());
    case "GetConfigJson":
      return ok(config ? JSON.stringify(config) : null);
    case "GetConfig":
      return ok(config ? YAML.stringify(config) : null);
    case "GetConfigFilePath":
      return ok(configPath ? path.resolve(configPath) : null);
    case "SetConfigFilePath":
      configPath = String(arg);
      return ok();
    case "Reload":
      if (!configPath) return fail("No config file path set");
      try {
        config = loadFile(configPath);
        return ok();
      } catch (err) {
        return { result: { ConfigReadError: err.message } };
      }
    case "SetConfigJson":
      try {
        const next = JSON.parse(String(arg));
        if (!next?.devices) return { result: { ConfigValidationError: "devices: missing field `devices`" } };
        config = next;
        return ok();
      } catch (err) {
        return { result: { ConfigReadError: err.message } };
      }
    case "SetConfigValue": {
      if (!config) return fail("No active config");
      const [pointer, value] = Array.isArray(arg) ? arg : [];
      const next = structuredClone(config);
      try {
        setPointer(next, String(pointer), value);
      } catch (err) {
        return { result: { InvalidRequestError: err.message } };
      }
      config = next;
      return ok();
    }
    case "GetChannelLabels": {
      // come CamillaDSP 4: le uscite prendono i nomi dalle etichette dell'ultimo mixer della pipeline
      const lastMixer = [...(config?.pipeline ?? [])].reverse().find((s) => s.type === "Mixer");
      return ok({
        capture: config?.devices?.capture?.labels ?? null,
        playback: (lastMixer && config?.mixers?.[lastMixer.name]?.labels) ?? null,
      });
    }
    case "GetSupportedDeviceTypes":
      return ok([
        ["Wasapi", "Asio", "File", "Stdout"],
        ["Wasapi", "Asio", "File", "Stdin", "SignalGenerator"],
      ]);
    case "GetAvailableCaptureDevices":
    case "GetAvailablePlaybackDevices":
      return ok([
        ["Demo Device 1", "Demo Device 1"],
        ["Demo Device 2", "Demo Device 2"],
      ]);
    case "GetVolume":
      return ok(volume[0]);
    case "SetVolume":
      volume[0] = clampVol(Number(arg));
      return ok();
    case "AdjustVolume": {
      const [delta, min = -150, max = 50] = Array.isArray(arg) ? arg : [arg];
      volume[0] = Math.max(min, Math.min(max, volume[0] + Number(delta)));
      return ok(volume[0]);
    }
    case "GetMute":
      return ok(mute[0]);
    case "SetMute":
      mute[0] = Boolean(arg);
      return ok();
    case "ToggleMute":
      mute[0] = !mute[0];
      return ok(mute[0]);
    case "GetFaders":
      return ok(volume.map((v, i) => ({ volume: v, mute: mute[i] })));
    case "GetFaderVolume":
      return ok([Number(arg), volume[Number(arg)]]);
    case "SetFaderVolume":
    case "SetFaderExternalVolume": {
      const [f, v] = arg;
      volume[f] = clampVol(Number(v));
      return ok();
    }
    case "AdjustFaderVolume": {
      const [f, delta] = arg;
      const d = Array.isArray(delta) ? delta[0] : delta;
      volume[f] = clampVol(volume[f] + Number(d));
      return ok([f, volume[f]]);
    }
    case "GetFaderMute":
      return ok([Number(arg), mute[Number(arg)]]);
    case "SetFaderMute": {
      const [f, m] = arg;
      mute[f] = Boolean(m);
      return ok();
    }
    case "ToggleFaderMute": {
      const f = Number(arg);
      mute[f] = !mute[f];
      return ok([f, mute[f]]);
    }
    case "Stop":
      config = null;
      return ok();
    default:
      return null;
  }
}

// ---------- server ----------

const server = new WebSocketServer({ host: address, port }, () => {
  console.log(`demo-camilla: CamillaDSP ${VERSION} (fake) on ws://${address}:${port}`);
});
server.on("connection", (socket) => {
  socket.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      socket.send(JSON.stringify({ Invalid: { error: "Invalid message" } }));
      return;
    }
    const command = typeof msg === "string" ? msg : Object.keys(msg ?? {})[0];
    const arg = typeof msg === "string" ? undefined : msg[command];
    if (command === "Exit") {
      socket.send(JSON.stringify({ Exit: ok() }));
      console.log("demo-camilla: Exit");
      setTimeout(() => process.exit(0), 20);
      return;
    }
    const reply = handle(command, arg);
    socket.send(JSON.stringify(reply ? { [command]: reply } : { Invalid: { error: `Invalid command: ${command}` } }));
  });
});
