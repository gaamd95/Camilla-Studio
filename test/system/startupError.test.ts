import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CamillaProcess } from "../../server/services/camillaProcess.ts";
import { availableDevices, linesSinceLastStart, parseStartupError, startupErrorFromLog } from "../../server/services/startupError.ts";
import type { StartupErrorKind } from "../../server/services/startupError.ts";
import { freePort, waitFor } from "./helpers.ts";

const TS = "2026-01-01 10:00:00.000000 ERROR [src/bin.rs:123]";

// riga del log -> tipo di errore atteso (e campi estratti)
const CASES: Array<{ line: string; kind: StartupErrorKind; side?: string; device?: string; file?: string }> = [
  {
    line: `${TS} ASIO playback open error: Failed to load ASIO driver 'Example USB ASIO': ASIOInit failed (error code -1000)`,
    kind: "device",
    side: "playback",
    device: "Example USB ASIO",
  },
  {
    line: `${TS} Capture error: Could not find capture device "Line In (Example Audio)"`,
    kind: "device",
    side: "capture",
    device: "Line In (Example Audio)",
  },
  {
    line: `${TS} Playback error: WASAPI device "Speakers (Example)" not found`,
    kind: "device",
    side: "playback",
    device: "Speakers (Example)",
  },
  {
    line: `${TS} Capture error: ALSA function 'snd_pcm_open' failed with error 'ENOENT: No such file or directory'`,
    kind: "device",
    side: "capture",
  },
  {
    line: `${TS} Playback error: CoreAudio: could not find device 'Example Output'`,
    kind: "device",
    side: "playback",
    device: "Example Output",
  },
  { line: `${TS} Unable to open playback device: device busy`, kind: "device", side: "playback" },
  {
    line: `${TS} Invalid config file! Could not open coefficient file 'C:/camilla/coeffs/room.wav'. Reason: No such file or directory`,
    kind: "coeff_file",
    file: "C:/camilla/coeffs/room.wav",
  },
  {
    line: `${TS} Could not open config file '/home/user/camilladsp/configs/example.yml'. Reason: No such file or directory (os error 2)`,
    kind: "config_missing",
    file: "/home/user/camilladsp/configs/example.yml",
  },
  { line: `${TS} Invalid config file! missing field \`channels\` at line 12 column 5`, kind: "config_invalid" },
  { line: `${TS} Invalid config file! devices.capture: unknown variant \`Wasappi\``, kind: "config_invalid" },
  { line: `${TS} Config file error: invalid type: string "abc", expected f64`, kind: "config_invalid" },
  { line: `${TS} Failed to start websocket server: Address already in use (os error 98)`, kind: "port_in_use" },
  {
    line: `${TS} Websocket server error: Only one usage of each socket address (protocol/network address/port) is normally permitted. (os error 10048)`,
    kind: "port_in_use",
  },
  { line: `${TS} thread 'main' panicked at something unexpected`, kind: "unknown" },
];

describe("parseStartupError", () => {
  for (const c of CASES) {
    it(`${c.kind}: ${c.line.slice(TS.length + 1, TS.length + 60)}`, () => {
      const found = parseStartupError([c.line]);
      expect(found?.kind).toBe(c.kind);
      expect(found?.detail).toBe(c.line);
      if (c.side) expect(found?.side).toBe(c.side);
      if (c.device) expect(found?.device).toBe(c.device);
      if (c.file) expect(found?.file).toBe(c.file);
    });
  }

  it("niente errori: null", () => {
    expect(parseStartupError(["2026-01-01 INFO Starting", "2026-01-01 INFO Running"])).toBeNull();
    expect(parseStartupError([])).toBeNull();
  });

  it("vale solo l'ultimo avvio di Studio", () => {
    const text = [
      "===== 2026-01-01T09:00:00Z Camilla Studio avvia: camilladsp -p 1234",
      `${TS} Failed to start websocket server: Address already in use (os error 98)`,
      "===== 2026-01-01T10:00:00Z Camilla Studio avvia: camilladsp -p 1234",
      "INFO Starting",
      `${TS} ASIO playback open error: Failed to load ASIO driver 'Example USB ASIO': ASIOInit failed`,
    ].join("\n");
    const lines = linesSinceLastStart(text);
    expect(lines).toHaveLength(2);
    expect(parseStartupError(lines)?.kind).toBe("device");
  });
});

