import type { IncomingHttpHeaders } from "node:http";
import { EN } from "./i18n-en.ts";

/**
 * Messaggi del server per l'utente (corpi di errore REST, pagina di cortesia, ecc.).
 * - Il testo italiano è la chiave; l'inglese sta in i18n-en.ts. Senza header (o con lang diversa da "en") resta italiano.
 * - Il client manda `X-Studio-Lang: it|en` (e `?lang=` sul websocket).
 * - Segnaposto {x}. msg() accetta anche un messaggio già interpolato (es. err.message): lo riconosce dal modello.
 * - I log (studio.log, console) NON passano di qui: restano italiani.
 */
export type ServerLang = "it" | "en";
export const LANG_HEADER = "x-studio-lang";

type ReqLike = { headers?: IncomingHttpHeaders; url?: string; raw?: { url?: string } } | null | undefined;

export function langOf(req: ReqLike): ServerLang {
  const h = req?.headers?.[LANG_HEADER];
  const v = Array.isArray(h) ? h[0] : h;
  if (v === "en" || v === "it") return v;
  const url = req?.raw?.url ?? req?.url;
  if (url && url.includes("lang=")) {
    try {
      const q = new URL(url, "http://x").searchParams.get("lang");
      if (q === "en" || q === "it") return q;
    } catch {
      /* ignorato */
    }
  }
  return "it";
}

interface Pattern {
  re: RegExp;
  en: string;
  names: string[];
  weight: number;
}

const patterns: Pattern[] = Object.entries(EN)
  .filter(([it]) => /\{\w+\}/.test(it))
  .map(([it, en]) => {
    const names: string[] = [];
    const src = it
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        names.push(m[1]);
        return "(.*?)";
      })
      .join("");
    return { re: new RegExp(`^${src}$`, "s"), en, names, weight: it.replace(/\{\w+\}/g, "").length };
  })
  .sort((a, b) => b.weight - a.weight);

function fill(s: string, vars?: Record<string, string | number>): string {
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Traduce nella lingua della richiesta. Italiano: identico all'originale (con i segnaposto riempiti). */
export function msg(req: ReqLike, it: string, vars?: Record<string, string | number>): string {
  if (langOf(req) !== "en") return fill(it, vars);
  const direct = EN[it];
  if (direct !== undefined) return fill(direct, vars);
  if (!vars) {
    for (const p of patterns) {
      const m = p.re.exec(it);
      if (m) return fill(p.en, Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]])));
    }
  }
  return fill(it, vars);
}
