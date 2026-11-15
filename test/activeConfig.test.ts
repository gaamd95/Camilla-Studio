import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it, vi } from "vitest";
import type { CamillaConfig } from "../src/types/camilla.ts";

vi.stubGlobal("location", { protocol: "http:", host: "127.0.0.1:5010" });
const { isInConfigDir, workingForSave } = await import("../src/state/configFiles.ts");
const { useStudio } = await import("../src/state/store.ts");

const BS = String.fromCharCode(92);
const win = (p: string) => p.replace(/\//g, BS);

describe("isInConfigDir", () => {
  it("confronta il percorso completo, non solo il nome", () => {
    expect(isInConfigDir(win("C:/camilladsp/configs/a.yml"), "C:/camilladsp/configs")).toBe(true);
    expect(isInConfigDir(BS + BS + "?" + BS + win("C:/CamillaDSP/configs/a.yml"), "c:/camilladsp/configs/")).toBe(true);
    expect(isInConfigDir(win("D:/altro/a.yml"), "C:/camilladsp/configs")).toBe(false);
    expect(isInConfigDir(win("C:/camilladsp/configs/sub/a.yml"), "C:/camilladsp/configs")).toBe(false);
    expect(isInConfigDir("a.yml", "C:/camilladsp/configs")).toBe(true);
    expect(isInConfigDir("../x/a.yml", "C:/camilladsp/configs")).toBe(false);
    expect(isInConfigDir(null, "C:/c")).toBe(false);
  });
});

describe("workingForSave", () => {
  it("con tutte le etichette di riproduzione vuote l'ultimo mixer ha labels = null", () => {
    const config = parse(
      readFileSync(path.join(import.meta.dirname, "fixtures", "sample-config.yml"), "utf8"),
    ) as any;
    const mixerName = [...config.pipeline].reverse().find((s: any) => s.type === "Mixer").name;
    config.mixers[mixerName].labels = ["a", "b", "c", "d"];
    useStudio.setState({
      config: config as CamillaConfig,
      labels: { capture: [], playback: [] } as any,
      labelOverride: { capture: null, playback: [null, null] } as any,
    });
    const out = workingForSave() as any;
    expect(out.mixers[mixerName].labels).toBeNull();
  });
});
