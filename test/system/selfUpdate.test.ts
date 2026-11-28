// "Aggiorna ora": i passi con comandi finti (niente git, npm o vite veri).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SelfUpdate } from "../../server/services/selfUpdate.ts";
import type { CommandResult, RunCommand } from "../../server/services/selfUpdate.ts";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

interface Fake {
  dirty?: boolean;
  lockChanges?: boolean;
  onBranch?: boolean;
  fail?: "fetch" | "merge" | "npm" | "build";
}

function setup(fake: Fake = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "studio-selfupdate-"));
  roots.push(root);
  mkdirSync(path.join(root, ".git"));
  mkdirSync(path.join(root, "dist"));
  writeFileSync(path.join(root, "dist", "index.html"), "old");
  const calls: string[] = [];
  let moved = false;
  const ok = (output = ""): CommandResult => ({ code: 0, output });
  const run: RunCommand = async (file, args) => {
    const line = [path.basename(file), ...args].join(" ");
    calls.push(line);
    if (args[0] === "status") return ok(fake.dirty ? " M src/App.tsx\n" : "");
    if (args[0] === "fetch") return fake.fail === "fetch" ? { code: 1, output: "fatal: unable to access" } : ok();
    if (args[0] === "rev-parse" && args[1] === "HEAD") return ok(moved ? "new\n" : "old\n");
    if (args[0] === "rev-parse") return ok(moved && fake.lockChanges ? "lock-new\n" : "lock-old\n");
    if (args[0] === "symbolic-ref") return fake.onBranch === false ? { code: 1, output: "" } : ok("main\n");
    if (args[0] === "merge" || args[0] === "checkout") {
      if (fake.fail === "merge") return { code: 1, output: "fatal: Not possible to fast-forward" };
      moved = args.includes("old") ? false : true;
      return ok();
    }
    if (args[0] === "reset") {
      moved = false;
      return ok();
    }
    if (line.includes("npm")) return fake.fail === "npm" && moved ? { code: 1, output: "npm ERR!" } : ok();
    if (args.includes("build")) {
      if (fake.fail === "build") return { code: 1, output: "error during build" };
      mkdirSync(path.join(root, "dist.next"), { recursive: true });
      writeFileSync(path.join(root, "dist.next", "index.html"), "new");
      return ok("built");
    }
    return ok();
  };
  let restarted = 0;
  const updater = new SelfUpdate({ rootDir: root, run, platform: "linux", requestRestart: () => restarted++ });
  return { root, calls, updater, restarted: () => restarted };
}

async function settle(updater: SelfUpdate) {
  for (let i = 0; i < 200; i++) {
    const s = await updater.status();
    if (s.state === "failed" || s.state === "restarting") return s;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("update did not finish");
}

describe("SelfUpdate", () => {
  it("non aggiorna una copia senza .git o con modifiche locali", async () => {
    const dirty = setup({ dirty: true });
    expect(await dirty.updater.blocker()).toMatch(/modificati a mano/);
    await expect(dirty.updater.start("1.2.3")).rejects.toThrow(/modificati a mano/);
    const plain = setup();
    rmSync(path.join(plain.root, ".git"), { recursive: true });
    expect(await plain.updater.blocker()).toMatch(/non è una copia git/);
    const noRestart = new SelfUpdate({ rootDir: plain.root, run: async () => ({ code: 0, output: "" }) });
    expect((await noRestart.status()).supported).toBe(false);
  });

  it("va avanti fino al tag, ricostruisce in dist.next, scambia e riavvia", async () => {
    const { root, calls, updater, restarted } = setup();
    await updater.start("1.2.3");
    const s = await settle(updater);
    expect(s.state).toBe("restarting");
    expect(calls).toContain("git fetch --tags --force origin");
    expect(calls).toContain("git merge --ff-only --quiet v1.2.3");
    // lockfile uguale: niente npm ci
    expect(calls.some((c) => c.includes("npm"))).toBe(false);
    expect(readFileSync(path.join(root, "dist", "index.html"), "utf8")).toBe("new");
    expect(existsSync(path.join(root, "dist.next"))).toBe(false);
    await new Promise((r) => setTimeout(r, 1700));
    expect(restarted()).toBe(1);
  });

  it("senza ramo passa al tag; con il lockfile cambiato reinstalla le dipendenze", async () => {
    const { calls, updater } = setup({ onBranch: false, lockChanges: true });
    await updater.start("1.2.3");
    expect((await settle(updater)).state).toBe("restarting");
    expect(calls).toContain("git checkout --quiet v1.2.3");
    expect(calls).toContain("npm ci --no-audit --no-fund");
  });

  it("se la costruzione fallisce torna alla versione di prima e dist resta quella in uso", async () => {
    const { root, calls, updater, restarted } = setup({ fail: "build" });
    await updater.start("1.2.3");
    const s = await settle(updater);
    expect(s.state).toBe("failed");
    expect(s.error).toMatch(/resta la versione di prima/);
    expect(s.log.join("\n")).toContain("error during build");
    expect(calls).toContain("git reset --keep old");
    expect(readFileSync(path.join(root, "dist", "index.html"), "utf8")).toBe("old");
    expect(restarted()).toBe(0);
  });

  it("download non riuscito: nulla cambia", async () => {
    const { calls, updater } = setup({ fail: "fetch" });
    await updater.start("1.2.3");
    const s = await settle(updater);
    expect(s.state).toBe("failed");
    expect(s.error).toMatch(/download/);
    expect(calls.some((c) => c.startsWith("git merge") || c.startsWith("git checkout"))).toBe(false);
  });

  it("rifiuta versioni non valide e un secondo avvio", async () => {
    const { updater } = setup();
    await expect(updater.start("1.2.3; rm -rf /")).rejects.toThrow(/non valida/);
    await updater.start("1.2.3");
    await expect(updater.start("1.2.3")).rejects.toThrow(/già in corso/);
    await settle(updater);
  });
});
