import { setLang, t, useLang } from "../i18n/index.ts";

/** Selettore IT / EN nella barra in alto. */
export function LangSwitch() {
  const lang = useLang((s) => s.lang);
  return (
    <div className="lang-switch" role="group" aria-label={t("Lingua")}>
      {(["it", "en"] as const).map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
