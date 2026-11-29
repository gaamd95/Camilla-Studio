import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FilterForm } from "../components/FilterForm.tsx";
import { ChannelPicker, Dialog } from "../components/PageDialog.tsx";
import type { ChannelPickerProps } from "../components/PageDialog.tsx";
import { channelCounts, filterOutputs, filterUseCount } from "../eq/chain.ts";
import {
  addFilterStep,
  addFilterToStep,
  availableFilters,
  moveFilterInStep,
  removeFilterFromStep,
  setStepBypass,
  uniqueName,
} from "../pipeline/edit.ts";
import { parsePrimary, primaryDef, primaryNumber, withPrimary } from "../filters/catalog.ts";
import { parkedInStep } from "../filters/bypass.ts";
import { channelTag, copyName } from "../filters/batch.ts";
import { Icon } from "../components/Icon.tsx";
import { LinkMenu } from "../components/LinkMenu.tsx";
import { MAIN_CHANNEL } from "../eq/plot.ts";
import { clearFilterClipboard, copyFilterToClipboard, useFilterClipboard } from "../state/filterClipboard.ts";
import { moveFilterBetweenSteps } from "../filters/usage.ts";
import { bypassState, setNodeBypass } from "../eq/edit.ts";
import type { Params } from "../filters/catalog.ts";
import {
  applyStructural,
  clearError,
  commitParameters,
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
import { setView } from "../state/ui.ts";
import { Help } from "../components/Help.tsx";
import { GroupEqDialog } from "./GroupEqDialog.tsx";
import type { GroupEqTarget } from "./GroupEqDialog.tsx";
import { MiniCurve } from "../components/MiniCurve.tsx";
import { CATEGORY_GLYPH, filterCount, groupSummary, groupTitle } from "../pipeline/groupText.ts";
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
import type { FilterGroup, FilterRun, PipelineUnit } from "../pipeline/groups.ts";
import { regroupFilters, separateFilters, setGroupingEnabled, useGroups, useSeparatedFilters } from "../state/groups.ts";
import { useEditLock } from "../state/lock.ts";
import { filterState, unusedFilters } from "../filters/usage.ts";
import {
  applyEntityEdits,
  canMergeSteps,
  entityBypassed,
  isSplitEntity,
  mergeAllRuns,
  mergeSteps,
  mergeableRuns,
  setStepName,
  stepName,
} from "../pipeline/entities.ts";
import { insertIntoStep } from "../pipeline/pieces.ts";
import { nodeColor } from "../eq/plot.ts";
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

/** Categorie per cui anche un filtro da solo si mostra come blocco (come nel grafo). */
const SINGLE_BLOCK: ReadonlySet<string> = new Set(["eq", "crossover", "dyn", "fir"]);

const structureWarning = () => t("Riordinare o aggiungere step ricostruisce la pipeline: possibile breve click nell'audio.");

/**
 * Canali di un'entità come in CamillaGUI: una riga fissa con tutte le uscite, quelle attive
 * piene del colore del canale (lo stesso dei cavi nel grafo). Clic per aggiungere o togliere;
 * "tutti" = `channels: null`. Un'entità senza canali non è ammessa.
 */
function ChannelChips({ count, labels, value, onChange }: ChannelPickerProps) {
  const all = value === null;
  const toggle = (i: number) => {
    const base = value ?? Array.from({ length: count }, (_, k) => k);
    const next = base.includes(i) ? base.filter((c) => c !== i) : [...base, i];
    if (next.length > 0) onChange(next);
  };
  return (
    <div className="pl-chips" role="group" aria-label={t("Canali")}>
      <button
        type="button"
        className="pl-chipch pl-chipch-all"
        aria-pressed={all}
        title={t("Tutti i canali (anche quelli aggiunti in futuro)")}
        onClick={() => onChange(all ? Array.from({ length: count }, (_, k) => k) : null)}
      >
        {t("tutti")}
      </button>
      {Array.from({ length: count }, (_, i) => {
        const on = all || value.includes(i);
        return (
          <button
            key={i}
            type="button"
            className="pl-chipch"
            aria-pressed={on}
            style={{ ["--ch" as string]: nodeColor(i) }}
            title={on ? t("{ch}: clic per toglierlo", { ch: labels(i) }) : t("{ch}: clic per aggiungerlo", { ch: labels(i) })}
            onClick={() => toggle(i)}
          >
            {labels(i)}
          </button>
        );
      })}
    </div>
  );
}

/** Nome dell'entità (description dello step): si scrive al rilascio o con Invio, Esc annulla. */
function EntityName({ value, onCommit, placeholder }: { value: string; onCommit: (name: string) => void; placeholder: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? value;
  const commit = () => {
    if (text !== null && text.trim() !== value) onCommit(text);
    setText(null);
  };
  return (
    <input
      className="pl-name"
      value={shown}
      placeholder={placeholder}
      aria-label={t("Nome dell'entità")}
      size={Math.max(8, Math.min(28, (shown || placeholder).length + 1))}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          setText(null);
          e.currentTarget.blur();
        }
      }}
    />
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
  const [linkAt, setLinkAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <li
      className="pl-filter"
      data-type={filter?.type ?? "missing"}
      data-open={open}
      draggable={editable}
      title={editable ? t("Trascina su un'altra scheda per spostarlo (con Ctrl: collegarlo anche lì)") : undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(FILTER_DRAG, JSON.stringify({ name, step }));
        e.dataTransfer.effectAllowed = "copyMove";
      }}
    >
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
      {filter && <PrimaryValue name={name} filter={filter} />}
      <span className="pl-filter-actions">
        {extra}
        {filter && (
          <button
            type="button"
            className="pl-mini pl-icon"
            aria-label={t("Collega {name} a un'entità", { name })}
            title={t("Collega a un'altra entità o a una nuova")}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setLinkAt({ x: r.left - 200, y: r.bottom + 4 });
            }}
          >
            <Icon name="link" size={14} />
          </button>
        )}
        {filter && (
          <button
            type="button"
            className="pl-mini pl-icon"
            aria-label={t("Copia {name}", { name })}
            title={t("Copia: poi «Incolla» in un'altra scheda, collegato o come copia indipendente")}
            onClick={() => copyFilterToClipboard(name)}
          >
            <Icon name="copy" size={14} />
          </button>
        )}
        {linkAt && (
          <LinkMenu
            name={name}
            x={linkAt.x}
            y={linkAt.y}
            channel={fs.channels?.length === 1 ? fs.channels[0] : MAIN_CHANNEL}
            onClose={() => setLinkAt(null)}
          />
        )}
        {filter && bypassState(config, name) !== "unsupported" && (() => {
          // bypass nativo (issue #11): il filtro resta al suo posto, si riattiva dallo stesso tasto
          const off = bypassState(config, name) === "bypassed";
          return (
            <button
              type="button"
              className="pl-mini"
              aria-pressed={off}
              aria-label={off ? t("Riattiva {name}", { name }) : t("Bypass di {name}", { name })}
              title={off ? t("In bypass: clic per riattivare questo filtro") : t("Bypass: spegne solo questo filtro")}
              onClick={() => {
                const next = setNodeBypass(config, name, !off);
                if (next) applyStructural(next);
              }}
            >
              {off ? "▶" : "⏸"}
            </button>
          );
        })()}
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

