// Camilla Studio - pannello Filtri della Pipeline: tutti i filtri definiti,
// dove sono usati, e le azioni per riusarli, spostarli o eliminarli.

import { useEffect, useMemo, useState } from "react";
import { typeLabel } from "../filters/catalog.ts";
import type { Params } from "../filters/catalog.ts";
import {
  deleteUnusedFilters,
  filterInventory,
  moveFilterBetweenSteps,
  stepsAccepting,
} from "../filters/usage.ts";
import type { FilterEntry } from "../filters/usage.ts";
import { addFilterToStep, deleteFilterEverywhere, duplicateFilter, renameFilter } from "../pipeline/edit.ts";
import { applyStructural } from "../state/eq.ts";
import { askConfirm, useDialogs } from "../state/dialogs.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, FilterStep } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";
import "./filters.css";

type Show = "all" | "unused";

export interface FiltersPanelProps {
  onClose: () => void;
  /** Modifiche non ammesse (pipeline bloccata). */
  locked?: boolean;
}

function stepLabel(config: CamillaConfig, index: number, outLabel: (c: number) => string): string {
  const step = config.pipeline?.[index] as FilterStep | undefined;
  const channels = step?.channels;
  const where = channels == null ? t("tutti") : channels.map(outLabel).join(", ");
  return t("Step {n} · {channels}", { n: index + 1, channels: where });
}

function NameInput({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const done = () => {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else setDraft(value);
  };
  return (
    <label className="eq-field fp-name">
      <span>{t("Nome")}</span>
      <input
        className="eq-input"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(value);
          }
        }}
      />
    </label>
  );
}

interface RowProps {
  config: CamillaConfig;
  entry: FilterEntry;
  open: boolean;
  locked: boolean;
  outLabel: (c: number) => string;
  onToggle: () => void;
  onRenamed: (to: string) => void;
  onMessage: (text: string) => void;
}

