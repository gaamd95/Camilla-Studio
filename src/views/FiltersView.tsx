// Camilla Studio - pagina Filtri (issue #8, prima #3): tutti i filtri definiti in una tabella,
// con ricerca, filtro per tipo, nuovo filtro, selezione multipla e azioni su più filtri.
// Ogni azione è una sola modifica della config (un solo Annulla).

import { useEffect, useMemo, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { FilterForm } from "../components/FilterForm.tsx";
import { ChannelPicker, Dialog } from "../components/PageDialog.tsx";
import { Help } from "../components/Help.tsx";
import { channelCounts } from "../eq/chain.ts";
import { nodeColor } from "../eq/plot.ts";
import { addFiltersToEntity, copyToChannels, createEntity, createFilter, deleteFilters, duplicateFilters, usageOf } from "../filters/batch.ts";
import type { CopyMode } from "../filters/batch.ts";
import { PALETTE, typeLabel } from "../filters/catalog.ts";
import type { Params } from "../filters/catalog.ts";
import { deleteUnusedFilters, filterInventory, moveFilterBetweenSteps, stepsAccepting } from "../filters/usage.ts";
import type { FilterEntry } from "../filters/usage.ts";
import { t } from "../i18n/index.ts";
import { stepName } from "../pipeline/entities.ts";
import { bypassState, setNodeBypass } from "../eq/edit.ts";
import { addFilterToStep, renameFilter } from "../pipeline/edit.ts";
import { filterValues } from "../pipeline/groupText.ts";
import { filterCategory } from "../pipeline/groups.ts";
import type { FilterCategory } from "../pipeline/groups.ts";
import { askConfirm } from "../state/dialogs.ts";
import { applyStructural, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useEditLock } from "../state/lock.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, FilterStep } from "../types/camilla.ts";
import "./filters.css";
import "./pipeline.css";

type Kind = "all" | "eq" | "crossover" | "dyn" | "fir" | "other" | "unused";
const KINDS: Array<{ id: Kind; label: string }> = [
  { id: "all", label: "Tutti" },
  { id: "eq", label: "EQ" },
  { id: "crossover", label: "Crossover" },
  { id: "dyn", label: "Ritardo e guadagno" },
  { id: "fir", label: "FIR" },
  { id: "other", label: "Altro" },
  { id: "unused", label: "Non usati" },
];

type Action = null | "new" | "entity" | "add" | "copy";

/** "3. Front L · Front L" oppure "3. Entità senza nome · tutti". */
function entityLabel(config: CamillaConfig, index: number, outLabel: (c: number) => string): string {
  const step = config.pipeline?.[index] as FilterStep | undefined;
  const channels = step?.channels == null ? t("tutti") : step.channels.map(outLabel).join(", ");
  return `${index + 1}. ${stepName(step) || t("Entità senza nome")} · ${channels}`;
}

const filterSteps = (config: CamillaConfig) => (config.pipeline ?? []).flatMap((s, i) => (s.type === "Filter" ? [i] : []));

// ---------------------------------------------------------------------------
// Riga della tabella
// ---------------------------------------------------------------------------

interface RowProps {
  config: CamillaConfig;
  entry: FilterEntry;
  category: FilterCategory;
  selected: boolean;
  open: boolean;
  locked: boolean;
  outLabel: (c: number) => string;
  onSelect: (event: ReactMouseEvent) => void;
  onToggle: () => void;
  onRenamed: (to: string) => void;
  onMessage: (text: string) => void;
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
    <label className="eq-field fv-name">
      <span>{t("Nome")}</span>
      <input
        className="eq-input"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setDraft(value);
        }}
      />
    </label>
  );
}