/**
 * Valore principale di un filtro (ritardo, guadagno, ...) da cliccare e scrivere, come nei blocchi
 * del grafo: Invio o uscire applica, Esc annulla. Niente per i tipi senza un valore principale (EQ).
 */
function PrimaryValue({ name, filter }: { name: string; filter: Filter }) {
  const [editing, setEditing] = useState(false);
  const params = filter.parameters as unknown as Params;
  const def = primaryDef(filter.type, params);
  if (!def || def.readonly) return null;
  const value = primaryNumber(def, params);
  if (value === null) return null;
  const shown = `${value}${def.unit ? ` ${def.unit}` : ""}`;
  if (!editing) {
    return (
      <button type="button" className="pl-value" title={t("Clic per scrivere il valore")} onClick={() => setEditing(true)}>
        {shown}
      </button>
    );
  }
  const finish = (text: string | null) => {
    setEditing(false);
    const v = text === null ? null : parsePrimary(text);
    if (v !== null && v !== value) commitParameters(name, withPrimary(def, params, v) as never);
  };
  return (
    <span className="pl-value-edit">
      <input
        className="eq-input"
        defaultValue={String(value)}
        inputMode="decimal"
        aria-label={t("Valore di {name}", { name })}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value);
          else if (e.key === "Escape") finish(null);
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
      {def.unit && <small>{def.unit}</small>}
    </span>
  );
}

