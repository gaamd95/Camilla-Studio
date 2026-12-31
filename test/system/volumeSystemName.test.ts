import { describe, expect, it } from "vitest";
import { volumeSystemName } from "../../src/api/system.ts";

describe("nome del sistema accanto al fader sincronizzato", () => {
  it("segue l'origine del volume", () => {
    expect(volumeSystemName("windows")).toBe("Windows");
    expect(volumeSystemName("pulse")).toBe("Linux");
    expect(volumeSystemName("coreaudio")).toBe("macOS");
  });
});
