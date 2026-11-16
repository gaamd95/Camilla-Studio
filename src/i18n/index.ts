/// <reference types="vite/client" />
import { create } from "zustand";

/**
 * Traduzioni minime senza librerie.
 * - Il testo italiano è la chiave: t("Salva") restituisce "Save" in inglese.
 * - Segnaposto: t("{n} canali", { n: 4 }).
 * - Dizionari inglesi in src/i18n/en/*.ts (un file per area), uniti qui sotto.
 * - Al cambio lingua l'intera App viene rimontata (key={lang} in main.tsx), quindi t() va chiamato
 *   durante il render, non in costanti di modulo.
 */
export type Lang = "it" | "en";
export const LANG_KEY = "camilla-studio.lang";

const modules = import.meta.glob<{ default: Record<string, string> }>("./en/*.ts", { eager: true });
export const EN: Record<string, string> = Object.assign({}, ...Object.values(modules).map((m: { default: Record<string, string> }) => m.default));

function initialLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === "it" || v === "en") return v;
  } catch {
    /* ignorato */
  }
  if (typeof document === "undefined") return "it"; // test e server: sempre italiano
  const nav = typeof navigator !== "undefined" ? navigator.language : "it";
  return nav.toLowerCase().startsWith("it") ? "it" : "en";
}

export const useLang = create<{ lang: Lang }>(() => ({ lang: initialLang() }));

export function setLang(lang: Lang): void {
  useLang.setState({ lang });
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* ignorato */
  }
  document.documentElement.lang = lang;
}

export function t(it: string, vars?: Record<string, string | number>): string {
  let s = useLang.getState().lang === "en" ? (EN[it] ?? it) : it;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Locale per numeri e date. */
export function locale(): string {
  return useLang.getState().lang === "en" ? "en-US" : "it-IT";
}

/** Separatore decimale della lingua: "1.5" → "1,5" in italiano. */
export function dec(s: string): string {
  return useLang.getState().lang === "en" ? s : s.replace(".", ",");
}

/** Header con la lingua dell'interfaccia: il server traduce i suoi messaggi di errore di conseguenza. */
export const LANG_HEADER = "X-Studio-Lang";

/** `init` di fetch con `X-Studio-Lang` aggiunto agli header già presenti. */
export function withLang(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  headers.set(LANG_HEADER, useLang.getState().lang);
  return { ...init, headers };
}
