import type { CamillaConfig } from "../../src/types/camilla.ts";
import { sampleConfig } from "../eq/sampleConfig.ts";

/** Configurazione di esempio: Wasapi (cavo virtuale) -> Asio (scheda USB). */
export function realConfig(): CamillaConfig {
  const config = sampleConfig();
  config.devices = {
    samplerate: 192000,
    chunksize: 2048,
    queuelimit: null,
    silence_threshold: null,
    silence_timeout: null,
    capture: {
      type: "Wasapi",
      channels: 2,
      device: "Loopback Output (Virtual Cable)",
      format: null,
      exclusive: null,
      loopback: false,
      polling: null,
      labels: null,
    },
    playback: { type: "Asio", channels: 4, device: "USB Audio ASIO", format: "S32_LE" },
    enable_rate_adjust: null,
    target_level: null,
    adjust_period: null,
    resampler: null,
    capture_samplerate: null,
    stop_on_rate_change: null,
    rate_measure_interval: null,
    volume_ramp_time: null,
    volume_limit: null,
    multithreaded: null,
    worker_threads: null,
  };
  return config;
}

