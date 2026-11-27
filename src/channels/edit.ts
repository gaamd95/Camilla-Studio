import { withStudioAppended } from "../eq/edit.ts";
import type { CamillaConfig, GainParameters } from "../types/camilla.ts";

export const CH_GAIN_MIN_DB = -60;
export const CH_GAIN_MAX_DB = 12;

/** Primo nome libero `gain_<canale>` (canale a partire da 1). */
export function ownGainName(config: CamillaConfig, channel: number): string {
  const filters = config.filters ?? {};
  const base = `gain_${channel + 1}`;
  if (!(base in filters)) return base;
  for (let i = 2; ; i++) if (!(`${base}_${i}` in filters)) return `${base}_${i}`;
}

/** Cambia alcuni parametri del Gain `name` (che deve esistere). */
export function withGainParams(config: CamillaConfig, name: string, patch: Partial<GainParameters>): CamillaConfig {
  const filter = config.filters![name];
  const parameters = { ...(filter.parameters as GainParameters), ...patch };
  return { ...config, filters: { ...config.filters, [name]: { ...filter, parameters } as typeof filter } };
}

/** Aggiunge un Gain a 0 dB per il solo canale, nello step di Studio di quel canale. */
export function addOwnGain(config: CamillaConfig, channel: number): { config: CamillaConfig; name: string } {
  const name = ownGainName(config, channel);
  return {
    name,
    config: withStudioAppended(
      {
        ...config,
        filters: {
          ...(config.filters ?? {}),
          [name]: { type: "Gain", description: null, parameters: { gain: 0, inverted: false, mute: false, scale: "dB" } },
        },
      },
      [channel],
      name,
    ),
  };
}
