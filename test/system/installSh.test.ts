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
    const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, LANG: "C", LC_ALL: "" };
    const run = (...args: string[]) => execFileSync("bash", [path.join(repo, "install.sh"), ...args], { env, encoding: "utf8" });
    const calls = () => readFileSync(path.join(home, "calls"), "utf8").trim().split("\n");
    return { repo, home, archive, run, calls };
  }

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
