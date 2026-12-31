import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { autostartInfo } from "../../server/services/autostart.ts";
import { defaultCamillaDir, defaultCamillaExe } from "../../server/services/platformDefaults.ts";
import { camillaProcessDefaults } from "../../server/services/systemSettings.ts";
import { localizeExamplePaths, parseSettings } from "../../server/settings.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("percorsi predefiniti per sistema", () => {
  it("Windows: C:/camilladsp", () => {
    expect(defaultCamillaDir("win32", "C:\\Users\\me")).toBe("C:/camilladsp");
    expect(defaultCamillaExe("win32", "C:\\Users\\me")).toBe("C:/camilladsp/camilladsp.exe");
  });

  it("Linux e macOS: ~/camilladsp, eseguibile senza .exe", () => {
    expect(defaultCamillaDir("linux", "/home/pi")).toBe("/home/pi/camilladsp");
    expect(defaultCamillaDir("darwin", "/Users/me/")).toBe("/Users/me/camilladsp");
    expect(defaultCamillaExe("linux", "/home/pi")).toBe("/home/pi/camilladsp/camilladsp");
    expect(camillaProcessDefaults("linux", "/home/pi")).toEqual({
      manage: false,
      exe: "/home/pi/camilladsp/camilladsp",
      args: ["-p", "1234", "-a", "127.0.0.1", "-s", "/home/pi/camilladsp/statefile.yml", "/home/pi/camilladsp/configs/config.yml"],
    });
  });
});

describe("studio.example.yml fuori da Windows", () => {
  const example = parseSettings(readFileSync(path.join(ROOT, "studio.example.yml"), "utf8"));

  it("i percorsi C:/camilladsp diventano ~/camilladsp", () => {
    const s = localizeExamplePaths(example, "linux", "/home/pi");
    expect(s.config_dir).toBe("/home/pi/camilladsp/configs");
    expect(s.coeff_dir).toBe("/home/pi/camilladsp/coeffs");
    expect(s.statefile_path).toBe("/home/pi/camilladsp/statefile.yml");
    expect(s.log_file).toBe("/home/pi/camilladsp/camilladsp.log");
    expect(s.camilladsp.exe).toBe("/home/pi/camilladsp/camilladsp");
    expect(s.camilladsp.args).toEqual(["-p", "1234", "-a", "127.0.0.1", "-s", "/home/pi/camilladsp/statefile.yml", "/home/pi/camilladsp/configs/config.yml"]);
  });

  it("su Windows e per percorsi diversi non cambia nulla", () => {
    expect(localizeExamplePaths(example, "win32")).toBe(example);
    const custom = { ...example, config_dir: "/srv/dsp/configs", coeff_dir: "C:/camilladspX/coeffs" };
    const s = localizeExamplePaths(custom, "darwin", "/Users/me");
    expect(s.config_dir).toBe("/srv/dsp/configs");
    expect(s.coeff_dir).toBe("C:/camilladspX/coeffs");
  });
});

