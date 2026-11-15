import { useState } from "react";
import { START_VIEW_OPTIONS, isViewId, readStartView, writeStartView } from "../state/startView.ts";

/** Preferenze che valgono solo per questo browser/dispositivo. */
export function PrefsPanel() {
  const [start, setStart] = useState(() => readStartView());
  return (
    <section className="panel sys-panel">
      <header className="panel-head">
        <h2>Preferenze di questa interfaccia</h2>
        <span className="panel-sub">solo per questo dispositivo</span>
      </header>
      <label className="gr-meta">
        <span>Pagina iniziale</span>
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
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <p className="panel-note">È la pagina che si apre all'avvio di Studio su questo browser.</p>
    </section>
  );
}
