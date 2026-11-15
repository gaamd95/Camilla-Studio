import { describe, expect, it } from "vitest";
import {
  GENERAL_FIELDS,
  changeDeviceType,
  changeResamplerType,
  changeSincProfile,
  deviceFields,
  fieldsForDevice,
  fromDraft,
  getPath,
  normalize,
  parseDeviceList,
  parseFieldInput,
  parseSupportedTypes,
  resamplerFields,
  sameDevices,
  setPath,
  toDraft,
  validateDraft,
} from "../../src/devices/model.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";
import { realConfig } from "./fixtures.ts";

const keys = (fields: Array<{ key: string }>) => fields.map((f) => f.key);

describe("bozza <-> config", () => {
  for (const [name, make] of [
    ["sampleConfig", sampleConfig],
    ["Wasapi + Asio reale", realConfig],
  ] as const) {
    it(`round trip su ${name}`, () => {
      const config = make();
      const draft = toDraft(config);
      expect(draft).toEqual(config.devices);
      expect(draft).not.toBe(config.devices);
      expect(fromDraft(config, draft)).toEqual(config);
      expect(sameDevices(draft, config.devices)).toBe(true);
    });
  }

  it("la bozza è una copia: modificarla non tocca la config", () => {
    const config = realConfig();
    const draft = toDraft(config);
    (draft.capture as Record<string, unknown>).channels = 8;
    expect(config.devices.capture.channels).toBe(2);
  });

  it("fromDraft sostituisce solo devices", () => {
    const config = realConfig();
    const draft = setPath(toDraft(config) as unknown as Record<string, unknown>, "chunksize", 1024);
    const next = fromDraft(config, draft as unknown as typeof config.devices);
    expect(next.devices.chunksize).toBe(1024);
    expect(next.filters).toEqual(config.filters);
    expect(next.pipeline).toEqual(config.pipeline);
  });
});

describe("null = predefinito", () => {
  it("null e assente sono la stessa cosa", () => {
    const config = realConfig();
    const draft = toDraft(config);
    delete (draft as unknown as Record<string, unknown>).queuelimit;
    delete (draft.capture as Record<string, unknown>).polling;
    expect(sameDevices(draft, config.devices)).toBe(true);
  });

  it("le etichette tutte vuote equivalgono a nessuna etichetta", () => {
    expect(normalize({ labels: [null, ""] })).toEqual({});
    expect(normalize({ labels: ["a", null] })).toEqual({ labels: ["a", null] });
  });

  it("un campo svuotato diventa null, un valore diverso rende la bozza diversa", () => {
    expect(parseFieldInput(GENERAL_FIELDS[2], "")).toEqual({ ok: true, value: null });
    const config = realConfig();
    const draft = setPath(toDraft(config) as unknown as Record<string, unknown>, "queuelimit", 8);
    expect(sameDevices(draft as unknown as typeof config.devices, config.devices)).toBe(false);
  });

  it("numeri con la virgola e interi", () => {
    const rate = GENERAL_FIELDS.find((f) => f.key === "rate_measure_interval")!;
    expect(parseFieldInput(rate, "0,5")).toEqual({ ok: true, value: 0.5 });
    const chunk = GENERAL_FIELDS.find((f) => f.key === "chunksize")!;
    expect(parseFieldInput(chunk, "2048.5").ok).toBe(false);
    expect(parseFieldInput(chunk, "abc").ok).toBe(false);
  });
});

describe("campi per tipo", () => {
  it("Wasapi: exclusive e polling su entrambi i lati, loopback solo in cattura", () => {
    const capture = keys(deviceFields("capture", "Wasapi"));
    const playback = keys(deviceFields("playback", "Wasapi"));
    expect(capture).toEqual(["device", "channels", "format", "exclusive", "loopback", "polling"]);
    expect(playback).toEqual(["device", "channels", "format", "exclusive", "polling"]);
  });

  it("Asio: dispositivo, canali e formato", () => {
    expect(keys(deviceFields("playback", "Asio"))).toEqual(["device", "channels", "format"]);
    expect(keys(deviceFields("capture", "Asio"))).toEqual(["device", "channels", "format"]);
  });

  it("file e stream", () => {
    expect(keys(deviceFields("capture", "RawFile"))).toContain("skip_bytes");
    expect(keys(deviceFields("capture", "WavFile"))).toEqual(["filename", "extra_samples"]);
    expect(keys(deviceFields("playback", "File"))).toContain("wav_header");
    expect(keys(deviceFields("playback", "Stdout"))).toEqual(["channels", "format"]);
  });

  it("il formato è obbligatorio dove il tipo lo richiede, facoltativo con Wasapi/Asio", () => {
    expect(deviceFields("capture", "Alsa").find((f) => f.key === "format")?.required).toBe(true);
    expect(deviceFields("capture", "Wasapi").find((f) => f.key === "format")?.required).toBeFalsy();
  });

  it("generatore di segnale: niente frequenza per il rumore bianco", () => {
    const sine = { type: "SignalGenerator", channels: 2, signal: { type: "Sine", freq: 1000, level: -20 } };
    expect(keys(fieldsForDevice("capture", sine))).toContain("signal.freq");
    const noise = { ...sine, signal: { type: "WhiteNoise", level: -20 } };
    expect(keys(fieldsForDevice("capture", noise))).not.toContain("signal.freq");
  });

  it("generali: tutti i campi previsti", () => {
    expect(keys([...GENERAL_FIELDS])).toEqual([
      "samplerate",
      "chunksize",
      "queuelimit",
      "silence_threshold",
      "silence_timeout",
      "stop_on_rate_change",
      "rate_measure_interval",
      "multithreaded",
      "worker_threads",
      "volume_ramp_time",
      "volume_limit",
    ]);
  });

  it("percorsi annidati", () => {
    const obj = { signal: { freq: 10 } };
    expect(getPath(obj, "signal.freq")).toBe(10);
    expect(getPath(obj, "signal.level")).toBeUndefined();
    expect(setPath(obj, "signal.level", -3)).toEqual({ signal: { freq: 10, level: -3 } });
    expect(obj).toEqual({ signal: { freq: 10 } });
  });
});

