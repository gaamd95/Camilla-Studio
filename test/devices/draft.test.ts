import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPath } from "../../src/devices/model.ts";
import {
  applyDraft,
  discardDraft,
  editDraft,
  effectiveDraft,
  isDirty,
  useDevicesDraft,
} from "../../src/state/devicesDraft.ts";
import type { CamillaConfig } from "../../src/types/camilla.ts";
import { realConfig } from "./fixtures.ts";

function deps(validate: () => Promise<unknown> = () => Promise.resolve("ok")) {
  return { validate: vi.fn(validate), apply: vi.fn() };
}

const setQueue = (config: CamillaConfig, value: unknown) =>
  editDraft(config, (d) => setPath(d as never, "queuelimit", value) as never);

describe("bozza dei dispositivi", () => {
  beforeEach(() => discardDraft());

  it("modificare non invia nulla: né validazione né applicazione", () => {
    const config = realConfig();
    const d = deps();
    setQueue(config, 8);
    editDraft(config, (draft) => ({ ...draft, chunksize: 1024 }));
    expect(isDirty(config, useDevicesDraft.getState().draft)).toBe(true);
    expect(d.validate).not.toHaveBeenCalled();
    expect(d.apply).not.toHaveBeenCalled();
    expect(config).toEqual(realConfig());
  });

  it("tornare ai valori della config annulla la bozza", () => {
    const config = realConfig();
    setQueue(config, 8);
    expect(useDevicesDraft.getState().draft).not.toBeNull();
    setQueue(config, null);
    expect(useDevicesDraft.getState().draft).toBeNull();
  });

  it("Annulla modifiche riporta ai dispositivi della config", () => {
    const config = realConfig();
    setQueue(config, 8);
    discardDraft();
    expect(effectiveDraft(config, useDevicesDraft.getState().draft)).toEqual(config.devices);
  });

  it("Applica: valida, poi un solo invio con la config completa", async () => {
    const config = realConfig();
    setQueue(config, 8);
    const d = deps();
    const result = await applyDraft(config, d);
    expect(result).toEqual({ ok: true });
    expect(d.validate).toHaveBeenCalledTimes(1);
    expect(d.apply).toHaveBeenCalledTimes(1);
    const sent = d.apply.mock.calls[0][0] as CamillaConfig;
    expect(sent.devices.queuelimit).toBe(8);
    expect(sent.filters).toEqual(config.filters);
    expect(sent.pipeline).toEqual(config.pipeline);
    expect(useDevicesDraft.getState().draft).toBeNull();
  });

  it("se CamillaDSP rifiuta, niente invio e la bozza resta con l'errore", async () => {
    const config = realConfig();
    setQueue(config, 8);
    const d = deps(() => Promise.reject(Object.assign(new Error("x"), { value: "chunksize troppo piccolo" })));
    const result = await applyDraft(config, d);
    expect(result.ok).toBe(false);
    expect(d.apply).not.toHaveBeenCalled();
    expect(useDevicesDraft.getState().draft).not.toBeNull();
    expect(useDevicesDraft.getState().error).toContain("chunksize troppo piccolo");
  });

  it("con errori locali non interroga nemmeno CamillaDSP", async () => {
    const config = realConfig();
    editDraft(config, (draft) => ({ ...draft, chunksize: 0 }));
    const d = deps();
    expect((await applyDraft(config, d)).ok).toBe(false);
    expect(d.validate).not.toHaveBeenCalled();
    expect(d.apply).not.toHaveBeenCalled();
  });

  it("senza modifiche non c'è niente da applicare", async () => {
    const d = deps();
    expect((await applyDraft(realConfig(), d)).ok).toBe(false);
    expect(d.validate).not.toHaveBeenCalled();
    expect(d.apply).not.toHaveBeenCalled();
  });
});