describe("avvio automatico: dove e con quale script", () => {
  const none = () => false;

  it("Windows: collegamento in Esecuzione automatica", () => {
    const info = autostartInfo("win32", "D:\\studio", {
      env: { APPDATA: "C:\\Users\\me\\AppData\\Roaming" },
      exists: (f) => f.endsWith("Camilla Studio.lnk"),
    });
    expect(info).toMatchObject({ kind: "windows", supported: true, installed: true });
    expect(info.entry).toBe("C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Camilla Studio.lnk");
    expect(info.install_script).toBe("D:\\studio\\scripts\\install-autostart.ps1");
    expect(info.launcher).toBe("D:\\studio\\start-studio-hidden.vbs");
  });

  it("Windows senza APPDATA: non disponibile", () => {
    expect(autostartInfo("win32", "D:\\studio", { env: {}, exists: none })).toMatchObject({ kind: null, supported: false, installed: false });
  });

  it("Linux: servizio systemd utente (anche con XDG_CONFIG_HOME)", () => {
    const info = autostartInfo("linux", "/opt/studio", { env: {}, home: "/home/pi", exists: none });
    expect(info).toMatchObject({
      kind: "systemd",
      supported: true,
      installed: false,
      entry: "/home/pi/.config/systemd/user/camilla-studio.service",
      install_script: "/opt/studio/scripts/install-autostart.sh",
      uninstall_script: "/opt/studio/scripts/uninstall-autostart.sh",
      launcher: "/opt/studio/start-studio.sh",
    });
    expect(autostartInfo("linux", "/opt/studio", { env: { XDG_CONFIG_HOME: "/cfg" }, home: "/home/pi", exists: none }).entry).toBe(
      "/cfg/systemd/user/camilla-studio.service",
    );
    // XDG_CONFIG_HOME relativo va ignorato (specifica XDG)
    expect(autostartInfo("linux", "/opt/studio", { env: { XDG_CONFIG_HOME: "cfg" }, home: "/home/pi", exists: none }).entry).toBe(
      "/home/pi/.config/systemd/user/camilla-studio.service",
    );
  });

  it("macOS: LaunchAgent", () => {
    const info = autostartInfo("darwin", "/Users/me/studio", { env: {}, home: "/Users/me", exists: () => true });
    expect(info).toMatchObject({
      kind: "launchd",
      installed: true,
      entry: "/Users/me/Library/LaunchAgents/io.github.camilla-studio.plist",
    });
  });

  it("altri sistemi: non disponibile", () => {
    expect(autostartInfo("freebsd", "/x", { env: {}, home: "/home/u", exists: () => true })).toMatchObject({ kind: null, installed: false });
  });
});

