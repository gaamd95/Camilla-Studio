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
  // un blocco con un filtro solo si chiama come il filtro (più chiaro di "EQ")
  if (names.length === 1) return names[0];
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

const signedDb = (g: number) => `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.abs(g).toFixed(1)} dB`;

/**
 * Valori principali di un filtro in una riga (tabella dei filtri): frequenza, guadagno e Q per
 * gli EQ, frequenza e ordine per i crossover; ritardi, guadagni e FIR come nei blocchi.
 */
export function filterValues(config: CamillaConfig, name: string): string {
  const f = config.filters?.[name];
  if (!f) return "";
  if (f.type === "Delay" || f.type === "Gain" || f.type === "Conv") return groupSummary(config, [name]);
  const p = (f.parameters ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof p.freq === "number") parts.push(`${p.freq} Hz`);
  if (typeof p.gain === "number") parts.push(signedDb(p.gain));
  if (typeof p.q === "number") parts.push(`Q ${p.q}`);
  else if (typeof p.bandwidth === "number") parts.push(`${p.bandwidth} oct`);
  else if (typeof p.slope === "number") parts.push(`${p.slope} dB/oct`);
  if (typeof p.order === "number") parts.push(t("ordine {n}", { n: p.order }));
  return parts.join(" · ");
}

/** "1 filtro" / "N filtri". */
export const filterCount = (n: number): string => (n === 1 ? t("1 filtro") : t("{n} filtri", { n }));
