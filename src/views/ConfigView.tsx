import { useEffect, useRef } from "react";
import { configsApi } from "../api/configs.ts";
import {
  activeConfigName,
  duplicate,
  effectiveMeta,
  loadIntoCamilla,
  refreshLists,
  remove,
  removeCoeff,
  rename,
  renameToYml,
  restore,
  saveAs,
  saveToActive,
  setMetaDraft,
  uploadCoeff,
  useConfigFiles,
  useUnsaved,
} from "../state/configFiles.ts";
import { locale, t } from "../i18n/index.ts";
import { useStudio } from "../state/store.ts";
import { userText } from "../config/descriptionMarkers.ts";
import "./config.css";

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(locale())} kB`;

const formatTime = (ms: number) =>
  new Date(ms).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });

export function ConfigView() {
  const { configs, backups, coeffs, busy, error, metaDraft } = useConfigFiles();
  const config = useStudio((s) => s.config);
  const configPath = useStudio((s) => s.configPath);
  const connected = useStudio((s) => s.connection === "open");
  const unsaved = useUnsaved();
  const fileInput = useRef<HTMLInputElement>(null);
  const activeName = activeConfigName(configPath);
  const meta = effectiveMeta(config, metaDraft);

  useEffect(() => {
    void refreshLists();
  }, [configPath]);

  return (
    <div className="config-view">
      {error && <p className="cfg-error">{error}</p>}

      <section className="panel cfg-panel cfg-wide">
        <header className="panel-head">
          <h2>{t("Config di lavoro")}</h2>
          <span className="panel-sub">{activeName ? t("da {name}", { name: activeName }) : t("nessun file attivo")}</span>
          {unsaved && <span className="cfg-pill">{t("Modifiche non salvate")}</span>}
        </header>
        <p className="panel-note">
          {t("È la configurazione che CamillaDSP sta usando ora: le modifiche (EQ, nomi dei canali) sono già attive ma restano solo in memoria finché non le salvi su file.")}
        </p>
        <div className="cfg-fields">
          <label className="eq-field">
            <span>{t("Titolo")}</span>
            <input
              className="eq-input cfg-input"
              value={meta.title ?? ""}
              disabled={!config}
              onChange={(e) => setMetaDraft({ title: e.target.value })}
            />
          </label>
          <label className="eq-field">
            <span>{t("Descrizione")}</span>
            <input
              className="eq-input cfg-input"
              value={meta.description ?? ""}
              disabled={!config}
              onChange={(e) => setMetaDraft({ description: e.target.value })}
            />
          </label>
        </div>
        <div className="cfg-actions">
          <button type="button" className="ghost-button cfg-primary" disabled={!connected || !config || busy} onClick={() => void saveToActive()}>
            {t("Salva")}
          </button>
          <button type="button" className="ghost-button" disabled={!connected || !config || busy} onClick={() => void saveAs()}>
            {t("Salva con nome…")}
          </button>
        </div>
      </section>

      <section className="panel cfg-panel cfg-wide">
        <header className="panel-head">
          <h2>{t("Config salvate")}</h2>
          <span className="panel-sub">{t("{n} file", { n: configs.length })}</span>
        </header>
        {configs.length === 0 ? (
          <p className="panel-note">{t("Nessun file .yml nella cartella delle config.")}</p>
        ) : (
          <ul className="cfg-list">
            {configs.map((c) => (
              <li key={c.name} className="cfg-row" data-active={c.active}>
                <div className="cfg-main">
                  <span className="cfg-name">
                    {c.name}
                    {c.active && <span className="cfg-badge">{t("attiva")}</span>}
                    {!c.valid && <span className="cfg-badge cfg-bad">{t("non leggibile")}</span>}
                    {c.extensionless && (
                      <span className="cfg-badge" title={t("Salvata senza estensione (ad esempio da CamillaGUI): si può caricare e scaricare; per modificarla rinominala in .yml.")}>
                        {t("salvata senza estensione")}
                      </span>
                    )}
                  </span>
                  <span className="cfg-meta">
                    {c.title ? `${c.title} · ` : ""}
                    {userText(c.description) ? `${userText(c.description)} · ` : ""}
                    {formatSize(c.size)} · {formatTime(c.mtime)}
                  </span>
                </div>
                <div className="cfg-row-actions">
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={!connected || busy || !c.valid}
                    onClick={() => void loadIntoCamilla(c.name, unsaved)}
                  >
                    {t("Carica in CamillaDSP")}
                  </button>
                  {c.extensionless && (
                    <button type="button" className="ghost-button cfg-primary" disabled={busy} onClick={() => void renameToYml(c.name)}>
                      {t("Rinomina in .yml")}
                    </button>
                  )}
                  {!c.extensionless && (
                  <>
                  <button type="button" className="ghost-button" disabled={busy} onClick={() => void duplicate(c.name)}>
                    {t("Duplica")}
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy || c.active}
                    title={c.active ? t("La config attiva non si può rinominare") : undefined}
                    onClick={() => void rename(c.name)}
                  >
                    {t("Rinomina")}
                  </button>
                  </>
                  )}
                  <a className="ghost-button cfg-link" href={configsApi.downloadUrl(c.name)} download={c.name}>
                    {t("Scarica")}
                  </a>
                  {!c.extensionless && (
                  <button
                    type="button"
                    className="ghost-button danger"
                    disabled={busy || c.active}
                    title={c.active ? t("La config attiva non si può eliminare") : undefined}
                    onClick={() => void remove(c.name)}
                  >
                    {t("Elimina")}
                  </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel cfg-panel">
        <header className="panel-head">
          <h2>{t("Backup")}</h2>
          <span className="panel-sub">{t("ultimi 20 per file")}</span>
        </header>
        {backups.length === 0 ? (
          <p className="panel-note">
            {t("Prima di ogni sovrascrittura, rinomina o eliminazione Studio salva qui una copia del file.")}
          </p>
        ) : (
          <ul className="cfg-list cfg-scroll">
            {backups.map((b) => (
              <li key={b.file} className="cfg-row">
                <div className="cfg-main">
                  <span className="cfg-name">{b.name}</span>
                  <span className="cfg-meta">
                    {formatTime(b.at)} · {formatSize(b.size)}
                  </span>
                </div>
                <button type="button" className="ghost-button" disabled={busy} onClick={() => void restore(b)}>
                  {t("Ripristina")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel cfg-panel">
        <header className="panel-head">
          <h2>{t("Coefficienti")}</h2>
          <span className="panel-sub">{t("{n} file", { n: coeffs.length })}</span>
          <button
            type="button"
            className="ghost-button cfg-push"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            {t("Carica file…")}
          </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept=".wav,.raw,.txt,.dat,.csv,.pcm,.f32,.f64,.s16,.s24,.s32"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void uploadCoeff(file);
            }}
          />
        </header>
        {coeffs.length === 0 ? (
          <p className="panel-note">{t("Nessun file nella cartella dei coefficienti.")}</p>
        ) : (
          <ul className="cfg-list cfg-scroll">
            {coeffs.map((f) => (
              <li key={f.name} className="cfg-row">
                <div className="cfg-main">
                  <span className="cfg-name">{f.name}</span>
                  <span className="cfg-meta">
                    {formatSize(f.size)} · {formatTime(f.mtime)}
                  </span>
                </div>
                <button type="button" className="ghost-button danger" disabled={busy} onClick={() => void removeCoeff(f.name)}>
                  {t("Elimina")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
