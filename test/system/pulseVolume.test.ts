import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  PA_VOLUME_NORM,
  hasPactl,
  isVolumeEvent,
  pactlCommand,
  pactlEnv,
  parseSinkMute,
  parseSinkVolume,
  rawVolumeArg,
} from "../../server/services/pulseVolume.ts";
import { parseReading } from "../../server/services/volumeSync.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fakePactl.mjs");
const READER = path.join(HERE, "..", "..", "server", "services", "volumeReaderPulse.ts");

describe("uscita di pactl", () => {
  it("volume: canale più alto, limitato al 100%", () => {
    expect(
      parseSinkVolume(
        "Volume: front-left: 42597 /  65% / -11.23 dB,   front-right: 39321 /  60% / -13.31 dB\n        balance -0.08\n",
      ),
    ).toBeCloseTo(42597 / PA_VOLUME_NORM, 6);
    expect(parseSinkVolume("Volume: mono: 65536 / 100% / 0.00 dB")).toBe(1);
    expect(parseSinkVolume("Volume: front-left: 98304 / 150% / 10.57 dB,   front-right: 98304 / 150% / 10.57 dB")).toBe(1);
    expect(parseSinkVolume("Volume: front-left: 0 /   0% / -inf dB,   front-right: 0 /   0% / -inf dB")).toBe(0);
    expect(parseSinkVolume("Failed to get sink information: No such entity")).toBeNull();
  });

  it("mute", () => {
    expect(parseSinkMute("Mute: yes\n")).toBe(true);
    expect(parseSinkMute("Mute: no")).toBe(false);
    expect(parseSinkMute("Connection failure")).toBeNull();
  });

  it("eventi: solo uscite e server", () => {
    expect(isVolumeEvent("Event 'change' on sink #56")).toBe(true);
    expect(isVolumeEvent("Event 'change' on server #-1")).toBe(true);
    expect(isVolumeEvent("Event 'remove' on sink #56")).toBe(true);
    expect(isVolumeEvent("Event 'change' on sink-input #12")).toBe(false);
    expect(isVolumeEvent("Event 'change' on source #3")).toBe(false);
    expect(isVolumeEvent("Event 'new' on client #7")).toBe(false);
  });

  it("volume da impostare in unità grezze", () => {
    expect(rawVolumeArg(1)).toBe("65536");
    expect(rawVolumeArg(0.5)).toBe("32768");
    expect(rawVolumeArg(-1)).toBe("0");
    expect(rawVolumeArg(2)).toBe("65536");
  });

  it("pactl in inglese e sostituibile nei test", () => {
    expect(pactlEnv({ LANG: "it_IT.UTF-8" })).toMatchObject({ LC_ALL: "C", LANG: "C" });
    expect(pactlCommand({})).toEqual({ file: "pactl", prefix: [] });
    expect(pactlCommand({ STUDIO_PACTL: "/opt/fake.mjs" })).toEqual({ file: process.execPath, prefix: ["/opt/fake.mjs"] });
    expect(hasPactl({ STUDIO_PACTL: FAKE })).toBe(true);
    expect(hasPactl({ STUDIO_PACTL: path.join(HERE, "non-esiste") })).toBe(false);
  });
});

describe("lettore Linux (volumeReaderPulse.ts) con un finto pactl", () => {
  let dir: string;
  let reader: ChildProcess | null = null;
  afterEach(() => {
    reader?.kill();
    reader = null;
    rmSync(dir, { recursive: true, force: true });
  });

  function startReader(state: object) {
    dir = mkdtempSync(path.join(tmpdir(), "studio-pactl-"));
    const stateFile = path.join(dir, "state.json");
    writeFileSync(stateFile, JSON.stringify({ v: 0, ...state }));
    const child = spawn(process.execPath, [READER], {
      env: { ...process.env, STUDIO_PACTL: FAKE, FAKE_PACTL_STATE: stateFile },
      stdio: ["pipe", "pipe", "pipe"],
    });
    reader = child;
    const lines: string[] = [];
    createInterface({ input: child.stdout! }).on("line", (l) => lines.push(l));
    const next = async (pred: (r: NonNullable<ReturnType<typeof parseReading>>) => boolean) => {
      const end = Date.now() + 10_000;
      while (Date.now() < end) {
        for (const l of lines.splice(0)) {
          const r = parseReading(l);
          if (r && pred(r)) return r;
        }
        await new Promise((res) => setTimeout(res, 20));
      }
      throw new Error("nessuna lettura in tempo");
    };
    const edit = (patch: object) => {
      // come nel finto pactl: file temporaneo + rename, mai un file scritto a metà
      const s = JSON.parse(readFileSync(stateFile, "utf8"));
      writeFileSync(`${stateFile}.test.tmp`, JSON.stringify({ ...s, ...patch, v: s.v + 1 }));
      renameSync(`${stateFile}.test.tmp`, stateFile);
    };
    return { child, next, edit, stateFile };
  }

  it("legge, segue i cambi, esegue set e mute, esce alla chiusura di stdin", async () => {
    const { child, next, edit, stateFile } = startReader({ sink: "alsa_output.usb-test", raw: 42598, muted: false });

    const first = await next(() => true);
    expect(first).toMatchObject({ muted: false, device: "alsa_output.usb-test" });
    expect(first.scalar).toBeCloseTo(0.65, 3);

    // l'utente cambia il volume dal desktop
    edit({ raw: 16384 });
    expect((await next((r) => r.scalar !== null && r.scalar < 0.3)).scalar).toBeCloseTo(0.25, 3);

    // sincronizzazione bidirezionale: comandi dal server
    child.stdin!.write(JSON.stringify({ set: 0.5 }) + "\n");
    expect((await next((r) => r.scalar === 0.5)).muted).toBe(false);
    expect(JSON.parse(readFileSync(stateFile, "utf8")).raw).toBe(32768);
    child.stdin!.write(JSON.stringify({ mute: true }) + "\n");
    expect((await next((r) => r.muted === true)).scalar).toBe(0.5);

    const exit = new Promise<number | null>((res) => child.on("exit", (code) => res(code)));
    child.stdin!.end();
    expect(await exit).toBe(0);
    reader = null;
  }, 20_000);

  it("nessuna uscita predefinita: errore no_device", async () => {
    const { next } = startReader({ sink: "", raw: 0, muted: false });
    expect((await next(() => true)).error).toBe("no_device");
  }, 20_000);
});
