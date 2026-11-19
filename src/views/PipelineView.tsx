import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FilterForm } from "../components/FilterForm.tsx";
import { channelCounts, filterOutputs, filterUseCount } from "../eq/chain.ts";
import {
  addFilterStep,
  addFilterToStep,
  availableFilters,
  deleteStep,
  moveFilterInStep,
  moveStep,
  removeFilterFromStep,
  setStepBypass,
  setStepChannels,
} from "../pipeline/edit.ts";
import {
  applyStructural,
  clearError,
  redo,
  undo,
  useEq,
} from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type {
  CamillaConfig,
  Filter,
  FilterStep,
  PipelineStep,
} from "../types/camilla.ts";
import { PipelineFlowWires } from "./PipelineFlowWires.tsx";
import { FiltersPanel } from "./FiltersPanel.tsx";
import { filterState, unusedFilters } from "../filters/usage.ts";
import "./pipeline.css";
import { t } from "../i18n/index.ts";

const TYPE_ICON: Record<string, { glyph: string; title: string }> = {
  Biquad: { glyph: "∿", title: "Biquad" },
  BiquadCombo: { glyph: "≋", title: "BiquadCombo" },
  Conv: { glyph: "▤", title: "Convoluzione (FIR)" },
  Gain: { glyph: "±", title: "Gain" },
  Delay: { glyph: "⏱", title: "Delay" },
};
const typeIcon = (type: string | undefined) => {
  const found = TYPE_ICON[type ?? ""];
  return found ? { glyph: found.glyph, title: t(found.title) } : { glyph: "•", title: type ?? t("filtro mancante") };
};

const structureWarning = () => t("Riordinare o aggiungere step ricostruisce la pipeline: possibile breve click nell'audio.");

// ---------------------------------------------------------------------------
// Finestra di dialogo nella pagina
// ---------------------------------------------------------------------------

function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="pl-backdrop" onClick={onClose}>
      <div className="pl-dialog panel" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

interface ChannelPickerProps {
  count: number;
  labels: (i: number) => string;
  value: number[] | null;
  onChange: (value: number[] | null) => void;
}