/** Filtri in bypass che tornerebbero in questi step: si vedono spenti nella scheda, con Riattiva. */
function ParkedFilters({ config, steps }: { config: CamillaConfig; steps: number[] }) {
  const names = [...new Set(steps.flatMap((i) => parkedInStep(config, i)))];
  if (names.length === 0) return null;
  return (
    <ul className="pl-filters pl-parked">
      {names.map((name) => (
        <li key={name} className="pl-filter" data-type={config.filters?.[name]?.type ?? "missing"} data-parked="true">
          <span className="pl-chip">
            <span className="pl-ico" aria-hidden="true">
              ⏸
            </span>
            {name}
            <small className="pl-parked-tag">{t("in bypass")}</small>
          </span>
          <span className="pl-filter-actions">
            <button
              type="button"
              className="pl-mini pl-reenable"
              title={t("Riattiva: il filtro torna al suo posto nella catena")}
              onClick={() => {
                const next = setNodeBypass(config, name, false);
                if (next) applyStructural(next);
              }}
            >
              {t("Riattiva")}
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Tipo dei dati trascinati: un filtro di una scheda ({ name, step }). */
const FILTER_DRAG = "application/x-camilla-filter";

/** Lascia un filtro trascinato su una scheda: lo sposta lì, o con Ctrl/Alt lo collega anche lì. */
function dropFilter(e: { dataTransfer: DataTransfer; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, target: number): void {
  const raw = e.dataTransfer.getData(FILTER_DRAG);
  const config = useStudio.getState().config;
  if (!raw || !config) return;
  const { name, step } = JSON.parse(raw) as { name: string; step: number };
  if (step === target) return;
  const link = e.ctrlKey || e.altKey || e.metaKey;
  const next = link ? addFilterToStep(config, target, name) : moveFilterBetweenSteps(config, step, target, name);
  if (next !== config) applyStructural(next);
}

/** In fondo alla scheda: incolla il filtro copiato, collegato (stesso filtro) o come copia indipendente. */
function PasteBar({ config, step, chLabel }: { config: CamillaConfig; step: number; chLabel: (i: number) => string }) {
  const name = useFilterClipboard((s) => s.name);
  const fs = config.pipeline?.[step];
  if (!name || fs?.type !== "Filter" || !config.filters?.[name]) return null;
  const has = fs.names.includes(name);
  const pasteCopy = () => {
    const ch = fs.channels?.length === 1 ? fs.channels[0] : null;
    const tag = ch === null ? "Copy" : channelTag(chLabel(ch), ch);
    const copy = uniqueName({ ...config.filters, ...config.processors }, copyName(name, tag));
    const withCopy = { ...config, filters: { ...config.filters, [copy]: structuredClone(config.filters![name]) } };
    applyStructural(insertIntoStep(withCopy, step, copy));
  };
  return (
    <div className="pl-paste">
      <span className="pl-paste-what">
        <Icon name="copy" size={14} /> {t("Incolla «{name}»", { name })}
      </span>
      <button
        type="button"
        className="ghost-button"
        disabled={has}
        title={has ? t("Il filtro è già in questa entità") : t("Stesso filtro: cambiarlo cambia tutte le entità che lo usano")}
        onClick={() => applyStructural(insertIntoStep(config, step, name))}
      >
        {t("Collegato")}
      </button>
      <button type="button" className="ghost-button" title={t("Copia indipendente con un nome nuovo")} onClick={pasteCopy}>
        {t("Come copia")}
      </button>
      <button type="button" className="pl-mini" aria-label={t("Svuota gli appunti")} title={t("Svuota gli appunti")} onClick={clearFilterClipboard}>
        ×
      </button>
    </div>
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
          if (name) applyStructural(insertIntoStep(config, step, name));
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
  /** Tipo (Mixer, Processor) o nome dell'entità (campo modificabile). */
  kind: ReactNode;
  /** Riga dei canali (solo per i Filter). */
  badge: ReactNode;
  /** Azione in più nell'intestazione (es. "Unisci in un'entità"). */
  headExtra?: ReactNode;
  /** Step Filter in cui finisce un filtro trascinato su questa scheda. */
  dropStep?: number;
  bypassed: boolean;
  onBypass: () => void;
  onDelete: () => void;
  deleteLabel: string;
  children: ReactNode;
}

/** Cornice comune: riordino, numero, tipo, canali, bypass, elimina. */
function BlockFrame({ unit, drag, setBlockRef, onHandleDown, kindAttr, number, kind, badge, headExtra, dropStep, bypassed, onBypass, onDelete, deleteLabel, children }: BlockFrameProps & FrameContent) {
  const dragging = drag?.from === unit;
  const dropping = drag !== null && drag.over === unit && drag.from !== unit;
  // un filtro trascinato (HTML drag and drop) sopra questa scheda
  const [dropOver, setDropOver] = useState(false);
  return (
    <article
      ref={(el) => setBlockRef(unit, el)}
      className="pl-step"
      data-filter-drop={dropOver || undefined}
      onDragOver={(e) => {
        if (dropStep === undefined || !e.dataTransfer.types.includes(FILTER_DRAG)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = e.ctrlKey || e.altKey || e.metaKey ? "copy" : "move";
        if (!dropOver) setDropOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false);
      }}
      onDrop={(e) => {
        setDropOver(false);
        if (dropStep === undefined) return;
        e.preventDefault();
        dropFilter(e, dropStep);
      }}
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
        {typeof kind === "string" ? <span className="pl-kind">{kind}</span> : kind}
        <span className="pl-spacer" />
        {headExtra}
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
      {badge}
      {children}
    </article>
  );
}

/** Canali dello step (o della corsa): la riga dei chip, sempre visibile. */
function useChannelBadge(channels: number[] | null, count: number, chLabel: (i: number) => string, onChange: (value: number[] | null) => void) {
  return { badge: <ChannelChips count={count} labels={chLabel} value={channels} onChange={onChange} /> };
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
    body = (
      <div className="pl-body">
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
        <ParkedFilters config={config} steps={[index]} />
        <PasteBar config={config} step={index} chLabel={chLabel} />
        <AddFilter config={config} step={index} />
      </div>
    );
  }
  return (
    <BlockFrame
      {...frame}
      kindAttr={step.type}
      number={String(index + 1)}
      kind={
        fs ? (
          <EntityName value={stepName(fs)} placeholder={t("Entità senza nome")} onCommit={(name) => applyStructural(setStepName(config, index, name))} />
        ) : (
          kind
        )
      }
      badge={fs ? channelBadge.badge : null}
      bypassed={bypassed}
      onBypass={() => applyStructural(setStepBypass(config, index, !bypassed))}
      onDelete={() => onDelete(index, index)}
      deleteLabel={t("Elimina lo step {n}", { n: index + 1 })}
      dropStep={fs ? index : undefined}
    >
      {body}
    </BlockFrame>
  );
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
  // filtri in bypass (pezzi di un'entità divisa, issue #15): fuori dalla curva, tutti se lo sono tutti
  const off = group.members.filter((m) => config.pipeline?.[m.step]?.bypassed === true).map((m) => m.name);
  const allOff = off.length === names.length;
  const playing = allOff ? names : names.filter((n) => !off.includes(n));
  const isEq = EQ_CATEGORIES.has(group.category);
  const freqs = group.category === "crossover" ? crossoverFreqs(config, names) : [];
  const summary = isEq ? freqs.map((f) => `${f} Hz`).join(" · ") : groupSummary(config, group.members.map((m) => m.name));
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
            <b>{groupTitle(config, group.category, group.members.map((m) => m.name))}</b>
            <small>
              {filterCount(names.length)}
              {!allOff && off.length > 0 && ` · ${t("{n} in bypass", { n: off.length })}`}
              {summary && ` · ${summary}`}
            </small>
          </span>
          {isEq && <MiniCurve config={config} names={playing} dim={allOff} />}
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
  // un'entità divisa in pezzi dal bypass di qualche filtro (issue #15): si comporta come uno step solo
  const split = isSplitEntity(config, run.start, run.end);
  const entityEdit = (edits: { name?: string; channels?: number[] | null; bypassed?: boolean }) =>
    applyEntityEdits(config, run.start, {
      name: edits.name ?? stepName(config.pipeline?.[run.start]),
      channels: edits.channels !== undefined ? edits.channels : run.channels,
      bypassed: edits.bypassed ?? entityBypassed(config, run.start),
    });
  const channelBadge = useChannelBadge(run.channels, channelCount, chLabel, (value) =>
    applyStructural(split ? entityEdit({ channels: value }) : setRangeChannels(config, run.start, run.end, value)),
  );
  const where = run.channels === null ? t("tutti") : run.channels.map((c) => chLabel(c)).join(", ");
  const steps = run.end - run.start + 1;
  const descriptions = [
    ...new Set(Array.from({ length: steps }, (_, k) => stepName(config.pipeline?.[run.start + k])).filter((d) => d !== "")),
  ];
  // spegne (o riaccende) tutta la corsa; con dei pezzi in bypass, filtro per filtro
  const toggleBypass = () => {
    if (split) return entityEdit({ bypassed: !run.bypassed });
    if (!run.mixed) return setRangeBypass(config, run.start, run.end, !run.bypassed);
    let next = config;
    for (const g of run.groups) for (const m of g.members) next = setNodeBypass(next, m.name, true) ?? next;
    return next;
  };
  // un solo step = un'entità vera: nome modificabile; più step = vecchio stile, da unire
  const nameField =
    steps === 1 || split ? (
      <EntityName
        value={descriptions[0] ?? ""}
        placeholder={t("Entità senza nome")}
        onCommit={(name) => applyStructural(split ? entityEdit({ name }) : setStepName(config, run.start, name))}
      />
    ) : (
      <span className="pl-kind" title={t("{n} step separati sugli stessi canali, mostrati insieme", { n: steps })}>
        {descriptions.length > 0 ? descriptions.join(" · ") : t("{n} step", { n: steps })}
      </span>
    );
  const mergeButton =
    steps > 1 && canMergeSteps(config, run.start, run.end) ? (
      <button
        type="button"
        className="pl-mini pl-merge"
        title={t("Unisce questi {n} step in un solo step Filter (un'entità): stessi canali, stesso ordine, stesso suono.", { n: steps })}
        onClick={() => applyStructural(mergeSteps(config, run.start, run.end))}
      >
        {t("Unisci in un'entità")}
      </button>
    ) : null;
  return (
    <BlockFrame
      {...frame}
      kindAttr="Filter"
      number={steps > 1 ? `${run.start + 1}–${run.end + 1}` : String(run.start + 1)}
      kind={nameField}
      badge={channelBadge.badge}
      headExtra={mergeButton}
      bypassed={run.bypassed}
      onBypass={() => applyStructural(toggleBypass())}
      onDelete={() => onDelete(run.start, run.end)}
      deleteLabel={steps > 1 ? t("Elimina gli step {a}–{b}", { a: run.start + 1, b: run.end + 1 }) : t("Elimina lo step {n}", { n: run.start + 1 })}
      dropStep={run.end}
    >
      <div className="pl-body">
        <ul className="pl-filters pl-run">
          {run.groups.map((group) => {
            // anche un filtro da solo si mostra come blocco del suo tipo (curva o riassunto), tranne
            // quelli separati a mano e i tipi senza blocco (limiter, dither, ...)
            const asBlock = group.members.length > 1 || (SINGLE_BLOCK.has(group.category) && !separated.has(group.members[0].name));
            if (asBlock) {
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
        <ParkedFilters config={config} steps={Array.from({ length: run.end - run.start + 1 }, (_, k) => run.start + k)} />
        <PasteBar config={config} step={run.end} chLabel={chLabel} />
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
  const [newName, setNewName] = useState("");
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
  const mergeable = mergeableRuns(config).length;

  const openCreate = () => {
    setNewChannels(null);
    setNewName("");
    setNewFilter(filterNames[0] ?? "");
    setCreating(true);
  };

  return (
    <div className="pipeline-view">
      <section className="panel">
        <header className="eq-toolbar">
          <button type="button" className="ghost-button" onClick={openCreate} disabled={filterNames.length === 0}>
            {t("+ Entità")}
          </button>
          {mergeable > 0 && (
            <button
              type="button"
              className="ghost-button"
              onClick={() => applyStructural(mergeAllRuns(config))}
              title={t("Unisce in un'entità ogni gruppo di step consecutivi sugli stessi canali. Stesso suono; si può annullare.")}
            >
              {t("Unisci tutto ({n})", { n: mergeable })}
            </button>
          )}
          <button type="button" className="ghost-button" onClick={() => setView("filters")} title={t("Apre la pagina Filtri: tutti i filtri definiti, dove sono usati, azioni su più filtri")}>
            {t("Filtri")}
            {unusedCount > 0 && <span className="fp-open-count" title={t("{n} non usati", { n: unusedCount })}>{unusedCount}</span>}
          </button>
          <button
            type="button"
            className="ghost-button"
            aria-pressed={grouped}
            onClick={() => setGroupingEnabled(!grouped)}
            title={t("Unisce gli step consecutivi sugli stessi canali e raggruppa i filtri per categoria: crossover ed EQ insieme, ritardo e guadagno, FIR. La config non cambia.")}
          >
            {t("Raggruppa")}
          </button>
          <Help label={t("Come si usa la pipeline")}>
            {t("Ogni scheda è un'entità (uno step Filter): nome, canali e i suoi filtri in ordine, divisi per tipo. Clic sul nome per rinominarla, sui canali per collegarla o scollegarla.")}
            {t("Blocchi: clic per vederne i filtri · EQ: grafico e tabella dei soli filtri del blocco · Separa mostra i filtri uno per uno, ⊕ li rimette nel blocco.")}
            {t("Step separati sugli stessi canali (config vecchie) appaiono in una scheda sola: «Unisci in un'entità» li rende uno step vero, con lo stesso suono.")}
            {t("Trascina la maniglia per spostare una scheda · Bypass ed elimina valgono per tutta la scheda · Filtri: tutti i filtri definiti, anche quelli non usati.")}
          </Help>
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
              <button type="button" className="ghost-button" onClick={() => { setOrphan(null); setView("filters"); }}>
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
        <Dialog title={t("Nuova entità")} onClose={() => setCreating(false)}>
          <label className="eq-field">
            <span>{t("Nome")}</span>
            <input className="eq-input pl-dialog-input" value={newName} placeholder={t("es. Front L")} onChange={(e) => setNewName(e.currentTarget.value)} />
          </label>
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
          <p className="pl-sub">{t("L'entità viene aggiunta in coda alla pipeline; poi si può trascinare dove serve e aggiungere altri filtri.")}</p>
          <div className="pl-dialog-actions">
            <button type="button" className="ghost-button" onClick={() => setCreating(false)}>
              {t("Annulla")}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={!newFilter || (newChannels !== null && newChannels.length === 0)}
              onClick={() => {
                const added = addFilterStep(config, newChannels, [newFilter]);
                const at = (added.pipeline ?? []).length - 1;
                applyStructural(newName.trim() ? setStepName(added, at, newName) : added);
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
