import { Fragment, useEffect } from "react";
import type { ReactNode } from "react";
import { useLang } from "./index.ts";

/** Rimonta l'interfaccia al cambio lingua, così ogni t() viene rivalutato. */
export function LangRoot({ children }: { children: () => ReactNode }) {
  const lang = useLang((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return <Fragment key={lang}>{children()}</Fragment>;
}
