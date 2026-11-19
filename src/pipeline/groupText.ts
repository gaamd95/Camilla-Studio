// Camilla Studio - testi dei blocchi raggruppati (vista elenco e grafo).

import { t } from "../i18n/index.ts";
import type { CamillaConfig, DelayParameters, GainParameters } from "../types/camilla.ts";
import { filterCategory } from "./groups.ts";
import type { FilterCategory } from "./groups.ts";

/** Chiavi da tradurre con `t()` al momento del disegno. */
export const CATEGORY_LABEL: Record<FilterCategory, string> = {
  crossover: "Crossover",
  eq: "EQ",
  dyn: "Ritardo e guadagno",
  fir: "FIR",
  other: "Altro",
};

export const CATEGORY_GLYPH: Record<FilterCategory, string> = { crossover: "⫽", eq: "∿", dyn: "⏱", fir: "▤", other: "•" };

/** Titolo del blocco: "Crossover + EQ" quando ci sono sia HP/LP sia campane. */
export function groupTitle(config: CamillaConfig, category: FilterCategory, names: readonly string[]): string {
  if (category === "eq" && names.some((n) => filterCategory(config.filters?.[n]) === "crossover")) return `${t("Crossover")} + EQ`;
  return t(CATEGORY_LABEL[category]);
}

/** Riassunto a parole dei filtri senza curva (ritardi, guadagni, FIR). */
export function groupSummary(config: CamillaConfig, names: readonly string[]): string {
  const parts: string[] = [];
  for (const name of names) {
    const f = config.filters?.[name];
    if (f?.type === "Delay") {
      const p = f.parameters as DelayParameters;
      parts.push(`${p.delay} ${p.unit ?? "ms"}`);
    } else if (f?.type === "Gain") {
      const p = f.parameters as GainParameters;
      const gain = p.gain ?? 0;
      let text = (p.scale ?? "dB") === "dB" ? `${gain > 0 ? "+" : gain < 0 ? "−" : ""}${Math.abs(gain).toFixed(1)} dB` : `×${gain}`;
      if (p.inverted) text += ` · ${t("inv")}`;
      if (p.mute) text += ` · ${t("muto")}`;
      parts.push(text);
    } else if (f?.type === "Conv") {
      const file = String((f.parameters as { filename?: unknown }).filename ?? "");
      parts.push(file ? (file.split(/[\\/]/).pop() ?? file) : "FIR");
    }
  }
  return parts.join(" · ");
}
