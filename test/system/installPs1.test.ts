import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// install.ps1 vero (Windows PowerShell 5.1), in una copia del repository e in cartelle temporanee.
// Le funzioni si provano caricando lo script con CAMILLA_STUDIO_INSTALL_LIB=1 (non esegue nulla).
// ogni prova avvia un PowerShell vero: sui runner Windows di GitHub può superare i 5 s predefiniti
describe.skipIf(process.platform !== "win32")("install.ps1: scelta della config esistente (#2)", { timeout: 30_000 }, () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const wasapi = (device: string) =>
    `devices:\n  samplerate: 48000\n  chunksize: 1024\n  capture:\n    type: Wasapi\n    channels: 2\n    device: null\n  playback:\n    type: Wasapi\n    channels: 2\n    device: ${device} # comment\n`;
  const asio = "title: x\r\ndevices:\r\n  capture:\r\n    type: Asio\r\n    channels: 2\r\n    device: \"Example USB ASIO\"\r\n  playback:\r\n    type: Asio\r\n    channels: 2\r\n    device: 'Example USB ASIO'\r\nfilters: {}\r\n";
  const stateText = (p: string) => `config_path: ${p}\nmute:\n- false\n- true\nvolume:\n- -12.5\n- 0.0\n`;

  function sandbox() {
    // Long path: on CI tmpdir() is an 8.3 short path (RUNNER~1) while PowerShell prints the long one
    dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "studio-ps1-")));
    const repo = path.join(dir, "repo");
    const dsp = path.join(dir, "dsp");
    mkdirSync(repo);
    mkdirSync(path.join(dsp, "configs"), { recursive: true });
    for (const f of ["install.ps1", "studio.example.yml"]) copyFileSync(path.join(ROOT, f), path.join(repo, f));
    const ps = (body: string, lib = true) => {
      const file = path.join(dir, "t.ps1");
      writeFileSync(file, `$ErrorActionPreference = 'Stop'\n${lib ? "$env:CAMILLA_STUDIO_INSTALL_LIB = '1'\n" : ""}${body}\n`);
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], {
        encoding: "utf8",
        env: { ...process.env, CAMILLA_STUDIO_INSTALL_LIB: "" },
      });
    };
    const load = `. '${path.join(repo, "install.ps1")}' -InstallDir '${dsp}' -Unattended -Lang en -NoDeviceScan`;
    return { repo, dsp, ps, load };
  }

  it("candidate: statefile per prima, .yml/.yaml nella cartella e in configs\\, file senza estensione validi", () => {
    const { dsp, ps, load } = sandbox();
    const wrong = path.join(dsp, "configs", "copied.yml");
    writeFileSync(wrong, asio);
    writeFileSync(path.join(dsp, "config.yml"), wasapi("'Speakers (Example)'"));
    writeFileSync(path.join(dsp, "configs", "default.yml"), wasapi("null"));
    writeFileSync(path.join(dsp, "configs", "b.yaml"), wasapi("null"));
    writeFileSync(path.join(dsp, "configs", "myconfig"), wasapi("null"));
    writeFileSync(path.join(dsp, "configs", "my config 2.1"), wasapi("null")); // punto nel nome, niente .yml
    writeFileSync(path.join(dsp, "configs", "notes"), "nothing here\n");
    writeFileSync(path.join(dsp, "configs", "a.yml.bak-20260101"), wasapi("null"));
    writeFileSync(path.join(dsp, "camilladsp.log"), "devices:\n");
    writeFileSync(path.join(dsp, "statefile.yml"), stateText(`\\\\?\\${wrong}`));
    const out = ps(`${load}\n@(Get-ConfigCandidates) | ConvertTo-Json -Compress\n(Get-ConfigDevices '${wrong}') | ConvertTo-Json -Compress`);
    const [candsJson, devJson] = out.trim().split(/\r?\n/);
    const cands = JSON.parse(candsJson) as { Path: string; FromState: boolean; NoExt: boolean }[];
    expect(cands.map((c) => path.relative(dsp, c.Path))).toEqual([
      path.join("configs", "copied.yml"),
      "config.yml",
      path.join("configs", "b.yaml"),
      path.join("configs", "my config 2.1"),
      path.join("configs", "myconfig"),
      path.join("configs", "default.yml"),
    ]);
    expect(cands.map((c) => c.FromState)).toEqual([true, false, false, false, false, false]);
    expect(cands.map((c) => c.NoExt)).toEqual([false, false, false, true, true, false]);
    const dev = JSON.parse(devJson);
    expect(dev.Capture).toEqual({ Type: "Asio", Device: "Example USB ASIO", DeviceLine: 5 });
    expect(dev.Playback).toEqual({ Type: "Asio", Device: "Example USB ASIO", DeviceLine: 9 });
  });

  it("non presidiato: usa la config dello statefile, non rinomina, aggiorna solo config_path", () => {
    const { dsp, ps, load } = sandbox();
    const wrong = path.join(dsp, "configs", "copied.yml");
    const root = path.join(dsp, "config.yml");
    writeFileSync(wrong, asio);
    writeFileSync(root, wasapi("null"));
    writeFileSync(path.join(dsp, "configs", "myconfig"), wasapi("null"));
    writeFileSync(path.join(dsp, "statefile.yml"), stateText(wrong));
    const out = ps(
      `${load}\n$c = @(Get-ConfigCandidates)\nRename-ExtensionlessConfigs $c\n$chosen = Select-ConfigCandidate $c\nWrite-Host "CHOSEN=$chosen"\n` +
        `Write-Statefile '${root}'\nWrite-Statefile '${root}'\n$Summary | ForEach-Object { Write-Host "SUM: $_" }`,
    );
    expect(out).toContain(`Unattended mode: using the one in the statefile (${wrong}).`);
    expect(out).toContain(`CHOSEN=${wrong}`);
    expect(out).toContain("Unattended mode: not renaming them.");
    expect(out).toContain("SUM: WARNING: 1 config(s) without a .yml extension (not renamed)");
    expect(out).toContain(`statefile.yml: config_path updated to ${root} (was: ${wrong}; mute and volume unchanged).`);
    expect(out).toContain("statefile.yml already exists and points to this config: leaving it as is.");
    expect(existsSync(path.join(dsp, "configs", "myconfig"))).toBe(true);
    const state = readFileSync(path.join(dsp, "statefile.yml"), "utf8");
    expect(state).toBe(`config_path: '${root}'\nmute:\n- false\n- true\nvolume:\n- -12.5\n- 0.0\n`);
    expect(parse(state).config_path).toBe(root);
  });

  it("modifica minima del dispositivo: solo la riga device:, copia .bak, a capo CRLF mantenuti", () => {
    const { dsp, ps, load } = sandbox();
    const wrong = path.join(dsp, "configs", "copied.yml");
    writeFileSync(wrong, asio);
    ps(`${load}\nSet-ConfigDeviceLines '${wrong}' @{ 5 = "It's new"; 9 = '' }`);
    expect(readFileSync(wrong, "utf8")).toBe(asio.replace('device: "Example USB ASIO"', "device: 'It''s new'").replace("device: 'Example USB ASIO'", "device: null"));
    const backups = readdirSync(path.join(dsp, "configs")).filter((n) => n.startsWith("copied.yml.bak-"));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(dsp, "configs", backups[0]), "utf8")).toBe(asio);
  });

  it("avvii automatici della vecchia configurazione: solo avvisi, nulla modificato", () => {
    const { dsp, ps, load } = sandbox();
    const startup = path.join(dir, "startup");
    mkdirSync(startup);
    writeFileSync(path.join(startup, "StartCamillaDSP.bat"), "x");
    writeFileSync(path.join(startup, "launcher.cmd"), `start "" "${dsp}\\run.exe"`);
    writeFileSync(path.join(startup, "volume_sync.vbs"), "x");
    writeFileSync(path.join(startup, "other.cmd"), "echo hi");
    writeFileSync(path.join(startup, "start-studio-camilladsp.cmd"), "x"); // di Camilla Studio: ignorato
    const out = ps(`${load}\nFind-OldAutostart -StartupFolders '${startup}' -RunKeys @()\n$Summary | ForEach-Object { Write-Host "SUM: $_" }`);
    const sums = out.split(/\r?\n/).filter((l) => l.startsWith("SUM: "));
    expect(sums).toEqual([
      `SUM: WARNING: autostart from the old setup still active: ${path.join(startup, "launcher.cmd")}`,
      `SUM: WARNING: autostart from the old setup still active: ${path.join(startup, "StartCamillaDSP.bat")}`,
      `SUM: WARNING: autostart from the old setup still active: ${path.join(startup, "volume_sync.vbs")}`,
    ]);
    expect(existsSync(path.join(startup, "StartCamillaDSP.bat"))).toBe(true);
  });

  it("-DryRun completo su una migrazione: piano per config_path, nessuna modifica", () => {
    const { repo, dsp, ps } = sandbox();
    const root = path.join(dsp, "config.yml");
    writeFileSync(root, wasapi("null"));
    writeFileSync(path.join(dsp, "statefile.yml"), stateText(path.join(dsp, "configs", "gone.yml")));
    const out = ps(`& '${path.join(repo, "install.ps1")}' -DryRun -Unattended -SkipDownload -NoDeviceScan -Lang en -InstallDir '${dsp}'`, false);
    expect(out).toContain(`Existing config found: ${root}`);
    expect(out).toContain(`[DRY RUN] update config_path in statefile.yml: ${path.join(dsp, "configs", "gone.yml")} -> ${root} (mute, volume and the rest unchanged)`);
    expect(out).toContain("Dry run finished: no changes were made.");
    expect(readFileSync(path.join(dsp, "statefile.yml"), "utf8")).toBe(stateText(path.join(dsp, "configs", "gone.yml")));
    expect(existsSync(path.join(repo, "studio.yml"))).toBe(false);
    expect(existsSync(path.join(repo, "data"))).toBe(false);
  });
});
