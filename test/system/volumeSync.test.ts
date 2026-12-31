import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StateStore } from "../../server/services/stateStore.ts";
import { buildMacReader, hasMacVolume } from "../../server/services/macVolume.ts";
import { DEFAULT_VOLUME_SYNC } from "../../server/services/systemSettings.ts";
import {
  SILENCE_DB,
  VolumeSync,
  VolumeSyncError,
  muteCommand,
  parseReading,
  scalarToDb,
  volumeCommand,
} from "../../server/services/volumeSync.ts";
import { startFakeCamilla, waitFor } from "./helpers.ts";
import type { FakeCamilla } from "./helpers.ts";

/** Finto lettore PowerShell: le righe si scrivono a mano con emitReading(). */
class FakeReader extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  killed = false;
  emitReading(scalar: number | null, muted: boolean | null = false, device = "dev-1") {
    this.stdout.write(`${JSON.stringify({ scalar, muted, device: scalar === null ? null : device })}\n`);
  }
  kill() {
    if (this.killed) return true;
    this.killed = true;
    setImmediate(() => this.emit("exit", null, "SIGTERM"));
    return true;
  }
  crash(code = 1) {
    this.emit("exit", code, null);
  }
}

const FAST = {
  restartMinMs: 20,
  restartMaxMs: 80,
  stableMs: 60_000,
  reconnectMinMs: 20,
  reconnectMaxMs: 80,
  watchMs: 120,
  silenceMs: 60_000,
};

describe("scalarToDb", () => {
  it("mappa in modo lineare come volume_sync.py", () => {
    expect(scalarToDb(1, -60, 0)).toBe(0);
    expect(scalarToDb(0.5, -60, 0)).toBe(-30);
    expect(scalarToDb(0.08, -60, 0)).toBe(-55.2);
    expect(scalarToDb(0.001, -60, 0)).toBe(-59.9);
  });
  it("a zero va in silenzio", () => {
    expect(scalarToDb(0, -60, 0)).toBe(SILENCE_DB);
    expect(scalarToDb(Number.NaN, -60, 0)).toBe(SILENCE_DB);
  });
  it("rispetta un range diverso, anche sopra 0 dB", () => {
    expect(scalarToDb(1, -50, 10)).toBe(10);
    expect(scalarToDb(0.25, -40, -10)).toBe(-32.5);
    expect(scalarToDb(1.7, -60, 0)).toBe(0);
  });
});

describe("comandi e letture", () => {
  it("Main usa SetVolume/SetMute, gli Aux i comandi per indice", () => {
    expect(volumeCommand("main", -12.5)).toEqual({ SetVolume: -12.5 });
    expect(muteCommand("main", true)).toEqual({ SetMute: true });
    expect(volumeCommand("aux2", -3)).toEqual({ SetFaderVolume: [2, -3] });
    expect(muteCommand("aux4", false)).toEqual({ SetFaderMute: [4, false] });
  });
  it("interpreta le righe del lettore e scarta il resto", () => {
    expect(parseReading('{"scalar":0.42,"muted":true,"device":"x"}\r')).toEqual({
      scalar: 0.42,
      muted: true,
      device: "x",
    });
    expect(parseReading('{"scalar":null,"muted":null,"device":null,"error":"no_device"}')).toEqual({
      scalar: null,
      muted: null,
      device: null,
      error: "no_device",
    });
    expect(parseReading("WARNING: qualcosa")).toBeNull();
    expect(parseReading("{rotto")).toBeNull();
  });
});