describe("cambio di tipo", () => {
  it("da Wasapi ad Asio tiene canali ed etichette e azzera il dispositivo", () => {
    const old = { ...realConfig().devices.capture, labels: ["L", "R"], exclusive: true };
    const next = changeDeviceType("capture", old, "Asio");
    expect(next.type).toBe("Asio");
    expect(next.channels).toBe(2);
    expect(next.labels).toEqual(["L", "R"]);
    expect(next.device).toBeNull();
    expect("exclusive" in next).toBe(false);
  });

  it("verso un file chiede nome e formato, senza dispositivo", () => {
    const next = changeDeviceType("playback", realConfig().devices.playback, "File");
    expect(next).toMatchObject({ type: "File", channels: 4, filename: "", format: "S32_LE" });
    expect("device" in next).toBe(false);
  });

  it("WavFile non ha canali; il generatore parte con una sinusoide", () => {
    expect("channels" in changeDeviceType("capture", { type: "Wasapi", channels: 2 }, "WavFile")).toBe(false);
    expect(changeDeviceType("capture", { type: "Wasapi", channels: 2 }, "SignalGenerator").signal).toEqual({
      type: "Sine",
      freq: 1000,
      level: -20,
    });
  });
});

describe("resampler", () => {
  it("campi secondo tipo e profilo", () => {
    expect(resamplerFields(null)).toEqual([]);
    expect(keys(resamplerFields(changeResamplerType("AsyncSinc")))).toEqual(["profile"]);
    expect(resamplerFields(changeResamplerType("Synchronous"))).toEqual([]);
    expect(keys(resamplerFields(changeResamplerType("AsyncPoly")))).toEqual(["interpolation"]);
    const custom = changeSincProfile({ type: "AsyncSinc", profile: "Fast" }, "Custom");
    expect(keys(resamplerFields(custom))).toEqual(["profile", "sinc_len", "oversampling_factor", "interpolation", "window", "f_cutoff"]);
    expect(changeSincProfile(custom, "Accurate")).toEqual({ type: "AsyncSinc", profile: "Accurate" });
  });

  it("nessun errore per il Custom senza profile", () => {
    const draft = { ...toDraft(realConfig()), resampler: changeSincProfile({ type: "AsyncSinc" }, "Custom") as never };
    expect(validateDraft(draft)).toEqual({});
  });
});

describe("validazione locale", () => {
  it("la config reale è valida", () => {
    expect(validateDraft(toDraft(realConfig()))).toEqual({});
    expect(validateDraft(toDraft(sampleConfig()))).toEqual({});
  });

  it("segnala campi obbligatori, minimi e canali", () => {
    const draft = toDraft(realConfig());
    (draft as unknown as Record<string, unknown>).chunksize = 0;
    (draft.playback as Record<string, unknown>).channels = null;
    (draft.capture as Record<string, unknown>).labels = ["a", "b", "c"];
    const errors = validateDraft(draft);
    expect(errors.chunksize).toMatch(/minimo/);
    expect(errors["playback.channels"]).toBe("obbligatorio");
    expect(errors["capture.labels"]).toBeDefined();
  });

  it("frequenza di cattura diversa senza resampler", () => {
    const draft = { ...toDraft(realConfig()), capture_samplerate: 48000 };
    expect(validateDraft(draft)["resampler.type"]).toBeDefined();
    const ok = { ...draft, resampler: changeResamplerType("AsyncSinc") as never };
    expect(validateDraft(ok)).toEqual({});
  });
});

describe("risposte del websocket", () => {
  it("elenco dei dispositivi e dei tipi", () => {
    expect(parseDeviceList([["USB Audio ASIO", "USB Audio ASIO"], ["a", "Desc"]])).toEqual([
      { value: "USB Audio ASIO", label: "USB Audio ASIO" },
      { value: "a", label: "Desc" },
    ]);
    expect(parseDeviceList(null)).toEqual([]);
    expect(parseSupportedTypes([["File", "Wasapi"], ["RawFile", "Asio"]])).toEqual({
      playback: ["File", "Wasapi"],
      capture: ["RawFile", "Asio"],
    });
    expect(parseSupportedTypes("x")).toBeNull();
  });
});