function ChannelPicker({ count, labels, value, onChange }: ChannelPickerProps) {
  return (
    <div className="pl-channels">
      <label className="pl-check">
        <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.currentTarget.checked ? null : [])} />
        {t("tutti")}
      </label>
      {Array.from({ length: count }, (_, i) => (
        <label key={i} className="pl-check">
          <input
            type="checkbox"
            checked={value === null || value.includes(i)}
            onChange={(e) => {
              const base = value ?? Array.from({ length: count }, (_, k) => k);
              onChange(e.currentTarget.checked ? [...base, i] : base.filter((c) => c !== i));
            }}
          />
          {labels(i)}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blocchi
// ---------------------------------------------------------------------------

interface BlockProps {
  config: CamillaConfig;
  step: PipelineStep;
  index: number;
  channelCount: number;
  chLabel: (i: number) => string;
  /** Nomi delle uscite (per l'avviso dei filtri condivisi). */
  outLabel: (i: number) => string;
  drag: { from: number; over: number; dx: number; dy: number } | null;
  setBlockRef: (index: number, el: HTMLElement | null) => void;
  onHandleDown: (index: number, event: ReactPointerEvent<HTMLElement>) => void;
  onDelete: (index: number) => void;
  /** Un filtro tolto dallo step è rimasto senza usi. */
  onOrphaned: (name: string) => void;
}

function StepBlock({ config, step, index, channelCount, chLabel, outLabel, drag, setBlockRef, onHandleDown, onDelete, onOrphaned }: BlockProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const apply = (next: CamillaConfig) => applyStructural(next);
  const dragging = drag?.from === index;
  const dropping = drag !== null && drag.over === index && drag.from !== index;
  const bypassed = step.bypassed === true;

  let body: ReactNode = null;
  let kind = "";
  let badge: ReactNode = null;
  if (step.type === "Mixer") {
    const mixer = config.mixers?.[step.name];
    kind = "Mixer";
    body = (
      <div className="pl-body">
        <strong>{step.name}</strong>
        <span className="pl-sub">{mixer ? t("{a} → {b} canali", { a: mixer.channels.in, b: mixer.channels.out }) : t("mixer non definito")}</span>
      </div>
    );
  } else if (step.type === "Processor") {
    const processor = config.processors?.[step.name];
    kind = "Processor";
    body = (
      <div className="pl-body">
        <strong>{step.name}</strong>
        <span className="pl-sub">{processor?.type ?? t("processore non definito")}</span>
      </div>
    );
  } else {
    kind = t("Filtri");
    const fs = step as FilterStep;
    const channels = fs.channels ?? null;
    const channelList = channels === null ? t("tutti") : channels.map((c) => chLabel(c)).join(", ");
    badge = (
      <button
        type="button"
        className="pl-badge"
        aria-expanded={picking}
        title={`${t("Modifica i canali di questo step")}: ${channelList}`}
        onClick={() => setPicking(!picking)}
      >
        {channelList}
      </button>
    );
    const choices = availableFilters(config, index);
    body = (
      <div className="pl-body">
        {fs.description ? <span className="pl-sub">{fs.description}</span> : null}
        {picking && (
          <ChannelPicker
            count={channelCount}
            labels={chLabel}
            value={channels}
            onChange={(value) => apply(setStepChannels(config, index, value))}
          />
        )}
        <ul className="pl-filters">
          {fs.names.map((name, i) => {
            const filter: Filter | undefined = config.filters?.[name];
            const icon = typeIcon(filter?.type);
            // ogni filtro definito si modifica qui, con lo stesso form del pannello del grafo
            const editable = filter !== undefined;
            const shared = editable && editing === name && filterUseCount(config, name) > 1;
            const key = name;
            return (
              <li key={`${name}-${i}`} className="pl-filter" data-type={filter?.type ?? "missing"} data-open={editing === key}>
                <button
                  type="button"
                  className="pl-chip"
                  title={`${icon.title}${editable ? ` — ${t("clic per modificare")}` : ""}`}
                  aria-expanded={editable ? editing === key : undefined}
                  onClick={() => editable && setEditing(editing === key ? null : key)}
                  data-editable={editable}
                >
                  <span className="pl-ico" aria-hidden="true">
                    {icon.glyph}
                  </span>
                  {name}
                </button>
                <span className="pl-filter-actions">
                  <button
                    type="button"
                    className="pl-mini"
                    disabled={i === 0}
                    aria-label={t("Sposta {name} prima", { name })}
                    title={t("Prima")}
                    onClick={() => apply(moveFilterInStep(config, index, i, i - 1))}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="pl-mini"
                    disabled={i === fs.names.length - 1}
                    aria-label={t("Sposta {name} dopo", { name })}
                    title={t("Dopo")}
                    onClick={() => apply(moveFilterInStep(config, index, i, i + 1))}
                  >
                    ›
                  </button>
                  <button
                    type="button"
                    className="pl-mini"
                    aria-label={t("Togli {name} dallo step", { name })}
                    title={t("Togli dallo step (il filtro resta definito)")}
                    onClick={() => {
                      const next = removeFilterFromStep(config, index, name);
                      apply(next);
                      if (filterState(next, name) === "unused") onOrphaned(name);
                    }}
                  >
                    ×
                  </button>
                </span>
                {editing === key && filter && (
                  <div className="pl-filter-editor">
                    {shared && (
                      <small className="pl-shared" title={t("Modificarlo cambia anche gli altri canali che lo usano")}>
                        {t("condiviso")}
                        {filterOutputs(config, name).length > 0 && ` · ${filterOutputs(config, name).map(outLabel).join(", ")}`}
                        {" · "}
                        {t("la modifica vale per tutti questi canali")}
                      </small>
                    )}
                    <FilterForm
                      name={name}
                      kind="filter"
                      type={filter.type}
                      parameters={filter.parameters as unknown as Record<string, unknown>}
                    />
                  </div>
                )}
              </li>
            );
          })}
          {fs.names.length === 0 && <li className="pl-empty">{t("nessun filtro")}</li>}
        </ul>
        {adding ? (
          <div className="pl-add">
            <select
              className="eq-input"
              defaultValue=""
              aria-label={t("Filtro da aggiungere")}
              onChange={(e) => {
                const name = e.currentTarget.value;
                if (name) apply(addFilterToStep(config, index, name));
                setAdding(false);
              }}
            >
              <option value="" disabled>
                {t("scegli un filtro…")}
              </option>
              {choices.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button type="button" className="ghost-button" onClick={() => setAdding(false)}>
              {t("Annulla")}
            </button>
          </div>
        ) : (
          <button type="button" className="ghost-button pl-addbtn" disabled={choices.length === 0} onClick={() => setAdding(true)}>
            {t("+ filtro")}
          </button>
        )}
      </div>
    );
  }

  return (
    <article
      ref={(el) => setBlockRef(index, el)}
      className="pl-step"
      data-wire=""
      data-kind={step.type}
      data-bypassed={bypassed}
      data-dragging={dragging}
      data-drop={dropping}
      style={dragging ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
    >
      <header className="pl-head">
        <span
          className="pl-handle"
          role="button"
          aria-label={t("Trascina lo step {n} per spostarlo", { n: index + 1 })}
          title={t("Trascina per riordinare")}
          onPointerDown={(e) => onHandleDown(index, e)}
        >
          ⠿
        </span>
        <span className="pl-num">{index + 1}</span>
        <span className="pl-kind">{kind}</span>
        {badge}
        <span className="pl-spacer" />
        <button
          type="button"
          className="pl-mini pl-bypass"
          aria-pressed={bypassed}
          title={bypassed ? t("Step in bypass: clic per riattivarlo") : t("Metti lo step in bypass")}
          onClick={() => apply(setStepBypass(config, index, !bypassed))}
        >
          {t("Bypass")}
        </button>
        <button type="button" className="pl-mini" aria-label={t("Elimina lo step {n}", { n: index + 1 })} title={t("Elimina lo step")} onClick={() => onDelete(index)}>
          🗑
        </button>
      </header>
      {body}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

export function PipelineView() {
  const config = useStudio((s) => s.config);
  const past = useEq((s) => s.past.length);
  const future = useEq((s) => s.future.length);
  const error = useEq((s) => s.error);
  const playbackLabels = useChannelLabels("playback");
  const captureLabels = useChannelLabels("capture");
  const blocks = useRef(new Map<number, HTMLElement>());
  const [drag, setDrag] = useState<{ from: number; over: number; dx: number; dy: number } | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [newChannels, setNewChannels] = useState<number[] | null>(null);
  const [newFilter, setNewFilter] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [orphan, setOrphan] = useState<string | null>(null);
  useEffect(() => {
    if (!orphan) return;
    const timer = setTimeout(() => setOrphan(null), 8000);
    return () => clearTimeout(timer);
  }, [orphan]);

  const counts = useMemo(() => (config ? channelCounts(config) : []), [config]);
  const pipeline = config?.pipeline ?? [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!config) {
    return (
      <section className="panel">
        <p className="eq-hint">{t("In attesa della configurazione di CamillaDSP…")}</p>
      </section>
    );
  }

  const setBlockRef = (index: number, el: HTMLElement | null) => {
    if (el) blocks.current.set(index, el);
    else blocks.current.delete(index);
  };

  /** Riordino con i puntatori: vale anche al tocco; la config si invia una volta sola, al rilascio. */
  const onHandleDown = (from: number, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const rects = pipeline.map((_, i) => blocks.current.get(i)?.getBoundingClientRect() ?? null);
    const startX = event.clientX;
    const startY = event.clientY;
    let over = from;
    const hit = (x: number, y: number): number => {
      let best = from;
      let bestDist = Infinity;
      rects.forEach((r, i) => {
        if (!r) return;
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          best = i;
          bestDist = -1;
        } else if (bestDist >= 0) {
          const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
          if (d < bestDist) {
            best = i;
            bestDist = d;
          }
        }
      });
      return best;
    };
    setDrag({ from, over, dx: 0, dy: 0 });
    const move = (e: PointerEvent) => {
      over = hit(e.clientX, e.clientY);
      setDrag({ from, over, dx: e.clientX - startX, dy: e.clientY - startY });
    };
    const finish = (e: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      setDrag(null);
      if (e.type === "pointerup" && over !== from) {
        const current = useStudio.getState().config;
        if (current) applyStructural(moveStep(current, from, over));
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  };

  const playbackCount = config.devices.playback.channels;
  const labelFor = (stepIndex: number) => (i: number) => {
    const count = counts[stepIndex] ?? playbackCount;
    const source = count === playbackCount ? playbackLabels : count === config.devices.capture.channels ? captureLabels : [];
    return source[i] ?? `Ch ${i + 1}`;
  };
  const endCount = counts[counts.length - 1] ?? playbackCount;
  const filterNames = Object.keys(config.filters ?? {}).sort((a, b) => a.localeCompare(b));
  const unusedCount = unusedFilters(config).length;

  const openCreate = () => {
    setNewChannels(null);
    setNewFilter(filterNames[0] ?? "");
    setCreating(true);
  };

  return (
    <div className="pipeline-view">
      <section className="panel">
        <header className="eq-toolbar">
          <button type="button" className="ghost-button" onClick={openCreate} disabled={filterNames.length === 0}>
            {t("+ Step di filtri")}
          </button>
          <button type="button" className="ghost-button" onClick={() => setFiltersOpen(true)} title={t("Tutti i filtri definiti: dove sono usati, riusarli, spostarli, eliminarli")}>
            {t("Filtri")}
            {unusedCount > 0 && <span className="fp-open-count" title={t("{n} non usati", { n: unusedCount })}>{unusedCount}</span>}
          </button>
          <div className="eq-toolbar-spacer" />
          <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title={t("Annulla (Ctrl+Z)")}>
            ↶ {t("Annulla")}
          </button>
          <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title={t("Ripristina (Ctrl+Y)")}>
            ↷
          </button>
        </header>
        <div className="pl-warning" role="note">
          <span aria-hidden="true">⚠</span> {structureWarning()}
        </div>
        {orphan && (
          <div className="eq-banner" role="status">
            <span>{t("\"{name}\" è stato tolto dallo step e ora non è usato: resta definito e lo trovi in Filtri.", { name: orphan })}</span>
            <span className="pl-banner-actions">
              <button type="button" className="ghost-button" onClick={() => { setOrphan(null); setFiltersOpen(true); }}>
                {t("Filtri")}
              </button>
              <button type="button" className="ghost-button" onClick={() => { setOrphan(null); undo(); }}>
                {t("Annulla")}
              </button>
            </span>
          </div>
        )}
        {error && (
          <div className="eq-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="ghost-button" onClick={clearError}>
              {t("Chiudi")}
            </button>
          </div>
        )}
        <div className="pl-flow" aria-label={t("Pipeline")} data-dragging={drag !== null}>
          <PipelineFlowWires hidden={drag !== null} version={config} />
          <div className="pl-terminal" data-wire="">{t("Ingresso · {n} canali", { n: config.devices.capture.channels })}</div>
          {pipeline.map((step, i) => (
            <StepBlock
              key={`${i}-${step.type}-${"name" in step ? step.name : ""}`}
              config={config}
              step={step}
              index={i}
              channelCount={counts[i] ?? playbackCount}
              chLabel={labelFor(i)}
              outLabel={(c) => playbackLabels[c] ?? `Out ${c + 1}`}
              drag={drag}
              setBlockRef={setBlockRef}
              onHandleDown={onHandleDown}
              onDelete={setConfirm}
              onOrphaned={setOrphan}
            />
          ))}
          <div className="pl-terminal" data-wire="">{t("Uscita · {n} canali", { n: endCount })}</div>
        </div>
        {pipeline.length === 0 && <p className="eq-hint">{t("La pipeline è vuota.")}</p>}
      </section>

      {filtersOpen && <FiltersPanel onClose={() => setFiltersOpen(false)} />}

      {confirm !== null && pipeline[confirm] && (
        <Dialog title={t("Eliminare lo step?")} onClose={() => setConfirm(null)}>
          <p>
            {t("Lo step {n} ({type}) viene tolto dalla pipeline. I filtri restano definiti nella config.", {
              n: confirm + 1,
              type: pipeline[confirm].type === "Filter" ? t("Filtri") : pipeline[confirm].type,
            })}{" "}
            {structureWarning()}
          </p>
          <div className="pl-dialog-actions">
            <button type="button" className="ghost-button" onClick={() => setConfirm(null)}>
              {t("Annulla")}
            </button>
            <button
              type="button"
              className="ghost-button danger"
              onClick={() => {
                applyStructural(deleteStep(config, confirm));
                setConfirm(null);
              }}
            >
              {t("Elimina")}
            </button>
          </div>
        </Dialog>
      )}

      {creating && (
        <Dialog title={t("Nuovo step di filtri")} onClose={() => setCreating(false)}>
          <label className="eq-field">
            <span>{t("Primo filtro")}</span>
            <select className="eq-input" value={newFilter} onChange={(e) => setNewFilter(e.currentTarget.value)}>
              {filterNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div className="eq-field">
            <span>{t("Canali")}</span>
            <ChannelPicker
              count={endCount}
              labels={labelFor(pipeline.length)}
              value={newChannels}
              onChange={setNewChannels}
            />
          </div>
          <p className="pl-sub">{t("Lo step viene aggiunto in coda alla pipeline; poi si può trascinare dove serve.")}</p>
          <div className="pl-dialog-actions">
            <button type="button" className="ghost-button" onClick={() => setCreating(false)}>
              {t("Annulla")}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={!newFilter || (newChannels !== null && newChannels.length === 0)}
              onClick={() => {
                applyStructural(addFilterStep(config, newChannels, [newFilter]));
                setCreating(false);
              }}
            >
              {t("Aggiungi")}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