describe("VolumeSync", () => {
  let camilla: FakeCamilla;
  let dir: string;
  let readers: FakeReader[];
  let sync: VolumeSync | null;

  const make = (overrides: Partial<ConstructorParameters<typeof VolumeSync>[0]> = {}) => {
    sync = new VolumeSync({
      camillaUrl: camilla.url,
      settings: { ...DEFAULT_VOLUME_SYNC, enabled: true, mute_until_synced: false },
      state: new StateStore(dir),
      platform: "win32",
      spawnReader: () => {
        const reader = new FakeReader();
        readers.push(reader);
        return reader as unknown as ChildProcess;
      },
      timings: FAST,
      ...overrides,
    });
    return sync;
  };

  beforeEach(async () => {
    camilla = await startFakeCamilla();
    dir = mkdtempSync(path.join(tmpdir(), "camilla-studio-vs-"));
    readers = [];
    sync = null;
  });
  afterEach(async () => {
    sync?.stop();
    await camilla.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("invia volume e mute solo quando cambiano", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false);
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received).toEqual([{ SetVolume: -30 }, { SetMute: false }]);

    readers[0].emitReading(0.5, false); // segnale di vita: niente di nuovo
    readers[0].emitReading(0.5004, false); // stesso valore arrotondato a 0,1 dB
    readers[0].emitReading(0.5, true);
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received[2]).toEqual({ SetMute: true });

    readers[0].emitReading(0.75, true);
    await waitFor(() => camilla.received.length === 4);
    expect(camilla.received[3]).toEqual({ SetVolume: -15 });

    const status = s.status();
    expect(status.windows).toEqual({ scalar: 0.75, percent: 75, muted: true, device: "dev-1" });
    expect(status.db).toBe(-15);
    expect(status.last_sent).toMatchObject({ db: -15, muted: true });
    expect(status.error).toBeNull();
  });

  it("spento non avvia nulla e non invia nulla", async () => {
    const s = make({ settings: DEFAULT_VOLUME_SYNC });
    s.start();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(readers).toHaveLength(0);
    expect(camilla.connections).toBe(0);
    expect(s.status()).toMatchObject({ available: true, enabled: false, reader: "stopped" });
  });

  it("anteprima: legge il volume senza inviare, poi si spegne da sola", async () => {
    const s = make({ settings: DEFAULT_VOLUME_SYNC });
    s.start();
    s.watch();
    expect(readers).toHaveLength(1);
    readers[0].emitReading(0.2);
    await waitFor(() => s.status().db === -48);
    await waitFor(() => readers[0].killed);
    expect(camilla.connections).toBe(0);
    expect(camilla.received).toEqual([]);
  });

  it("accensione a caldo, cambio di range e salvataggio in state.json", async () => {
    const s = make({ settings: { ...DEFAULT_VOLUME_SYNC, mute_until_synced: false } });
    s.start();
    s.configure({ enabled: true });
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(1);
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received[0]).toEqual({ SetVolume: 0 });

    s.configure({ db_min: -50, db_max: -10 });
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received[2]).toEqual({ SetVolume: -10 });

    expect(JSON.parse(readFileSync(path.join(dir, "state.json"), "utf8"))).toEqual({
      volume_sync: { enabled: true, db_min: -50, db_max: -10 },
    });
    // un nuovo avvio riparte dallo stato salvato, non da studio.yml
    const again = new VolumeSync({
      camillaUrl: camilla.url,
      settings: DEFAULT_VOLUME_SYNC,
      state: new StateStore(dir),
      platform: "win32",
    });
    expect(again.status()).toMatchObject({ enabled: true, db_min: -50, db_max: -10 });

    s.configure({ enabled: false });
    await waitFor(() => readers[0].killed && !s.status().camilla_connected);
  });

  it("rifiuta range non validi", () => {
    const s = make();
    expect(() => s.configure({ db_min: 0, db_max: -10 })).toThrow(VolumeSyncError);
    expect(() => s.configure({ db_max: 10.5 })).toThrow(VolumeSyncError);
    expect(() => s.configure({ db_min: -81 })).toThrow(VolumeSyncError);
    expect(() => s.configure({ db_max: 10 })).not.toThrow();
  });

  it("riavvia il lettore se cade", async () => {
    const s = make();
    s.start();
    await waitFor(() => readers.length === 1);
    readers[0].crash();
    expect(s.status().reader).toBe("restarting");
    expect(s.status().error).toMatch(/lettore del volume si è fermato/);
    await waitFor(() => readers.length === 2);
    readers[1].crash();
    await waitFor(() => readers.length === 3);
    await waitFor(() => s.status().camilla_connected);
    readers[2].emitReading(0.5);
    await waitFor(() => camilla.received.length === 2);
    expect(s.status().error).toBeNull();
  });

  it("si ricollega a CamillaDSP e rimanda lo stato corrente", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, true);
    await waitFor(() => camilla.received.length === 2);

    const port = camilla.port;
    await camilla.close();
    await waitFor(() => !s.status().camilla_connected);
    readers[0].emitReading(0.25, true); // cambia mentre CamillaDSP è giù
    camilla = await startFakeCamilla(port);
    await waitFor(() => camilla.received.length === 2, 8000);
    expect(camilla.received).toEqual([{ SetVolume: -45 }, { SetMute: true }]);
  });

  it("cambio di dispositivo e dispositivo assente", async () => {
    const s = make();
    s.start();
    await waitFor(() => s.status().camilla_connected && readers.length === 1);
    readers[0].emitReading(0.5, false, "cuffie");
    await waitFor(() => camilla.received.length === 2);
    readers[0].stdout.write('{"scalar":null,"muted":null,"device":null,"error":"no_device"}\n');
    await waitFor(() => s.status().error !== null);
    expect(s.status().error).toMatch(/Nessun dispositivo/);
    expect(s.status().windows).toBeNull();
    expect(camilla.received).toHaveLength(2); // senza dispositivo non si tocca il volume

    readers[0].emitReading(0.9, false, "casse");
    await waitFor(() => camilla.received.length === 3);
    expect(camilla.received[2]).toEqual({ SetVolume: -6 });
    expect(s.status().windows?.device).toBe("casse");
    expect(s.status().error).toBeNull();
  });

  it("Linux senza pactl (o altri sistemi): non disponibile", () => {
    for (const s of [make({ platform: "linux", hasPulse: () => false }), make({ platform: "darwin", hasMac: () => false })]) {
      s.start();
      s.watch();
      expect(s.status()).toMatchObject({ available: false, backend: null, enabled: false });
      expect(() => s.configure({ enabled: true })).toThrow(/non è disponibile su questo sistema/);
      s.stop();
    }
    expect(readers).toHaveLength(0);
  });

  it("Linux con pactl: disponibile, stesso protocollo del lettore di Windows", async () => {
    const s = make({ platform: "linux", hasPulse: () => true });
    expect(s.status()).toMatchObject({ available: true, backend: "pulse" });
    s.start();
    await waitFor(() => readers.length === 1);
    readers[0].emitReading(0.5, false, "alsa_output.usb");
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received[0]).toEqual({ SetVolume: -30 });
    expect(s.status().windows?.device).toBe("alsa_output.usb");
    readers[0].stdout.write(`${JSON.stringify({ scalar: null, muted: null, device: null, error: "no_device" })}
`);
    await waitFor(() => s.status().error !== null);
    expect(s.status().error).toMatch(/PipeWire\/PulseAudio/);
  });

  it("macOS: disponibile con lo stesso protocollo; uscita senza volume = errore, il fader non si tocca", async () => {
    const s = make({ platform: "darwin", hasMac: () => true });
    expect(s.status()).toMatchObject({ available: true, backend: "coreaudio" });
    s.start();
    await waitFor(() => readers.length === 1);
    readers[0].emitReading(0.5, false, "BlackHole2ch_UID");
    await waitFor(() => camilla.received.length === 2);
    expect(camilla.received).toEqual([{ SetVolume: -30 }, { SetMute: false }]);
    readers[0].stdout.write('{"scalar":null,"muted":null,"device":null,"error":"no_device"}\n');
    await waitFor(() => s.status().error !== null);
    expect(s.status().error).toMatch(/uscita predefinita del Mac/);
    expect(camilla.received).toHaveLength(2);
  });

  // Si compila e parte davvero; il volume del Mac non viene cambiato. Sulla CI può mancare un'uscita audio.
  it.runIf(process.platform === "darwin" && hasMacVolume())(
    "lettore macOS vero: si compila, scrive una lettura valida e si chiude con stdin",
    async () => {
      const exe = buildMacReader(dir);
      expect(buildMacReader(dir)).toBe(exe);
      const child = spawn(exe, [], { stdio: ["pipe", "pipe", "inherit"] });
      const line = await new Promise<string>((resolve) => child.stdout.once("data", (d: Buffer) => resolve(d.toString())));
      expect(parseReading(line)).not.toBeNull();
      const exit = new Promise((resolve) => child.once("exit", resolve));
      child.stdin.end();
      expect(await exit).toBe(0);
    },
    30_000,
  );

  // Solo su un PC Windows vero: le macchine della CI non hanno una scheda audio.
  it.runIf(process.platform === "win32" && !process.env.CI)(
    "lettore PowerShell vero: legge il volume di Windows e lo manda al finto CamillaDSP",
    async () => {
      const s = new VolumeSync({
        camillaUrl: camilla.url,
        settings: { ...DEFAULT_VOLUME_SYNC, enabled: true, mute_until_synced: false },
        platform: "win32",
      });
      sync = s;
      s.start();
      await waitFor(() => s.status().windows !== null || s.status().error !== null, 20_000);
      const status = s.status();
      expect(status.error).toBeNull();
      expect(status.windows?.scalar).toBeGreaterThanOrEqual(0);
      expect(status.windows?.scalar).toBeLessThanOrEqual(1);
      await waitFor(() => camilla.received.length === 2, 10_000);
      expect(camilla.received[1]).toEqual({ SetMute: status.windows?.muted });
      expect(camilla.received[0]).toHaveProperty("SetVolume");
      console.log(
        `volume di Windows letto: ${status.windows?.percent}% -> ${status.db} dB; inviato al finto CamillaDSP: ${JSON.stringify(camilla.received)}`,
      );
    },
    30_000,
  );
});
