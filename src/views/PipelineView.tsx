import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FilterForm } from "../components/FilterForm.tsx";
import { channelCounts, filterOutputs, filterUseCount } from "../eq/chain.ts";
import {
  addFilterStep,
  addFilterToStep,
  availableFilters,
  moveFilterInStep,
  removeFilterFromStep,
  setStepBypass,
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
  DelayParameters,
  Filter,
  FilterStep,
  GainParameters,
  PipelineStep,
} from "../types/camilla.ts";
import { PipelineFlowWires } from "./PipelineFlowWires.tsx";
import { FiltersPanel } from "./FiltersPanel.tsx";
import { GroupEqDialog } from "./GroupEqDialog.tsx";
import type { GroupEqTarget } from "./GroupEqDialog.tsx";
import { MiniCurve } from "../components/MiniCurve.tsx";
import {
  EQ_CATEGORIES,
  crossoverFreqs,
  deleteRange,
  groupPipeline,
  moveRange,
  setRangeBypass,
  setRangeChannels,
  unitEnd,
  unitStart,
} from "../pipeline/groups.ts";
import type { FilterCategory, FilterGroup, FilterRun, PipelineUnit } from "../pipeline/groups.ts";
import { regroupFilters, separateFilters, setGroupingEnabled, useGroups, useSeparatedFilters } from "../state/groups.ts";
import { useEditLock } from "../state/lock.ts";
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
// Filtri (chip) e aggiunta
// ---------------------------------------------------------------------------

interface FilterItemProps {
  config: CamillaConfig;
  /** Step che contiene il filtro. */
  step: number;
  position: number;
  name: string;
  outLabel: (i: number) => string;
  editing: string | null;
  setEditing: (key: string | null) => void;
  onOrphaned: (name: string) => void;
  /** Azione in più accanto alle frecce (es. "rimetti nel blocco"). */
  extra?: ReactNode;
}

function FilterItem({ config, step, position, name, outLabel, editing, setEditing, onOrphaned, extra }: FilterItemProps) {
  const fs = config.pipeline?.[step] as FilterStep;
  const filter: Filter | undefined = config.filters?.[name];
  const icon = typeIcon(filter?.type);
  // ogni filtro definito si modifica qui, con lo stesso form del pannello del grafo
  const editable = filter !== undefined;
  const key = `${step}:${name}`;
  const open = editing === key;
  const shared = editable && open && filterUseCount(config, name) > 1;
  return (
    <li className="pl-filter" data-type={filter?.type ?? "missing"} data-open={open}>
      <button
        type="button"
        className="pl-chip"
        title={`${icon.title}${editable ? ` — ${t("clic per modificare")}` : ""}`}
        aria-expanded={editable ? open : undefined}
        onClick={() => editable && setEditing(open ? null : key)}
        data-editable={editable}
      >
        <span className="pl-ico" aria-hidden="true">
          {icon.glyph}
        </span>
        {name}
      </button>
      <span className="pl-filter-actions">
        {extra}
        <button
          type="button"
          className="pl-mini"
          disabled={position === 0}
          aria-label={t("Sposta {name} prima", { name })}
          title={t("Prima")}
          onClick={() => applyStructural(moveFilterInStep(config, step, position, position - 1))}
        >
          ‹
        </button>
        <button
          type="button"
          className="pl-mini"
          disabled={position === fs.names.length - 1}
          aria-label={t("Sposta {name} dopo", { name })}
          title={t("Dopo")}
          onClick={() => applyStructural(moveFilterInStep(config, step, position, position + 1))}
        >
          ›
        </button>
        <button
          type="button"
          className="pl-mini"
          aria-label={t("Togli {name} dallo step", { name })}
          title={t("Togli dallo step (il filtro resta definito)")}
          onClick={() => {
            const next = removeFilterFromStep(config, step, name);
            applyStructural(next);
            if (filterState(next, name) === "unused") onOrphaned(name);
          }}
        >
          ×
        </button>
      </span>
      {open && filter && (
        <div className="pl-filter-editor">
          {shared && (
            <small className="pl-shared" title={t("Modificarlo cambia anche gli altri canali che lo usano")}>
              {t("condiviso")}
              {filterOutputs(config, name).length > 0 && ` · ${filterOutputs(config, name).map(outLabel).join(", ")}`}
              {" · "}
              {t("la modifica vale per tutti questi canali")}
            </small>
          )}
          <FilterForm name={name} kind="filter" type={filter.type} parameters={filter.parameters as unknown as Record<string, unknown>} />
        </div>
      )}
    </li>
  );
}

