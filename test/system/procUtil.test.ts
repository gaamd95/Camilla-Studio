import { describe, expect, it } from "vitest";
import { imageFromPath, processImageName } from "../../server/services/procUtil.ts";

describe("nome dell'eseguibile di un processo", () => {
  it("riduce il percorso al nome del file", () => {
    expect(imageFromPath("/opt/hostedtoolcache/node/24.0.0/x64/bin/node\n")).toBe("node");
    expect(imageFromPath("/usr/local/bin/camilladsp (deleted)")).toBe("camilladsp");
    expect(imageFromPath("C:\\camilladsp\\camilladsp.exe")).toBe("camilladsp.exe");
    expect(imageFromPath("camilladsp")).toBe("camilladsp");
    expect(imageFromPath("  ")).toBeNull();
  });

  it("riconosce il processo corrente come node", () => {
    expect(processImageName(process.pid)).toMatch(/^node(\.exe)?$/i);
  });

  it("PID non validi o inesistenti", () => {
    expect(processImageName(0)).toBeNull();
    expect(processImageName(-1)).toBeNull();
    expect(processImageName(2 ** 22 + 12345)).toBeNull();
  });
});
