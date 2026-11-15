import { describe, expect, it, vi } from "vitest";
import type { CamillaConfig } from "../src/types/camilla.ts";

vi.stubGlobal("location", { protocol: "http:", host: "127.0.0.1:5010" });
const { discardChanges, useConfigFiles } = await import("../src/state/configFiles.ts");
const { useStudio } = await import("../src/state/store.ts");
const { useEq } = await import("../src/state/eq.ts");
const { useDevicesDraft } = await import("../src/state/devicesDraft.ts");
const { useEditLock } = await import("../src/state/lock.ts");

const saved = { title: "saved", devices: { samplerate: 48000 } } as unknown as CamillaConfig;

function fake(live: unknown) {
  const sent: unknown[] = [];
  return {
    sent,
    request: async (c: string | Record<string, unknown>) => {
      sent.push(c);
      return c === "GetConfigJson" ? JSON.stringify(live) : null;
    },
  };
}

function dirty() {
  useEditLock.setState({ locked: false });
  useStudio.setState({ config: { title: "edited" } as unknown as CamillaConfig });
  useConfigFiles.setState({ baseline: saved, baselineName: "a.yml", metaDraft: { title: "x", description: "" } });
  useEq.setState({ past: [saved], future: [saved], labelDraft: { capture: ["a"], playback: null } });
  useDevicesDraft.setState({ draft: {} as never, error: "e" });
}

describe("discardChanges", () => {
  it("reinvia la baseline, azzera bozze e cronologia e rilegge la config", async () => {
    dirty();
    const f = fake(saved);
    expect(await discardChanges(f)).toBeNull();
    expect(f.sent).toEqual([{ SetConfigJson: JSON.stringify(saved) }, "GetConfigJson"]);
    expect(useStudio.getState().config).toEqual(saved);
    expect(useConfigFiles.getState().metaDraft).toBeNull();
    expect(useEq.getState().past).toEqual([]);
    expect(useEq.getState().future).toEqual([]);
    expect(useEq.getState().labelDraft).toEqual({ capture: null, playback: null });
    expect(useDevicesDraft.getState().draft).toBeNull();
  });

  it("senza baseline usa Reload", async () => {
    dirty();
    useConfigFiles.setState({ baseline: null });
    const f = fake(saved);
    expect(await discardChanges(f)).toBeNull();
    expect(f.sent).toEqual(["Reload", "GetConfigJson"]);
  });

  it("non fa nulla con il lucchetto chiuso e riporta gli errori", async () => {
    dirty();
    useEditLock.setState({ locked: true });
    const f = fake(saved);
    expect(await discardChanges(f)).toBe("Modifiche bloccate");
    expect(f.sent).toEqual([]);
    useEditLock.setState({ locked: false });
    const err = await discardChanges({ request: async () => Promise.reject(new Error("boom")) });
    expect(err).toBe("boom");
    expect(useStudio.getState().config).toEqual({ title: "edited" });
  });
});