/** "+ filtro": aggiunge un filtro già definito in coda allo step. */
function AddFilter({ config, step }: { config: CamillaConfig; step: number }) {
  const [adding, setAdding] = useState(false);
  const choices = availableFilters(config, step);
  if (!adding) {
    return (
      <button type="button" className="ghost-button pl-addbtn" disabled={choices.length === 0} onClick={() => setAdding(true)}>
        {t("+ filtro")}
      </button>
    );
  }
  return (
    <div className="pl-add">
      <select
        className="eq-input"
        defaultValue=""
        aria-label={t("Filtro da aggiungere")}
        onChange={(e) => {
          const name = e.currentTarget.value;
          if (name) applyStructural(addFilterToStep(config, step, name));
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
  );
}

// ---------------------------------------------------------------------------
// Blocchi
// ---------------------------------------------------------------------------

type DragState = { from: number; over: number; dx: number; dy: number } | null;

interface BlockFrameProps {
  unit: number;
  drag: DragState;
  setBlockRef: (unit: number, el: HTMLElement | null) => void;
  onHandleDown: (unit: number, event: ReactPointerEvent<HTMLElement>) => void;
}

interface FrameContent {
  kindAttr: string;
  number: string;
  kind: string;
  badge: ReactNode;
  bypassed: boolean;
  onBypass: () => void;
  onDelete: () => void;
  deleteLabel: string;
  children: ReactNode;
}

/** Cornice comune: riordino, numero, tipo, canali, bypass, elimina. */
function BlockFrame({ unit, drag, setBlockRef, onHandleDown, kindAttr, number, kind, badge, bypassed, onBypass, onDelete, deleteLabel, children }: BlockFrameProps & FrameContent) {
  const dragging = drag?.from === unit;
  const dropping = drag !== null && drag.over === unit && drag.from !== unit;
  return (
    <article
      ref={(el) => setBlockRef(unit, el)}
      className="pl-step"
      data-wire=""
      data-kind={kindAttr}
      data-bypassed={bypassed}
      data-dragging={dragging}
      data-drop={dropping}
      style={dragging ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
    >
      <header className="pl-head">
        <span
          className="pl-handle"
          role="button"
          aria-label={t("Trascina lo step {n} per spostarlo", { n: number })}
          title={t("Trascina per riordinare")}
          onPointerDown={(e) => onHandleDown(unit, e)}
        >
          ⠿
        </span>
        <span className="pl-num">{number}</span>
        <span className="pl-kind">{kind}</span>
        <span className="pl-spacer" />
        <button
          type="button"
          className="pl-mini pl-bypass"
          aria-pressed={bypassed}
          title={bypassed ? t("Step in bypass: clic per riattivarlo") : t("Metti lo step in bypass")}
          onClick={onBypass}
        >
          {t("Bypass")}
        </button>
        <button type="button" className="pl-mini" aria-label={deleteLabel} title={t("Elimina lo step")} onClick={onDelete}>
          🗑
        </button>
      </header>
      {badge && <div className="pl-chan-row">{badge}</div>}
      {children}
    </article>
  );
}

/** Canali dello step (o della corsa): badge che apre la scelta dei canali. */
function useChannelBadge(channels: number[] | null, count: number, chLabel: (i: number) => string, onChange: (value: number[] | null) => void) {
  const [picking, setPicking] = useState(false);
  const channelList = channels === null ? t("tutti") : channels.map((c) => chLabel(c)).join(", ");
  const badge = (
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
  const picker = picking ? <ChannelPicker count={count} labels={chLabel} value={channels} onChange={onChange} /> : null;
  return { badge, picker };
}

interface StepBlockProps extends BlockFrameProps {
  config: CamillaConfig;
  step: PipelineStep;
  index: number;
  channelCount: number;
  chLabel: (i: number) => string;
  outLabel: (i: number) => string;
  onDelete: (start: number, end: number) => void;
  onOrphaned: (name: string) => void;
}

/** Uno step da solo: Mixer, Processor, o step Filter quando il raggruppamento è spento. */
function StepBlock({ config, step, index, channelCount, chLabel, outLabel, onDelete, onOrphaned, ...frame }: StepBlockProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const fs = step.type === "Filter" ? (step as FilterStep) : null;
  const channelBadge = useChannelBadge(fs?.channels ?? null, channelCount, chLabel, (value) =>
    applyStructural(setRangeChannels(config, index, index, value)),
  );
  const bypassed = step.bypassed === true;
  let body: ReactNode = null;
  let kind = "";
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
  } else if (fs) {
    kind = t("Filtri");
    body = (
      <div className="pl-body">
        {fs.description ? <span className="pl-sub">{fs.description}</span> : null}
        {channelBadge.picker}
        <ul className="pl-filters">
          {fs.names.map((name, i) => (
            <FilterItem
              key={`${name}-${i}`}
              config={config}
              step={index}
              position={i}
              name={name}
              outLabel={outLabel}
              editing={editing}
              setEditing={setEditing}
              onOrphaned={onOrphaned}
            />
          ))}
          {fs.names.length === 0 && <li className="pl-empty">{t("nessun filtro")}</li>}
        </ul>
        <AddFilter config={config} step={index} />
      </div>
    );
  }
  return (
    <BlockFrame
      {...frame}
      kindAttr={step.type}
      number={String(index + 1)}
      kind={kind}
      badge={fs ? channelBadge.badge : null}
      bypassed={bypassed}
      onBypass={() => applyStructural(setStepBypass(config, index, !bypassed))}
      onDelete={() => onDelete(index, index)}
      deleteLabel={t("Elimina lo step {n}", { n: index + 1 })}
    >
      {body}
    </BlockFrame>
  );
}

const CATEGORY_LABEL: Record<FilterCategory, string> = {
  crossover: "Crossover",
  eq: "EQ",
  dyn: "Ritardo e guadagno",
  fir: "FIR",
  other: "Altro",
};
const CATEGORY_GLYPH: Record<FilterCategory, string> = { crossover: "⫽", eq: "∿", dyn: "⏱", fir: "▤", other: "•" };

/** Riassunto a parole dei filtri senza curva (ritardi, guadagni, FIR). */
function groupSummary(config: CamillaConfig, group: FilterGroup): string {
  const parts: string[] = [];
  for (const { name } of group.members) {
    const f = config.filters?.[name];
    if (f?.type === "Delay") {
      const p = f.parameters as DelayParameters;
      parts.push(`${p.delay} ${p.unit ?? "ms"}`);
    } else if (f?.type === "Gain") {
      const p = f.parameters as GainParameters;
      const gain = p.gain ?? 0;
      let text = (p.scale ?? "dB") === "dB" ? `${gain > 0 ? "+" : gain < 0 ? "−" : ""}${Math.abs(gain).toFixed(1)} dB` : `×${gain}`;
      if (p.inverted) text += ` · ${t("inv")}`;
      if (p.mute) text += ` · ${t("muto")}`;
      parts.push(text);
    } else if (f?.type === "Conv") {
      const file = String((f.parameters as { filename?: unknown }).filename ?? "");
      parts.push(file ? (file.split(/[\\/]/).pop() ?? file) : "FIR");
    }
  }
  return parts.join(" · ");
}

interface GroupItemProps {
  config: CamillaConfig;
  run: FilterRun;
  group: FilterGroup;
  where: string;
  outLabel: (i: number) => string;
  editing: string | null;
  setEditing: (key: string | null) => void;
  onOrphaned: (name: string) => void;
  onOpenEq: (target: GroupEqTarget) => void;
}

/** Un blocco raggruppato: chip compatto con anteprima; clic per vedere e modificare i filtri. */
function GroupItem({ config, run, group, where, outLabel, editing, setEditing, onOrphaned, onOpenEq }: GroupItemProps) {
  const [open, setOpen] = useState(false);
  const names = group.members.map((m) => m.name);
  const isEq = EQ_CATEGORIES.has(group.category);
  const freqs = group.category === "crossover" ? crossoverFreqs(config, names) : [];
  const summary = isEq ? freqs.map((f) => `${f} Hz`).join(" · ") : groupSummary(config, group);
  const openEq = () =>
    onOpenEq({ start: run.start, end: run.end, category: group.category, names, where, channel: run.channels?.[0] ?? 0 });
  return (
    <li className="pl-group" data-category={group.category} data-open={open}>
      <div className="pl-group-head">
        <button type="button" className="pl-group-chip" aria-expanded={open} onClick={() => setOpen(!open)} title={t("Clic per vedere i filtri del blocco")}>
          <span className="pl-ico" aria-hidden="true">
            {CATEGORY_GLYPH[group.category]}
          </span>
          <span className="pl-group-text">
            <b>{t(CATEGORY_LABEL[group.category])}</b>
            <small>
              {t("{n} filtri", { n: names.length })}
              {summary && ` · ${summary}`}
            </small>
          </span>
          {isEq && <MiniCurve config={config} names={names} dim={run.bypassed} />}
          <span className="pl-group-caret" aria-hidden="true">
            {open ? "▴" : "▾"}
          </span>
        </button>
        {isEq && (
          <button type="button" className="pl-mini pl-group-eq" onClick={openEq} title={t("Apri l'EQ del blocco: grafico e tabella")}>
            EQ
          </button>
        )}
      </div>
      {open && (
        <div className="pl-group-body">
          <ul className="pl-filters">
            {group.members.map((m) => (
              <FilterItem
                key={`${m.step}-${m.name}`}
                config={config}
                step={m.step}
                position={m.position}
                name={m.name}
                outLabel={outLabel}
                editing={editing}
                setEditing={setEditing}
                onOrphaned={onOrphaned}
              />
            ))}
          </ul>
          <div className="pl-group-actions">
            {isEq && (
              <button type="button" className="ghost-button" onClick={openEq}>
                {t("Apri EQ del blocco")}
              </button>
            )}
            <button type="button" className="ghost-button" onClick={() => separateFilters(names)} title={t("Mostra questi filtri uno per uno")}>
              {t("Separa")}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

interface RunBlockProps extends BlockFrameProps {
  config: CamillaConfig;
  run: FilterRun;
  channelCount: number;
  chLabel: (i: number) => string;
  outLabel: (i: number) => string;
  separated: ReadonlySet<string>;
  onDelete: (start: number, end: number) => void;
  onOrphaned: (name: string) => void;
  onOpenEq: (target: GroupEqTarget) => void;
}

/** Step Filter consecutivi sugli stessi canali, con i filtri raggruppati per categoria. */
function RunBlock({ config, run, channelCount, chLabel, outLabel, separated, onDelete, onOrphaned, onOpenEq, ...frame }: RunBlockProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const channelBadge = useChannelBadge(run.channels, channelCount, chLabel, (value) =>
    applyStructural(setRangeChannels(config, run.start, run.end, value)),
  );
  const where = run.channels === null ? t("tutti") : run.channels.map((c) => chLabel(c)).join(", ");
  const steps = run.end - run.start + 1;
  const descriptions = [
    ...new Set(
      Array.from({ length: steps }, (_, k) => (config.pipeline?.[run.start + k] as FilterStep).description).filter(
        (d): d is string => !!d,
      ),
    ),
  ];
  return (
    <BlockFrame
      {...frame}
      kindAttr="Filter"
      number={steps > 1 ? `${run.start + 1}–${run.end + 1}` : String(run.start + 1)}
      kind={t("Filtri")}
      badge={channelBadge.badge}
      bypassed={run.bypassed}
      onBypass={() => applyStructural(setRangeBypass(config, run.start, run.end, !run.bypassed))}
      onDelete={() => onDelete(run.start, run.end)}
      deleteLabel={steps > 1 ? t("Elimina gli step {a}–{b}", { a: run.start + 1, b: run.end + 1 }) : t("Elimina lo step {n}", { n: run.start + 1 })}
    >
      <div className="pl-body">
        {descriptions.length > 0 && <span className="pl-sub">{descriptions.join(" · ")}</span>}
        {channelBadge.picker}
        <ul className="pl-filters pl-run">
          {run.groups.map((group) => {
            if (group.members.length > 1) {
              return (
                <GroupItem
                  key={group.key}
                  config={config}
                  run={run}
                  group={group}
                  where={where}
                  outLabel={outLabel}
                  editing={editing}
                  setEditing={setEditing}
                  onOrphaned={onOrphaned}
                  onOpenEq={onOpenEq}
                />
              );
            }
            const m = group.members[0];
            // ⊕ rimette nel blocco tutti i filtri separati della stessa categoria in questa corsa
            const sameKind = run.groups
              .filter((g) => g.category === group.category)
              .flatMap((g) => g.members.map((x) => x.name))
              .filter((n) => separated.has(n));
            return (
              <FilterItem
                key={group.key}
                config={config}
                step={m.step}
                position={m.position}
                name={m.name}
                outLabel={outLabel}
                editing={editing}
                setEditing={setEditing}
                onOrphaned={onOrphaned}
                extra={
                  separated.has(m.name) ? (
                    <button
                      type="button"
                      className="pl-mini"
                      title={t("Rimetti nel blocco")}
                      aria-label={t("Rimetti {name} nel blocco", { name: m.name })}
                      onClick={() => regroupFilters(sameKind)}
                    >
                      ⊕
                    </button>
                  ) : undefined
                }
              />
            );
          })}
          {run.groups.length === 0 && <li className="pl-empty">{t("nessun filtro")}</li>}
        </ul>
        <AddFilter config={config} step={run.end} />
      </div>
    </BlockFrame>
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
  const [drag, setDrag] = useState<DragState>(null);
  const [confirm, setConfirm] = useState<{ start: number; end: number } | null>(null);
  const [eqTarget, setEqTarget] = useState<GroupEqTarget | null>(null);
  const grouped = useGroups((s) => s.enabled);
  const separated = useSeparatedFilters();
  const locked = useEditLock((l) => l.locked);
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
  const units = useMemo<PipelineUnit[]>(() => {
    if (!config) return [];
    if (grouped) return groupPipeline(config, separated);
    return (config.pipeline ?? []).map((_, index) => ({ kind: "step", index }));
  }, [config, grouped, separated]);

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
    const rects = units.map((_, i) => blocks.current.get(i)?.getBoundingClientRect() ?? null);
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
        // il blocco va prima del blocco su cui si rilascia, o dopo se si scende
        const src = units[from];
        const dst = units[over];
        const insertAt = over > from ? unitEnd(dst) + 1 : unitStart(dst);
        if (current) applyStructural(moveRange(current, unitStart(src), unitEnd(src), insertAt));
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
          <button
            type="button"
            className="ghost-button"
            aria-pressed={grouped}
            onClick={() => setGroupingEnabled(!grouped)}
            title={t("Unisce gli step consecutivi sugli stessi canali e raggruppa i filtri per categoria (crossover, EQ, ritardo e guadagno, FIR). La config non cambia.")}
          >
            {t("Raggruppa")}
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
          {units.map((unit, u) => {
            const frame = { unit: u, drag, setBlockRef, onHandleDown };
            const outLabel = (c: number) => playbackLabels[c] ?? `Out ${c + 1}`;
            const onDelete = (start: number, end: number) => setConfirm({ start, end });
            if (unit.kind === "run" && pipeline[unit.run.start]) {
              const i = unit.run.start;
              return (
                <RunBlock
                  key={`run-${i}-${unit.run.end}`}
                  {...frame}
                  config={config}
                  run={unit.run}
                  channelCount={counts[i] ?? playbackCount}
                  chLabel={labelFor(i)}
                  outLabel={outLabel}
                  separated={separated}
                  onDelete={onDelete}
                  onOrphaned={setOrphan}
                  onOpenEq={setEqTarget}
                />
              );
            }
            const i = unitStart(unit);
            const step = pipeline[i];
            if (!step) return null;
            return (
              <StepBlock
                key={`${i}-${step.type}-${"name" in step ? step.name : ""}`}
                {...frame}
                config={config}
                step={step}
                index={i}
                channelCount={counts[i] ?? playbackCount}
                chLabel={labelFor(i)}
                outLabel={outLabel}
                onDelete={onDelete}
                onOrphaned={setOrphan}
              />
            );
          })}
          <div className="pl-terminal" data-wire="">{t("Uscita · {n} canali", { n: endCount })}</div>
        </div>
        {pipeline.length === 0 && <p className="eq-hint">{t("La pipeline è vuota.")}</p>}
      </section>

      {filtersOpen && <FiltersPanel onClose={() => setFiltersOpen(false)} />}

      {eqTarget && <GroupEqDialog target={eqTarget} locked={locked} onClose={() => setEqTarget(null)} />}

      {confirm !== null && pipeline[confirm.start] && (
        <Dialog title={confirm.end > confirm.start ? t("Eliminare gli step?") : t("Eliminare lo step?")} onClose={() => setConfirm(null)}>
          <p>
            {confirm.end > confirm.start
              ? t("Gli step {a}–{b} vengono tolti dalla pipeline. I filtri restano definiti nella config.", { a: confirm.start + 1, b: confirm.end + 1 })
              : t("Lo step {n} ({type}) viene tolto dalla pipeline. I filtri restano definiti nella config.", {
                  n: confirm.start + 1,
                  type: pipeline[confirm.start].type === "Filter" ? t("Filtri") : pipeline[confirm.start].type,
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
                applyStructural(deleteRange(config, confirm.start, confirm.end));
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