// Gli script veri, con systemctl/loginctl/uname finti. Servono sh, sed e un Node nel PATH: solo fuori da Windows.
describe.skipIf(process.platform === "win32")("install-autostart.sh / uninstall-autostart.sh", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function sandbox(system: "Linux" | "Darwin") {
    dir = mkdtempSync(path.join(tmpdir(), "studio-autostart-"));
    const bin = path.join(dir, "bin");
    const home = path.join(dir, "home");
    mkdirSync(bin);
    mkdirSync(home);
    const fake = (name: string, body: string) => {
      writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(path.join(bin, name), 0o755);
    };
    fake("uname", `echo ${system}`);
    for (const cmd of ["systemctl", "loginctl"]) fake(cmd, `echo "${cmd} $*" >> "$HOME/calls"`);
    // come quello vero: dopo bootout il servizio resta caricato ancora un po' (qui: per due "print")
    fake(
      "launchctl",
      `echo "launchctl $*" >> "$HOME/calls"
case "$1" in
  bootout) echo 2 > "$HOME/closing" ;;
  print) n=$(cat "$HOME/closing" 2>/dev/null || echo 0); [ "$n" -gt 0 ] || exit 113; echo $((n - 1)) > "$HOME/closing" ;;
  bootstrap) [ "$(cat "$HOME/closing" 2>/dev/null || echo 0)" = 0 ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; } ;;
esac`,
    );
    const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, LANG: "C", LC_ALL: "", XDG_CONFIG_HOME: "" };
    const run = (script: string, ...args: string[]) =>
      execFileSync("sh", [path.join(ROOT, "scripts", script), ...args], { env, encoding: "utf8" });
    const calls = () => (existsSync(path.join(home, "calls")) ? readFileSync(path.join(home, "calls"), "utf8").trim().split("\n") : []);
    return { home, run, calls };
  }

  it("Linux: scrive la unit, la abilita, --boot attiva il linger; uninstall la toglie", () => {
    const { home, run, calls } = sandbox("Linux");
    const out = run("install-autostart.sh", "--boot");
    const unit = path.join(home, ".config", "systemd", "user", "camilla-studio.service");
    expect(out).toContain(unit);
    const text = readFileSync(unit, "utf8");
    expect(text).toContain(`WorkingDirectory="${ROOT}"`);
    expect(text).toMatch(/^ExecStart="\/.+node" server\/index\.ts$/m);
    expect(text).toContain("KillMode=process");
    expect(text).toContain("Restart=on-failure");
    expect(text).toContain(`StandardOutput=append:${ROOT}/data/studio.log`);
    expect(text).toContain('[ -f "$$f" ]'); // $$ = $ letterale per systemd
    expect(calls()).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable camilla-studio.service",
      `loginctl enable-linger ${execFileSync("id", ["-un"], { encoding: "utf8" }).trim()}`,
    ]);

    run("uninstall-autostart.sh");
    expect(existsSync(unit)).toBe(false);
    expect(calls().slice(3)).toEqual(["systemctl --user disable camilla-studio.service", "systemctl --user daemon-reload"]);
  });

  it("Linux --dry-run: non scrive e non chiama nulla", () => {
    const { home, run, calls } = sandbox("Linux");
    const out = run("install-autostart.sh", "--dry-run", "--now");
    expect(out).toContain("[DRY RUN] would write");
    expect(out).toContain("[Service]");
    expect(existsSync(path.join(home, ".config"))).toBe(false);
    expect(calls()).toEqual([]);
  });

  it("macOS --now: aspetta che il servizio precedente sia chiuso prima di ricaricarlo", () => {
    const { run, calls } = sandbox("Darwin");
    run("install-autostart.sh", "--now");
    expect(calls().map((c) => c.split(" ")[1])).toEqual(["bootout", "print", "print", "print", "bootstrap"]);
  });

  it("macOS: plist valido; --now lo carica con launchctl", () => {
    const { home, run, calls } = sandbox("Darwin");
    run("install-autostart.sh", "--now");
    const plist = readFileSync(path.join(home, "Library", "LaunchAgents", "io.github.camilla-studio.plist"), "utf8");
    expect(plist).toContain("<key>Label</key><string>io.github.camilla-studio</string>");
    expect(plist).toContain(`<key>WorkingDirectory</key><string>${ROOT}</string>`);
    expect(plist).toContain("<key>SuccessfulExit</key><false/>");
    expect(calls().at(-1)).toMatch(/^launchctl bootstrap gui\/\d+ .+io\.github\.camilla-studio\.plist$/);
  });

  // Il launcher vero si compila solo su un Mac con gli strumenti da riga di comando.
  const canBuild = process.platform === "darwin" && spawnSync("xcode-select", ["-p"]).status === 0;
  it.skipIf(!canBuild)("macOS: l'app che chiede il microfono avvia Node, inoltra SIGTERM e ne riporta il codice", async () => {
    const { home, run } = sandbox("Darwin");
    run("install-autostart.sh");
    const app = path.join(home, "Library", "Application Support", "Camilla Studio", "Camilla Studio.app");
    const bin = path.join(app, "Contents", "MacOS", "camilla-studio");
    const plist = path.join(home, "Library", "LaunchAgents", "io.github.camilla-studio.plist");
    const text = readFileSync(plist, "utf8");
    expect(text.indexOf(`<string>${bin}</string>`)).toBeGreaterThan(0);
    expect(text.indexOf(`<string>${bin}</string>`)).toBeLessThan(text.indexOf("<string>server/index.ts</string>"));
    expect(readFileSync(path.join(app, "Contents", "Info.plist"), "utf8")).toContain("NSMicrophoneUsageDescription");
    expect(spawnSync("codesign", ["--verify", "--strict", app]).status).toBe(0);

    expect(spawnSync(bin, [process.execPath, "-e", "process.exit(75)"]).status).toBe(75);
    const child = spawn(bin, [process.execPath, "-e", 'process.on("SIGTERM", () => process.exit(7)); setInterval(() => {}, 1000); console.log("ready")']);
    await once(child.stdout, "data");
    child.kill("SIGTERM");
    expect((await once(child, "exit"))[0]).toBe(7);

    // non si ricompila se il sorgente è lo stesso: il permesso già dato resta valido
    const before = statSync(bin).mtimeMs;
    run("install-autostart.sh");
    expect(statSync(bin).mtimeMs).toBe(before);
    run("uninstall-autostart.sh");
    expect(existsSync(app)).toBe(false);
  });
});
