import os from "node:os";

/**
 * Cartella di CamillaDSP che Studio si aspetta se studio.yml non dice altro:
 * C:/camilladsp su Windows, ~/camilladsp su Linux e macOS (la stessa che usa install.sh).
 * Sempre con le barre "/", che vanno bene anche su Windows.
 */
export function defaultCamillaDir(platform: NodeJS.Platform = process.platform, home = os.homedir()): string {
  if (platform === "win32") return "C:/camilladsp";
  return `${home.replace(/\\/g, "/").replace(/\/+$/, "")}/camilladsp`;
}

/** Eseguibile di CamillaDSP nella cartella predefinita. */
export function defaultCamillaExe(platform: NodeJS.Platform = process.platform, home = os.homedir()): string {
  return `${defaultCamillaDir(platform, home)}/camilladsp${platform === "win32" ? ".exe" : ""}`;
}