function FilterRow({ config, entry, category, selected, open, locked, outLabel, onSelect, onToggle, onRenamed, onMessage }: RowProps) {
  const { name } = entry;
  const filter = config.filters?.[name];
  const accepting = stepsAccepting(config, name);
  const values = filterValues(config, name);
  return (
    <li className="fv-row" data-open={open} data-selected={selected} data-state={entry.state}>
      <div className="fv-line">
        <input
          type="checkbox"
          className="fv-check"
          checked={selected}
          aria-label={t("Seleziona {name}", { name })}
          onChange={() => undefined}
          onClick={onSelect}
        />
        <button type="button" className="fv-main" aria-expanded={open} onClick={onToggle} title={t("Clic per modificare")}>
          <b className="fv-title">{name}</b>
          <span className="fv-type" data-category={category}>
            {filter ? t(typeLabel(filter.type, filter.parameters as unknown as Params)) : entry.type}
          </span>
          {values && <small className="fv-values">{values}</small>}
        </button>
        <span className="fv-usage">
          {entry.state === "used" ? (
            entry.steps.map((s) => {
              const step = config.pipeline?.[s] as FilterStep;
              const chans = step.channels ?? Array.from({ length: config.devices.playback.channels }, (_, i) => i);
              return (
                <span key={s} className="fv-where" title={entityLabel(config, s, outLabel)}>
                  {stepName(step) || t("Step {n}", { n: s + 1 })}
                  <span className="fv-dots" aria-hidden="true">
                    {chans.map((c) => (
                      <i key={c} style={{ background: nodeColor(c) }} />
                    ))}
                  </span>
                </span>
              );
            })
          ) : entry.state === "parked" ? (
            <span className="fp-badge" data-state="parked" title={t("Filtro in bypass: Riattiva lo rimette al suo posto nella catena")}>
              {t("in bypass")}
            </span>
          ) : (
            <span className="fp-badge" data-state="unused" title={t("Definito nella config ma non usato da nessuno step: non elabora il suono")}>
              {t("non usato")}
            </span>
          )}
        </span>
      </div>
      {open && filter && (
        <fieldset className="fv-details" disabled={locked}>
          <div className="fv-detail-row">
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
                <span>{t("Aggiungi all'entità")}</span>
                <select className="eq-input" value="" onChange={(e) => applyStructural(addFilterToStep(config, Number(e.currentTarget.value), name))}>
                  <option value="" disabled>
                    {t("scegli un'entità…")}
                  </option>
                  {accepting.map((i) => (
                    <option key={i} value={i}>
                      {entityLabel(config, i, outLabel)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {entry.steps.length === 1 && accepting.length > 0 && (
              <label className="eq-field">
                <span>{t("Sposta in")}</span>
                <select
                  className="eq-input"
                  value=""
                  onChange={(e) => applyStructural(moveFilterBetweenSteps(config, entry.steps[0], Number(e.currentTarget.value), name))}
                >
                  <option value="" disabled>
                    {t("scegli un'entità…")}
                  </option>
                  {accepting.map((i) => (
                    <option key={i} value={i}>
                      {entityLabel(config, i, outLabel)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {bypassState(config, name) !== "unsupported" && (
            <div className="fv-detail-row">
              <button
                type="button"
                className="ghost-button"
                aria-pressed={bypassState(config, name) === "bypassed"}
                onClick={() => {
                  const next = setNodeBypass(config, name, bypassState(config, name) !== "bypassed");
                  if (next) applyStructural(next);
                }}
              >
                {bypassState(config, name) === "bypassed" ? t("Riattiva") : t("Bypass")}
              </button>
              <small className="fp-note">
                {bypassState(config, name) === "bypassed"
                  ? t("In bypass: Riattiva lo rimette al suo posto nella catena.")
                  : t("Bypass spegne solo questo filtro, in tutte le entità che lo usano.")}
              </small>
            </div>
          )}
          {entry.steps.length > 1 && <small className="pl-shared">{t("Usato in più entità: la modifica vale per tutte")}</small>}
          <FilterForm name={name} kind="filter" type={filter.type} parameters={filter.parameters as unknown as Record<string, unknown>} />
        </fieldset>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Pagina
// ---------------------------------------------------------------------------

export function FiltersView() {
  const config = useStudio((s) => s.config);
  const past = useEq((s) => s.past.length);
  const future = useEq((s) => s.future.length);
  const locked = useEditLock((l) => l.locked);
  const playback = useChannelLabels("playback");
  const outLabel = (c: number) => playback[c] ?? `Out ${c + 1}`;
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [action, setAction] = useState<Action>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 7000);
    return () => clearTimeout(timer);
  }, [message]);

  const inventory = useMemo(() => (config ? filterInventory(config) : []), [config]);
  const categories = useMemo(() => {
    const out: Record<string, FilterCategory> = {};
    for (const e of inventory) out[e.name] = filterCategory(config?.filters?.[e.name]);
    return out;
  }, [inventory, config]);

  // la selezione segue la config: via i filtri che non esistono più (eliminati, rinominati)
  useEffect(() => {
    if (!config) return;
    setSelected((sel) => {
      const next = sel.filter((n) => config.filters?.[n]);
      return next.length === sel.length ? sel : next;
    });
  }, [config]);

  if (!config) {
    return (
      <section className="panel">
        <p className="eq-hint">{t("In attesa della configurazione di CamillaDSP…")}</p>
      </section>
    );
  }

  const q = search.trim().toLowerCase();
  const shown = inventory.filter((e) => {
    if (kind === "unused" && e.state !== "unused") return false;
    if (kind !== "all" && kind !== "unused" && categories[e.name] !== kind) return false;
    if (!q) return true;
    const f = config.filters?.[e.name];
    const label = f ? t(typeLabel(f.type, f.parameters as unknown as Params)) : "";
    return e.name.toLowerCase().includes(q) || label.toLowerCase().includes(q);
  });
  const unused = inventory.filter((e) => e.state === "unused");
  const outCount = channelCounts(config).at(-1) ?? config.devices.playback.channels;
  const allShownSelected = shown.length > 0 && shown.every((e) => selected.includes(e.name));
  // ordine della selezione = ordine della tabella (è l'ordine con cui finiscono nelle entità)
  const ordered = inventory.map((e) => e.name).filter((n) => selected.includes(n));

  const onSelect = (name: string, event: ReactMouseEvent) => {
    if (event.shiftKey && anchor) {
      const names = shown.map((e) => e.name);
      const a = names.indexOf(anchor);
      const b = names.indexOf(name);
      if (a >= 0 && b >= 0) {
        const range = names.slice(Math.min(a, b), Math.max(a, b) + 1);
        setSelected((sel) => [...new Set([...sel, ...range])]);
        return;
      }
    }
    setAnchor(name);
    setSelected((sel) => (sel.includes(name) ? sel.filter((n) => n !== name) : [...sel, name]));
  };

  const removeSelected = async () => {
    const uses = usageOf(config, ordered);
    const used = uses.filter((u) => u.steps.length > 0);
    const ok = await askConfirm({
      title: ordered.length === 1 ? t("Eliminare il filtro \"{name}\"?", { name: ordered[0] }) : t("Eliminare {n} filtri?", { n: ordered.length }),
      body:
        (used.length > 0
          ? t("Vengono tolti anche dalle entità che li usano: {where}. Le entità che restano vuote spariscono.", {
              where: used.map((u) => `${u.name} (${u.steps.map((s) => stepName(config.pipeline?.[s]) || t("Step {n}", { n: s + 1 })).join(", ")})`).join("; "),
            })
          : t("Nessuno è usato nella pipeline.")) +
        " " +
        t("Si può annullare con Ctrl+Z."),
      confirmLabel: t("Elimina"),
      danger: true,
    });
    const current = useStudio.getState().config;
    if (ok && current) {
      applyStructural(deleteFilters(current, ordered));
      setSelected([]);
    }
  };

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
    <div className="filters-view">
      <section className="panel fv-panel">
        <header className="eq-toolbar fv-toolbar">
          <button type="button" className="ghost-button dev-apply" disabled={locked} onClick={() => setAction("new")}>
            {t("+ Nuovo filtro")}
          </button>
          <input
            className="eq-input fv-search"
            type="search"
            value={search}
            placeholder={t("Cerca per nome o tipo")}
            aria-label={t("Cerca filtri")}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <Help label={t("Come si usa la pagina Filtri")}>
            {t("Tutti i filtri definiti nella config, usati o no. Clic sul nome per modificarne i parametri, rinominarlo o metterlo in un'entità.")}
            {t("Le caselle selezionano più filtri (Maiusc+clic per un intervallo): poi crea un'entità, aggiungili a un'entità, copiali su altri canali, duplicali o eliminali. Ogni azione si annulla con Ctrl+Z.")}
          </Help>
          <div className="eq-toolbar-spacer" />
          <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title={t("Annulla (Ctrl+Z)")}>
            ↶ {t("Annulla")}
          </button>
          <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title={t("Ripristina (Ctrl+Y)")}>
            ↷
          </button>
        </header>
        <div className="chips fv-kinds" role="tablist" aria-label={t("Tipo di filtro")}>
          {KINDS.map((k) => {
            const n = k.id === "all" ? inventory.length : k.id === "unused" ? unused.length : inventory.filter((e) => categories[e.name] === k.id).length;
            if (n === 0 && k.id !== "all") return null;
            return (
              <button key={k.id} type="button" role="tab" className="chip" aria-selected={kind === k.id} onClick={() => setKind(k.id)}>
                {t(k.label)} ({n})
              </button>
            );
          })}
        </div>
        {locked && <p className="fp-note">{t("Modifiche bloccate: solo lettura")}</p>}
        {message && (
          <p className="eq-banner" role="status">
            <span>{message}</span>
          </p>
        )}

        <div className="fv-selbar" data-active={selected.length > 0}>
          <label className="pl-check">
            <input
              type="checkbox"
              checked={allShownSelected}
              onChange={() =>
                setSelected((sel) =>
                  allShownSelected ? sel.filter((n) => !shown.some((e) => e.name === n)) : [...new Set([...sel, ...shown.map((e) => e.name)])],
                )
              }
            />
            {selected.length > 0 ? t("{n} selezionati", { n: selected.length }) : t("Seleziona tutti")}
          </label>
          {selected.length > 0 && (
            <fieldset className="fv-actions" disabled={locked}>
              <button type="button" className="ghost-button" onClick={() => setAction("entity")}>
                {t("Crea entità")}
              </button>
              <button type="button" className="ghost-button" disabled={filterSteps(config).length === 0} onClick={() => setAction("add")}>
                {t("Aggiungi a entità")}
              </button>
              <button type="button" className="ghost-button" onClick={() => setAction("copy")}>
                {t("Copia su canali")}
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  const res = duplicateFilters(config, ordered);
                  applyStructural(res.config);
                  setSelected(res.names);
                  setMessage(t("Create {n} copie (non usate): selezionate qui sotto", { n: res.names.length }));
                }}
              >
                {t("Duplica")}
              </button>
              <button type="button" className="ghost-button danger" onClick={() => void removeSelected()}>
                {t("Elimina")}
              </button>
              <button type="button" className="ghost-button" onClick={() => setSelected([])}>
                {t("Deseleziona")}
              </button>
            </fieldset>
          )}
        </div>

        <ul className="fv-list">
          {shown.map((entry) => (
            <FilterRow
              key={entry.name}
              config={config}
              entry={entry}
              category={categories[entry.name]}
              selected={selected.includes(entry.name)}
              open={open === entry.name}
              locked={locked}
              outLabel={outLabel}
              onSelect={(e) => onSelect(entry.name, e)}
              onToggle={() => setOpen(open === entry.name ? null : entry.name)}
              onRenamed={setOpen}
              onMessage={setMessage}
            />
          ))}
          {shown.length === 0 && <li className="fp-empty">{inventory.length === 0 ? t("Nessun filtro definito.") : t("Nessun filtro corrisponde alla ricerca.")}</li>}
        </ul>
        <footer className="fp-footer">
          <button type="button" className="ghost-button danger" disabled={locked || unused.length === 0} onClick={() => void deleteUnused()}>
            {t("Elimina i non usati")} ({unused.length})
          </button>
        </footer>
      </section>

      {action === "new" && (
        <NewFilterDialog
          config={config}
          onClose={() => setAction(null)}
          onCreated={(name) => {
            setAction(null);
            setKind("all");
            setSearch("");
            setOpen(name);
            setSelected([name]);
            setMessage(t("Creato \"{name}\" (non usato): mettilo in un'entità con «Aggiungi a entità» o «Crea entità»", { name }));
          }}
        />
      )}
      {action === "entity" && (
        <EntityDialog config={config} names={ordered} outCount={outCount} outLabel={outLabel} onClose={() => setAction(null)} />
      )}
      {action === "add" && <AddDialog config={config} names={ordered} outLabel={outLabel} onClose={() => setAction(null)} />}
      {action === "copy" && (
        <CopyDialog config={config} names={ordered} outCount={outCount} outLabel={outLabel} onClose={() => setAction(null)} onMessage={setMessage} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Finestre delle azioni
// ---------------------------------------------------------------------------

function DialogButtons({ onClose, onOk, okLabel, disabled }: { onClose: () => void; onOk: () => void; okLabel: string; disabled?: boolean }) {
  return (
    <div className="pl-dialog-actions">
      <button type="button" className="ghost-button" onClick={onClose}>
        {t("Annulla")}
      </button>
      <button type="button" className="ghost-button dev-apply" disabled={disabled} onClick={onOk}>
        {okLabel}
      </button>
    </div>
  );
}

const FILTER_ENTRIES = PALETTE.filter((p) => p.create.target === "filter");

function NewFilterDialog({ config, onClose, onCreated }: { config: CamillaConfig; onClose: () => void; onCreated: (name: string) => void }) {
  const [id, setId] = useState(FILTER_ENTRIES.find((p) => p.id === "peaking")?.id ?? FILTER_ENTRIES[0].id);
  const [name, setName] = useState("");
  const entry = FILTER_ENTRIES.find((p) => p.id === id)!;
  const groups = [...new Set(FILTER_ENTRIES.map((p) => p.group))];
  return (
    <Dialog title={t("Nuovo filtro")} onClose={onClose}>
      <label className="eq-field">
        <span>{t("Tipo")}</span>
        <select className="eq-input pl-dialog-input" value={id} onChange={(e) => setId(e.currentTarget.value)}>
          {groups.map((g) => (
            <optgroup key={g} label={t(g)}>
              {FILTER_ENTRIES.filter((p) => p.group === g).map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="pl-sub">{t(entry.hint)}</p>
      <label className="eq-field">
        <span>{t("Nome")}</span>
        <input className="eq-input pl-dialog-input" value={name} placeholder={entry.baseName} onChange={(e) => setName(e.currentTarget.value)} />
      </label>
      <DialogButtons
        onClose={onClose}
        okLabel={t("Crea")}
        onOk={() => {
          const res = createFilter(config, entry, name);
          if (!res) return;
          applyStructural(res.config);
          onCreated(res.name);
        }}
      />
    </Dialog>
  );
}

function EntityDialog({ config, names, outCount, outLabel, onClose }: { config: CamillaConfig; names: string[]; outCount: number; outLabel: (c: number) => string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [channels, setChannels] = useState<number[] | null>([0]);
  const pipeline = config.pipeline ?? [];
  const [at, setAt] = useState(pipeline.length);
  return (
    <Dialog title={t("Crea entità con {n} filtri", { n: names.length })} onClose={onClose}>
      <p className="pl-sub">{names.join(", ")}</p>
      <label className="eq-field">
        <span>{t("Nome")}</span>
        <input className="eq-input pl-dialog-input" value={name} placeholder={t("es. Front L")} onChange={(e) => setName(e.currentTarget.value)} />
      </label>
      <div className="eq-field">
        <span>{t("Canali")}</span>
        <ChannelPicker count={outCount} labels={outLabel} value={channels} onChange={setChannels} />
      </div>
      <label className="eq-field">
        <span>{t("Posizione nella pipeline")}</span>
        <select className="eq-input pl-dialog-input" value={at} onChange={(e) => setAt(Number(e.currentTarget.value))}>
          {pipeline.map((s, i) => (
            <option key={i} value={i}>
              {t("prima di {step}", { step: s.type === "Filter" ? entityLabel(config, i, outLabel) : `${i + 1}. ${s.type} ${s.name}` })}
            </option>
          ))}
          <option value={pipeline.length}>{t("in fondo")}</option>
        </select>
      </label>
      <DialogButtons
        onClose={onClose}
        okLabel={t("Crea")}
        disabled={channels !== null && channels.length === 0}
        onOk={() => {
          applyStructural(createEntity(config, names, channels, name, at));
          onClose();
        }}
      />
    </Dialog>
  );
}

function AddDialog({ config, names, outLabel, onClose }: { config: CamillaConfig; names: string[]; outLabel: (c: number) => string; onClose: () => void }) {
  const steps = filterSteps(config);
  const [index, setIndex] = useState(steps[0] ?? -1);
  return (
    <Dialog title={t("Aggiungi {n} filtri a un'entità", { n: names.length })} onClose={onClose}>
      <p className="pl-sub">{names.join(", ")}</p>
      <label className="eq-field">
        <span>{t("Entità")}</span>
        <select className="eq-input pl-dialog-input" value={index} onChange={(e) => setIndex(Number(e.currentTarget.value))}>
          {steps.map((i) => (
            <option key={i} value={i}>
              {entityLabel(config, i, outLabel)}
            </option>
          ))}
        </select>
      </label>
      <p className="pl-sub">{t("Vanno in coda all'entità; quelli che contiene già vengono saltati.")}</p>
      <DialogButtons
        onClose={onClose}
        okLabel={t("Aggiungi")}
        disabled={index < 0}
        onOk={() => {
          applyStructural(addFiltersToEntity(config, index, names));
          onClose();
        }}
      />
    </Dialog>
  );
}

function CopyDialog({
  config,
  names,
  outCount,
  outLabel,
  onClose,
  onMessage,
}: {
  config: CamillaConfig;
  names: string[];
  outCount: number;
  outLabel: (c: number) => string;
  onClose: () => void;
  onMessage: (text: string) => void;
}) {
  const [channels, setChannels] = useState<number[] | null>([]);
  const [mode, setMode] = useState<CopyMode>("independent");
  const steps = filterSteps(config);
  const [target, setTarget] = useState<number>(-1); // -1 = nuove entità
  const chans = channels ?? Array.from({ length: outCount }, (_, i) => i);
  const hasFir = names.some((n) => config.filters?.[n]?.type === "Conv");
  return (
    <Dialog title={t("Copia {n} filtri su altri canali", { n: names.length })} onClose={onClose}>
      <p className="pl-sub">{names.join(", ")}</p>
      <div className="eq-field">
        <span>{t("Canali")}</span>
        <ChannelPicker count={outCount} labels={outLabel} value={channels} onChange={setChannels} allowAll={false} />
      </div>
      <div className="eq-field">
        <span>{t("Come")}</span>
        <label className="pl-check">
          <input type="radio" name="copy-mode" checked={mode === "independent"} onChange={() => setMode("independent")} />
          {t("Copie indipendenti, con nomi nuovi (es. L_63 → FR_63)")}
        </label>
        <label className="pl-check">
          <input type="radio" name="copy-mode" checked={mode === "linked"} onChange={() => setMode("linked")} />
          {t("Collegati: stessi filtri, cambiarne uno cambia tutti i canali")}
        </label>
      </div>
      <label className="eq-field">
        <span>{t("Dove")}</span>
        <select className="eq-input pl-dialog-input" value={target} onChange={(e) => setTarget(Number(e.currentTarget.value))}>
          <option value={-1}>{mode === "linked" ? t("una nuova entità su quei canali") : t("una nuova entità per canale")}</option>
          {steps.map((i) => (
            <option key={i} value={i}>
              {t("in coda a {step}", { step: entityLabel(config, i, outLabel) })}
            </option>
          ))}
        </select>
      </label>
      {hasFir && mode === "independent" && (
        <p className="pl-shared">{t("Le copie dei filtri FIR usano lo stesso file dei coefficienti dell'originale: cambia il file nella copia se serve.")}</p>
      )}
      <DialogButtons
        onClose={onClose}
        okLabel={t("Copia")}
        disabled={chans.length === 0}
        onOk={() => {
          const labels = (i: number) => outLabel(i);
          const res = copyToChannels(config, names, chans, labels, mode, target < 0 ? { kind: "new" } : { kind: "entity", index: target });
          applyStructural(res.config);
          const created = Object.values(res.created).flat();
          onMessage(
            created.length > 0
              ? t("Creati {n} filtri: {names}", { n: created.length, names: created.join(", ") })
              : t("Filtri aggiunti su {channels}", { channels: chans.map(outLabel).join(", ") }),
          );
          onClose();
        }}
      />
    </Dialog>
  );
}