function FilterRow({ config, entry, open, locked, outLabel, onToggle, onRenamed, onMessage }: RowProps) {
  const { name } = entry;
  const filter = config.filters?.[name];
  const accepting = stepsAccepting(config, name);
  const [moveFrom, setMoveFrom] = useState<number>(entry.steps[0] ?? -1);
  useEffect(() => {
    if (!entry.steps.includes(moveFrom)) setMoveFrom(entry.steps[0] ?? -1);
  }, [entry.steps, moveFrom]);

  const usage =
    entry.state === "used" ? (
      <span className="fp-usage">
        {entry.steps.map((s) => t("Step {n}", { n: s + 1 })).join(", ")}
        {entry.outputs.length > 0 && ` · ${entry.outputs.map(outLabel).join(", ")}`}
      </span>
    ) : entry.state === "parked" ? (
      <span className="fp-badge" data-state="parked" title={t("Filtro dell'EQ in bypass: si riattiva dalla pagina EQ")}>
        {t("EQ in bypass")}
      </span>
    ) : (
      <span className="fp-badge" data-state="unused" title={t("Definito nella config ma non usato da nessuno step: non elabora il suono")}>
        {t("non usato")}
      </span>
    );

  const remove = async () => {
    const where = entry.steps.map((s) => stepLabel(config, s, outLabel)).join("; ");
    const ok = await askConfirm({
      title: t("Eliminare il filtro \"{name}\"?", { name }),
      body:
        entry.steps.length > 0
          ? t("Viene tolto dalla config e da questi step: {where}. Gli step che restano vuoti spariscono.", { where })
          : t("Viene tolto dalla config."),
      confirmLabel: t("Elimina"),
      danger: true,
    });
    const current = useStudio.getState().config;
    if (ok && current) applyStructural(deleteFilterEverywhere(current, name));
  };

  return (
    <li className="fp-row" data-state={entry.state} data-open={open}>
      <button type="button" className="fp-head" aria-expanded={open} onClick={onToggle}>
        <b className="fp-title">{name}</b>
        <small className="fp-type">{filter ? typeLabel(filter.type, filter.parameters as unknown as Params) : entry.type}</small>
        {usage}
      </button>
      {open && (
        <fieldset className="fp-actions" disabled={locked}>
          <NameInput
            value={name}
            disabled={locked}
            onCommit={(to) => {
              const next = renameFilter(config, name, to);
              if (!next) {
                onMessage(t("Nome non valido o già usato da un altro filtro o processor"));
                return;
              }
              applyStructural(next);
              onRenamed(to);
            }}
          />
          {accepting.length > 0 && (
            <label className="eq-field">
              <span>{t("Aggiungi allo step")}</span>
              <select
                className="eq-input"
                value=""
                onChange={(e) => {
                  const to = Number(e.currentTarget.value);
                  applyStructural(addFilterToStep(config, to, name));
                }}
              >
                <option value="" disabled>
                  {t("scegli uno step…")}
                </option>
                {accepting.map((i) => (
                  <option key={i} value={i}>
                    {stepLabel(config, i, outLabel)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {entry.steps.length > 0 && accepting.length > 0 && (
            <div className="fp-move">
              {entry.steps.length > 1 && (
                <label className="eq-field">
                  <span>{t("Sposta da")}</span>
                  <select className="eq-input" value={moveFrom} onChange={(e) => setMoveFrom(Number(e.currentTarget.value))}>
                    {entry.steps.map((i) => (
                      <option key={i} value={i}>
                        {stepLabel(config, i, outLabel)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="eq-field">
                <span>{t("Sposta in")}</span>
                <select
                  className="eq-input"
                  value=""
                  onChange={(e) => {
                    const to = Number(e.currentTarget.value);
                    applyStructural(moveFilterBetweenSteps(config, moveFrom, to, name));
                  }}
                >
                  <option value="" disabled>
                    {t("scegli uno step…")}
                  </option>
                  {accepting.map((i) => (
                    <option key={i} value={i}>
                      {stepLabel(config, i, outLabel)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {accepting.length === 0 && entry.steps.length === 0 && (
            <p className="fp-note">{t("Nella pipeline non ci sono step di filtri: creane uno dalla vista elenco o collega il blocco nel grafo.")}</p>
          )}
          <div className="fp-buttons">
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                const r = duplicateFilter(config, name);
                if (r) {
                  applyStructural(r.config);
                  onMessage(t("Creato \"{name}\" (non usato): aggiungilo a uno step", { name: r.name }));
                }
              }}
            >
              {t("Duplica")}
            </button>
            <button type="button" className="ghost-button danger" onClick={() => void remove()}>
              {t("Elimina")}
            </button>
          </div>
        </fieldset>
      )}
    </li>
  );
}

export function FiltersPanel({ onClose, locked = false }: FiltersPanelProps) {
  const config = useStudio((s) => s.config);
  const playback = useChannelLabels("playback");
  const outLabel = (c: number) => playback[c] ?? `Out ${c + 1}`;
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // con un dialogo di conferma aperto, Esc chiude solo quello
      if (e.key === "Escape" && !useDialogs.getState().current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  const inventory = useMemo(() => (config ? filterInventory(config) : []), [config]);
  if (!config) return null;
  const unused = inventory.filter((f) => f.state === "unused");
  const shown = show === "unused" ? unused : inventory;

  const deleteUnused = async () => {
    const ok = await askConfirm({
      title: unused.length === 1 ? t("Eliminare il filtro non usato?") : t("Eliminare {n} filtri non usati?", { n: unused.length }),
      body: `${unused.map((f) => f.name).join(", ")}. ${t("I filtri dell'EQ in bypass restano. Si può annullare con Ctrl+Z.")}`,
      confirmLabel: t("Elimina"),
      danger: true,
    });
    const current = useStudio.getState().config;
    if (ok && current) applyStructural(deleteUnusedFilters(current));
  };

  return (
    <div className="pl-backdrop fp-backdrop" data-ui onClick={onClose} onPointerDown={(e) => e.stopPropagation()}>
      <section className="panel fp-panel" role="dialog" aria-modal="true" aria-label={t("Filtri")} onClick={(e) => e.stopPropagation()}>
        <header className="fp-header">
          <h2>{t("Filtri")}</h2>
          <span className="fp-count">{t("{n} definiti", { n: inventory.length })}</span>
          <span className="pl-spacer" />
          <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi")}>
            ✕
          </button>
        </header>
        <div className="chips fp-tabs" role="tablist" aria-label={t("Quali filtri")}>
          <button type="button" role="tab" className="chip" aria-selected={show === "all"} onClick={() => setShow("all")}>
            {t("Tutti")}
          </button>
          <button type="button" role="tab" className="chip" aria-selected={show === "unused"} onClick={() => setShow("unused")}>
            {t("Non usati")} ({unused.length})
          </button>
        </div>
        {locked && <p className="fp-note">{t("Pipeline bloccata: solo lettura")}</p>}
        <ul className="fp-list">
          {shown.map((entry) => (
            <FilterRow
              key={entry.name}
              config={config}
              entry={entry}
              open={open === entry.name}
              locked={locked}
              outLabel={outLabel}
              onToggle={() => setOpen(open === entry.name ? null : entry.name)}
              onRenamed={setOpen}
              onMessage={setMessage}
            />
          ))}
          {shown.length === 0 && (
            <li className="fp-empty">{show === "unused" ? t("Nessun filtro non usato.") : t("Nessun filtro definito.")}</li>
          )}
        </ul>
        {message && (
          <p className="fp-message" role="status">
            {message}
          </p>
        )}
        <footer className="fp-footer">
          <button type="button" className="ghost-button danger" disabled={locked || unused.length === 0} onClick={() => void deleteUnused()}>
            {t("Elimina i non usati")} ({unused.length})
          </button>
        </footer>
      </section>
    </div>
  );
}
