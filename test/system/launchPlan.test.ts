import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CamillaProcess, planLaunch } from "../../server/services/camillaProcess.ts";
import { freePort, waitFor } from "./helpers.ts";

const DUMMY = path.join(path.dirname(fileURLToPath(import.meta.url)), "dummyCamilla.mjs");

describe("planLaunch: the statefile is the single source of the active config (#5)", () => {
  let dir: string;
  let state: string;
  const base = ["-p", "1234", "-a", "127.0.0.1", "-s"];
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "launch-"));
    state = path.join(dir, "statefile.yml");
    writeFileSync(path.join(dir, "A.yml"), "devices: {}\n");
    writeFileSync(path.join(dir, "B.yml"), "devices: {}\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("drops the config argument when the statefile points to an existing config", () => {
    writeFileSync(state, `config_path: ${JSON.stringify(path.join(dir, "B.yml"))}\nmute: [true]\n`);
    const plan = planLaunch([...base, state, path.join(dir, "A.yml")], state, dir);
    expect(plan.args).toEqual([...base, state]);
    expect(plan.next).toMatchObject({ path: path.join(dir, "B.yml"), source: "statefile", warning: null });
  });

  it("keeps the config argument when the statefile is missing", () => {
    const args = [...base, state, path.join(dir, "A.yml")];
    const plan = planLaunch(args, state, dir);
    expect(plan.args).toEqual(args);
    expect(plan.next).toMatchObject({ path: path.join(dir, "A.yml"), source: "args", warning: null });
  });

  it("falls back to the config argument when the statefile config does not exist", () => {
    writeFileSync(state, `config_path: ${JSON.stringify(path.join(dir, "gone.yml"))}\n`);
    const args = [...base, state, path.join(dir, "A.yml")];
    const plan = planLaunch(args, state, dir);
    expect(plan.args).toEqual(args);
    expect(plan.next).toMatchObject({ source: "args", warning: "state_config_missing", statefile_config: path.join(dir, "gone.yml") });
  });

  it("without a config argument uses the statefile, and reports when there is no config at all", () => {
    writeFileSync(state, `config_path: ${JSON.stringify(path.join(dir, "A.yml"))}\n`);
    expect(planLaunch([...base, state], state, dir).next.source).toBe("statefile");
    writeFileSync(state, "mute: [true]\n");
    expect(planLaunch([...base, state], state, dir).next).toMatchObject({ path: null, warning: "no_config" });
  });

  it("does not treat a flag value as a config", () => {
    writeFileSync(state, `config_path: ${JSON.stringify(path.join(dir, "B.yml"))}\n`);
    const args = ["-p", "1234", "-s", state, "-l", "info"];
    expect(planLaunch(args, state, dir).args).toEqual(args);
  });
});

describe("managed CamillaDSP keeps the config chosen in Studio across restarts (#5)", () => {
  it("launches without the stale config argument, also after a crash restart", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "launch-proc-"));
    const port = await freePort();
    const state = path.join(dir, "statefile.yml");
    writeFileSync(path.join(dir, "A.yml"), "devices: {}\n");
    writeFileSync(path.join(dir, "B.yml"), "devices: {}\n");
    // CamillaDSP itself writes the config chosen in Studio (SetConfigFilePath) to the statefile
    writeFileSync(state, `config_path: ${JSON.stringify(path.join(dir, "B.yml"))}\nmute: [false, false, false, false, false]\n`);
    const calls: string[][] = [];
    const children: Array<ReturnType<typeof spawn>> = [];
    const proc = new CamillaProcess({
      settings: { manage: true, exe: path.join(dir, "camilladsp"), args: ["-p", String(port), "-s", state, path.join(dir, "A.yml")] },
      camillaUrl: `ws://127.0.0.1:${port}`,
      logFile: path.join(dir, "camilladsp.log"),
      timings: { backoffMinMs: 40, backoffMaxMs: 200, stableMs: 60_000, attachPollMs: 60, stopTimeoutMs: 3000, probeTimeoutMs: 1000, probeCacheMs: 0 },
      spawnChild: (_exe, args, fd) => {
        calls.push(args);
        const child = spawn(process.execPath, [DUMMY, String(port)], { stdio: ["ignore", fd, fd] });
        children.push(child);
        return child;
      },
    });
    try {
      await proc.init();
      await proc.start();
      await waitFor(() => calls.length === 1);
      expect(calls[0]).toEqual(["-p", String(port), "-s", state]);
      expect((await proc.status()).next_config).toMatchObject({ path: path.join(dir, "B.yml"), source: "statefile" });
      children[0].kill();
      await waitFor(() => calls.length === 2, 5000);
      expect(calls[1]).toEqual(["-p", String(port), "-s", state]);
    } finally {
      await proc.shutdown(true);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
