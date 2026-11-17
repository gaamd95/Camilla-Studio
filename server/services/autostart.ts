import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Avvio automatico di Studio all'accesso dell'utente, con gli script inclusi:
 * - windows: collegamento in shell:startup (scripts/install-autostart.ps1)
 * - systemd: servizio utente ~/.config/systemd/user/camilla-studio.service (scripts/install-autostart.sh)
 * - launchd: LaunchAgent ~/Library/LaunchAgents/<label>.plist (scripts/install-autostart.sh)
 * Studio legge solo se è attivo: installarlo o toglierlo resta un'azione dell'utente.
 */
export type AutostartKind = "windows" | "systemd" | "launchd";

export const SYSTEMD_UNIT = "camilla-studio.service";
export const LAUNCHD_LABEL = "io.github.camilla-studio";

export interface AutostartInfo {
  kind: AutostartKind | null;
  supported: boolean;
  installed: boolean;
  /** File creato dallo script di installazione (collegamento, unit o plist). */
  entry: string | null;
  install_script: string;
  uninstall_script: string;
  /** Avvio senza finestre/terminale: start-studio-hidden.vbs o start-studio.sh --background. */
  launcher: string;
}

export interface AutostartEnv {
  env?: NodeJS.ProcessEnv;
  home?: string;
  exists?: (file: string) => boolean;
}

function entryFor(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string | null {
  if (platform === "win32") {
    if (!env.APPDATA) return null;
    return path.win32.join(env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Camilla Studio.lnk");
  }
  if (platform === "linux") {
    const config = env.XDG_CONFIG_HOME && path.posix.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.posix.join(home, ".config");
    return path.posix.join(config, "systemd", "user", SYSTEMD_UNIT);
  }
  if (platform === "darwin") return path.posix.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  return null;
}

export function autostartInfo(platform: NodeJS.Platform, rootDir: string, deps: AutostartEnv = {}): AutostartInfo {
  const env = deps.env ?? process.env;
  const home = deps.home ?? os.homedir();
  const exists = deps.exists ?? existsSync;
  const entry = entryFor(platform, env, home);
  const kind: AutostartKind | null =
    entry === null ? null : platform === "win32" ? "windows" : platform === "darwin" ? "launchd" : "systemd";
  const windows = platform === "win32";
  const p = windows ? path.win32 : path.posix;
  return {
    kind,
    supported: kind !== null,
    installed: entry !== null && exists(entry),
    entry,
    install_script: p.join(rootDir, "scripts", windows ? "install-autostart.ps1" : "install-autostart.sh"),
    uninstall_script: p.join(rootDir, "scripts", windows ? "uninstall-autostart.ps1" : "uninstall-autostart.sh"),
    launcher: p.join(rootDir, windows ? "start-studio-hidden.vbs" : "start-studio.sh"),
  };
}