describe("dispositivi dal log", () => {
  const ASIO =
    "2026-11-19 22:50:52.293620 ERROR [camillalib::asio_backend::device] <src\asio_backend\device.rs:1338> ASIO playback open error: " +
    "Failed to load ASIO driver 'Example USB ASIO': Failed to load ASIO driver 'Example USB ASIO' Available devices: " +
    '["Audient USB Audio ASIO Driver", "UMC ASIO Driver", "Voicemeeter Potato Insert Vi...", "UMC ASIO Driver"]. No driver matching the provided name was found.';

  it("driver ASIO mancante: elenco dei driver installati, senza i nomi accorciati e senza doppioni", () => {
    const found = parseStartupError([ASIO]);
    expect(found?.kind).toBe("device");
    expect(found?.side).toBe("playback");
    expect(found?.device).toBe("Example USB ASIO");
    expect(found?.available).toEqual(["Audient USB Audio ASIO Driver", "UMC ASIO Driver"]);
  });

  it("availableDevices: niente elenco o elenco vuoto -> undefined", () => {
    expect(availableDevices("ASIO playback open error: ASIOInit failed")).toBeUndefined();
    expect(availableDevices("Available devices: []")).toBeUndefined();
    expect(availableDevices('Available devices: ["A \\"B\\""]')).toEqual(['A "B"']);
  });

  it("dispositivo presente ma formato non supportato: device_format, non device", () => {
    const line =
      "2026-11-19 22:50:21.893994 ERROR [camillalib::wasapi_backend::device] <src\wasapi_backend\device.rs:1227> " +
      "Failed to open capture device, error: Device doesn't support format:";
    const found = parseStartupError([line]);
    expect(found?.kind).toBe("device_format");
    expect(found?.side).toBe("capture");
  });
});

describe("startupErrorFromLog", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-se-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("legge il file di log (o null se manca)", () => {
    const file = path.join(dir, "camilladsp.log");
    expect(startupErrorFromLog(file)).toBeNull();
    writeFileSync(file, `===== x Camilla Studio avvia: a\n${TS} Invalid config file! missing field \`devices\`\n`);
    expect(startupErrorFromLog(file)?.kind).toBe("config_invalid");
  });

  it("log reale di CamillaDSP 4.1.3: niente codici colore, motivo dalla riga dopo", () => {
    const file = path.join(dir, "camilladsp.log");
    writeFileSync(
      file,
      [
        "===== x Camilla Studio avvia: a",
        "2026-11-19 22:48:51.638624 INFO [camilladsp] <src\\bin.rs:847> CamillaDSP version 4.1.3 (05e9cfc)",
        "2026-11-19 22:48:51.639743 \x1b[38;5;196mERROR\x1b[0m [camilladsp] <src\\bin.rs:1010> Invalid config file!",
        "devices: unknown variant `S32`, expected one of `S16_LE`, `S32_LE` at line 2 column 3",
        "",
      ].join("\n"),
    );
    const found = startupErrorFromLog(file);
    expect(found?.kind).toBe("config_invalid");
    expect(found?.detail).not.toContain("\x1b");
    expect(found?.detail).toBe(
      "2026-11-19 22:48:51.639743 ERROR [camilladsp] <src\\bin.rs:1010> Invalid config file! " +
        "devices: unknown variant `S32`, expected one of `S16_LE`, `S32_LE` at line 2 column 3",
    );
  });
});

const DUMMY = path.join(path.dirname(fileURLToPath(import.meta.url)), "dummyCamilla.mjs");

describe("CamillaProcess: startup_error", () => {
  let dir: string;
  let proc: CamillaProcess | null = null;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-se-"));
  });
  afterEach(async () => {
    await proc?.shutdown(true);
    proc = null;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("un CamillaDSP che si chiude subito riporta il motivo letto dal log", async () => {
    const port = await freePort();
    const line = "ERROR Playback error: ASIO playback open error: Failed to load ASIO driver 'Example USB ASIO': ASIOInit failed";
    proc = new CamillaProcess({
      settings: { manage: true, exe: process.execPath, args: [DUMMY, String(port), "--fail-with", line] },
      camillaUrl: `ws://127.0.0.1:${port}`,
      logFile: path.join(dir, "data", "camilladsp.log"),
      timings: { backoffMinMs: 2000, backoffMaxMs: 4000, probeTimeoutMs: 500, probeCacheMs: 0, attachPollMs: 60 },
    });
    await proc.init();
    await waitFor(async () => (await proc!.status()).startup_error !== null, 8000);
    const status = await proc.status();
    expect(status.startup_error).toMatchObject({ kind: "device", side: "playback", device: "Example USB ASIO", detail: line });
    expect(status.state).toBe("waiting");
  });
});
