import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseSettings } from "../../server/settings.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HELPERS = path.join(ROOT, "scripts", "install-helpers.mjs");

describe("install-helpers.mjs: archivio giusto per sistema e architettura", () => {
  const release = {
    assets: [
      { name: "camilladsp-linux-amd64.tar.gz", browser_download_url: "https://x/la", size: 10, digest: "sha256:" + "a".repeat(64) },
      { name: "camilladsp-linux-aarch64.tar.gz", browser_download_url: "https://x/lr", size: 11, digest: "sha256:" + "B".repeat(64) },
      { name: "camilladsp-linux-armv7.tar.gz", browser_download_url: "https://x/l7", size: 12 },
      { name: "camilladsp-macos-aarch64.tar.gz", browser_download_url: "https://x/ma", size: 13, digest: "sha256:" + "c".repeat(64) },
      { name: "camilladsp-windows-amd64.zip", browser_download_url: "https://x/w", size: 14 },
    ],
  };
  const pick = (os: string, arch: string) =>
    execFileSync(process.execPath, [HELPERS, "pick", os, arch], { input: JSON.stringify(release), encoding: "utf8" }).trim();

  it("sceglie il .tar.gz giusto e porta lo SHA256 in minuscolo", () => {
    expect(pick("linux", "amd64")).toBe(`camilladsp-linux-amd64.tar.gz\thttps://x/la\t10\t${"a".repeat(64)}`);
    expect(pick("linux", "aarch64")).toBe(`camilladsp-linux-aarch64.tar.gz\thttps://x/lr\t11\t${"b".repeat(64)}`);
    expect(pick("macos", "aarch64").split("\t")[0]).toBe("camilladsp-macos-aarch64.tar.gz");
  });

  it("senza digest: '-' (lo script avvisa che non è verificato)", () => {
    expect(pick("linux", "armv7").split("\t")[3]).toBe("-");
  });

  it("nessun archivio adatto: esce con errore", () => {
    expect(() => pick("macos", "amd64")).toThrow();
    expect(() => pick("linux", "riscv64")).toThrow();
  });

  it("sha256 di un file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "studio-sha-"));
    try {
      writeFileSync(path.join(dir, "f"), "abc");
      expect(execFileSync(process.execPath, [HELPERS, "sha256", path.join(dir, "f")], { encoding: "utf8" }).trim()).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// install.sh vero, in una copia del repository, con un archivio di CamillaDSP finto e npm finto.
describe.skipIf(process.platform === "win32")("install.sh (installazione non presidiata)", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function sandbox() {
    dir = mkdtempSync(path.join(tmpdir(), "studio-install-"));
    const repo = path.join(dir, "repo");
    const bin = path.join(dir, "bin");
    const home = path.join(dir, "home");
    for (const d of [path.join(repo, "scripts"), bin, home, path.join(dir, "pkg")]) mkdirSync(d, { recursive: true });
    for (const f of ["install.sh", "studio.example.yml", "scripts/install-helpers.mjs", "scripts/install-autostart.sh"]) {
      copyFileSync(path.join(ROOT, f), path.join(repo, f));
    }
    const script = (file: string, body: string) => {
      writeFileSync(file, `#!/bin/sh\n${body}\n`);
      chmodSync(file, 0o755);
    };
    script(path.join(repo, "start-studio.sh"), 'echo "start-studio $*" >> "$HOME/calls"');
    script(path.join(bin, "npm"), 'echo "npm $*" >> "$HOME/calls"');
    script(path.join(bin, "uname"), 'case "$1" in -m) echo x86_64 ;; *) echo Linux ;; esac');
    script(path.join(bin, "pactl"), "exit 0");
    script(
      path.join(dir, "pkg", "camilladsp"),
      'case "$1" in --version) echo "CamillaDSP 4.1.3" ;; --check) echo "checked $2" >> "$HOME/calls" ;; esac',
    );
    const archive = path.join(dir, "camilladsp-linux-amd64.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", path.join(dir, "pkg"), "camilladsp"]);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, LANG: "C", LC_ALL: "", XDG_CONFIG_HOME: "" };
    const run = (...args: string[]) => execFileSync("bash", [path.join(repo, "install.sh"), ...args], { env, encoding: "utf8" });
    const calls = () => readFileSync(path.join(home, "calls"), "utf8").trim().split("\n");
    // Finto camilladsp gia' installato (manual setup): --check registra la chiamata, -w elenca
    // i dispositivi di FAKE_DEVICES.
    const fakeExe = (dsp: string, devices: [string, string][] = []) => {
      mkdirSync(path.join(dsp, "configs"), { recursive: true });
      env.FAKE_DEVICES = JSON.stringify(devices);
      script(
        path.join(dsp, "camilladsp"),
        `case "$1" in --version) echo "CamillaDSP 4.1.3" ;; --check) echo "checked $2" >> "$HOME/calls" ;; -w) exec "${process.execPath}" "${FAKE_DEVICES_JS}" "$@" ;; esac`,
      );
    };
    return { repo, home, archive, run, calls, fakeExe };
  }

  const FAKE_DEVICES_JS = path.join(ROOT, "test", "system", "fakeCamillaDevices.mjs");
  const alsa = (device: string) =>
    `devices:\n  samplerate: 48000\n  chunksize: 1024\n  capture:\n    type: Alsa\n    channels: 2\n    device: ${device}\n  playback:\n    type: Alsa\n    channels: 2\n    device: ${device} # comment\nfilters: {}\n`;
  const stateText = (configPath: string) => `config_path: '${configPath}'\nmute:\n- false\n- true\n- true\n- true\n- true\nvolume:\n- -12.5\n- 0.0\n- 0.0\n- 0.0\n- 0.0\n`;

  it("migrazione: config dello statefile scelta, file senza estensione segnalati, dispositivo mancante avvisato", () => {
    const { repo, home, run, calls, fakeExe } = sandbox();
    const dsp = path.join(home, "dsp");
    fakeExe(dsp, [["hw:Other,0,0", "Other card"]]);
    const wrong = path.join(dsp, "configs", "copied.yml");
    writeFileSync(wrong, alsa("'hw:Example,0'"));
    writeFileSync(path.join(dsp, "config.yml"), alsa("default"));
    writeFileSync(path.join(dsp, "configs", "myconfig"), alsa("default")); // salvata da CamillaGUI
    writeFileSync(path.join(dsp, "configs", "notes"), "not a config\n");
    writeFileSync(path.join(dsp, "configs", "old.yml.bak-1"), alsa("default"));
    writeFileSync(path.join(dsp, "statefile.yml"), stateText(wrong));
    mkdirSync(path.join(home, ".config", "autostart"), { recursive: true });
    writeFileSync(path.join(home, ".config", "autostart", "camillagui.desktop"), "[Desktop Entry]\nExec=python3 main.py\n");
    writeFileSync(path.join(home, ".config", "autostart", "camilla-studio.desktop"), "Exec=camilladsp\n"); // il nostro: ignorato

    const out = run("--unattended", "--skip-download", "--dir", dsp);
    expect(out).toContain("Found 3 existing configs:");
    expect(out).toContain(`[1] ${wrong}  <- statefile (active config)`);
    expect(out).toContain(`[3] ${path.join(dsp, "configs", "myconfig")}`);
    expect(out).not.toContain("notes");
    expect(out).not.toContain("old.yml.bak-1");
    expect(out).toContain(`Unattended mode: using the one in the statefile (${wrong}).`);
    expect(out).toContain("Unattended mode: not renaming them.");
    expect(out).toContain("WARNING: the capture device Alsa 'hw:Example,0' is not present on this computer.");
    expect(out).toContain(`WARNING: audio device missing in ${wrong}`);
    expect(out).toContain("WARNING: 1 config(s) without a .yml extension (not renamed)");
    expect(out).toContain(`WARNING: autostart from the old setup still active: ${path.join(home, ".config", "autostart", "camillagui.desktop")}`);
    expect(out).not.toContain("camilla-studio.desktop");
    expect(out).toContain("statefile.yml already exists and points to this config");
    expect(calls()[0]).toBe(`checked ${wrong}`); // --check anche sulle config esistenti
    // niente modificato, niente rinominato
    expect(readFileSync(path.join(dsp, "statefile.yml"), "utf8")).toBe(stateText(wrong));
    expect(readFileSync(wrong, "utf8")).toBe(alsa("'hw:Example,0'"));
    expect(existsSync(path.join(dsp, "configs", "myconfig"))).toBe(true);
    const settings = parseSettings(readFileSync(path.join(repo, "studio.yml"), "utf8"));
    expect(settings.camilladsp.args.at(-1)).toBe(wrong);
  });

  it("statefile verso un file sparito: prima candidata, aggiornato solo config_path", () => {
    const { repo, home, run, fakeExe } = sandbox();
    const dsp = path.join(home, "dsp");
    fakeExe(dsp);
    const root = path.join(dsp, "config.yml");
    writeFileSync(root, alsa("default"));
    writeFileSync(path.join(dsp, "configs", "zeta.yaml"), alsa("default"));
    writeFileSync(path.join(dsp, "statefile.yml"), stateText(path.join(dsp, "configs", "gone.yml")).replace(/\n/g, "\r\n"));

    const out = run("--unattended", "--skip-download", "--dir", dsp);
    expect(out).toContain(`Unattended mode: using the first in the list (${root}).`);
    expect(out).toContain(`statefile.yml: config_path updated to ${root}`);
    const state = readFileSync(path.join(dsp, "statefile.yml"), "utf8");
    expect(state).toBe(stateText(root).replace(/\n/g, "\r\n"));
    expect(parse(state)).toEqual({ config_path: root, mute: [false, true, true, true, true], volume: [-12.5, 0, 0, 0, 0] });
    expect(parseSettings(readFileSync(path.join(repo, "studio.yml"), "utf8")).camilladsp.args.at(-1)).toBe(root);
  });

  it("--dry-run su una migrazione: piano per config_path, statefile intatto", () => {
    const { home, run, fakeExe } = sandbox();
    const dsp = path.join(home, "dsp");
    fakeExe(dsp);
    const only = path.join(dsp, "configs", "myconfig");
    writeFileSync(only, alsa("default"));
    writeFileSync(path.join(dsp, "statefile.yml"), stateText("/nowhere/x.yml"));
    const out = run("--dry-run", "--unattended", "--skip-download", "--dir", dsp);
    expect(out).toContain(`Existing config found: ${only}`);
    expect(out).toContain(`[DRY RUN] update config_path in statefile.yml: /nowhere/x.yml -> ${only} (mute, volume and the rest unchanged)`);
    expect(readFileSync(path.join(dsp, "statefile.yml"), "utf8")).toBe(stateText("/nowhere/x.yml"));
  });

  it("prima installazione: binario, config, statefile muto, studio.yml valido; la seconda non tocca nulla", () => {
    const { repo, home, archive, run, calls } = sandbox();
    const dsp = path.join(home, "my dsp");
    const out = run("--unattended", "--camilla-archive", archive, "--dir", dsp, "--capture-device", "hw:Loopback,1", "--playback-device", "it's hw:0", "--channels-out", "4");
    expect(out).toContain("Installation completed.");

    expect(readFileSync(path.join(dsp, "camilladsp"), "utf8")).toContain("CamillaDSP 4.1.3");
    const config = parse(readFileSync(path.join(dsp, "configs", "default.yml"), "utf8"));
    expect(config.devices.capture).toEqual({ type: "Alsa", channels: 2, device: "hw:Loopback,1" });
    expect(config.devices.playback).toEqual({ type: "Alsa", channels: 4, device: "it's hw:0" });
    expect(config.mixers.passthrough.mapping).toHaveLength(2);
    expect(config.pipeline).toEqual([{ type: "Mixer", name: "passthrough" }]);

    const state = parse(readFileSync(path.join(dsp, "statefile.yml"), "utf8"));
    expect(state).toEqual({ config_path: path.join(dsp, "configs", "default.yml"), mute: [true, true, true, true, true], volume: [-30, 0, 0, 0, 0] });

    // studio.yml letto dal vero parser di Studio
    const settings = parseSettings(readFileSync(path.join(repo, "studio.yml"), "utf8"));
    expect(settings.config_dir).toBe(`${dsp}/configs`);
    expect(settings.statefile_path).toBe(`${dsp}/statefile.yml`);
    expect(settings.camilladsp).toEqual({
      manage: true,
      exe: `${dsp}/camilladsp`,
      args: ["-p", "1234", "-a", "127.0.0.1", "-s", `${dsp}/statefile.yml`, `${dsp}/configs/default.yml`],
    });
    expect(settings.volume_sync.enabled).toBe(true); // pactl presente
    expect(calls()).toEqual([`checked ${dsp}/configs/default.yml`, "npm ci", "npm run build", "start-studio --background --no-browser"]);

    // di nuovo: copia di sicurezza, niente di sovrascritto
    const before = readFileSync(path.join(repo, "studio.yml"), "utf8");
    const again = run("--unattended", "--dir", dsp);
    expect(again).toContain("Using the existing camilladsp.");
    expect(again).toContain("Existing config found");
    expect(again).toContain("statefile.yml already exists");
    expect(again).toContain("studio.yml is already up to date.");
    expect(readFileSync(path.join(repo, "studio.yml"), "utf8")).toBe(before);
    expect(readdirSync(home).some((n) => n.startsWith("my dsp_backup_"))).toBe(true);
  });

  it("--dry-run: non crea nulla", () => {
    const { repo, home, archive, run } = sandbox();
    const out = run("--dry-run", "--unattended", "--camilla-archive", archive);
    expect(out).toContain("DRY RUN MODE");
    expect(out).toContain("Dry run finished: no changes were made.");
    expect(existsSync(path.join(home, "camilladsp"))).toBe(false);
    expect(existsSync(path.join(repo, "studio.yml"))).toBe(false);
    expect(existsSync(path.join(repo, "data"))).toBe(false);
    expect(existsSync(path.join(home, "calls"))).toBe(false);
  });
});
