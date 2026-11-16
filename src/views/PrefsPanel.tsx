import { useState } from "react";
import { setLang, t, useLang } from "../i18n/index.ts";
import type { Lang } from "../i18n/index.ts";
import { START_VIEW_OPTIONS, isViewId, readStartView, writeStartView } from "../state/startView.ts";

/** Preferenze che valgono solo per questo browser/dispositivo. */
export function PrefsPanel() {
  const [start, setStart] = useState(() => readStartView());
  const lang = useLang((s) => s.lang);
  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>{t("Preferenze di questa interfaccia")}</h2>
        <span className="panel-sub">{t("solo per questo dispositivo")}</span>
      </header>
      <label className="gr-meta">
        <span>{t("Pagina iniziale")}</span>
        <select
          className="eq-input"
          value={start}
          onChange={(e) => {
            if (!isViewId(e.target.value)) return;
            setStart(e.target.value);
            writeStartView(e.target.value);
          }}
        >
          {START_VIEW_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="panel-note">{t("È la pagina che si apre all'avvio di Studio su questo browser.")}</p>
      <label className="gr-meta">
        <span>{t("Lingua")}</span>
        <select className="eq-input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          <option value="it">Italiano</option>
          <option value="en">English</option>
        </select>
      </label>
    </section>
  );
}
