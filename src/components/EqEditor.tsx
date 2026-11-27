import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useEqInteraction } from "./eqInteraction.ts";
import { canReorder, reorderFilter, slotFromItemId } from "../eq/reorder.ts";
import { NumberField } from "./NumberField.tsx";
import { addStudioNode, parseStudioName, removeFilter, setFilterKind, setNodeBypass } from "../eq/edit.ts";
import { stepsUsing } from "../pipeline/steps.ts";
import { deleteFilterEverywhere, renameFilter } from "../pipeline/edit.ts";
import { askConfirm, askText, showMessage } from "../state/dialogs.ts";
import { Icon } from "./Icon.tsx";
import { LinkMenu, UnlinkMenu, unlinkEverywhere, usePopover } from "./LinkMenu.tsx";
import { FilterForm } from "./FilterForm.tsx";
import { typeLabel } from "../filters/catalog.ts";
import type { Params } from "../filters/catalog.ts";

/** Tipi di filtro "EQ" che possono non avere un nodo nel grafico (vedi otherFilters). */
const OTHER_EQ_TYPES: ReadonlySet<string> = new Set(["Biquad", "BiquadCombo", "DiffEq"]);
import { NODE_TYPES, ORDERS, convertNode, freqMax, newPeaking, widthLabel, withFreqGain, withWidth, GAIN_LIMIT_DB, FREQ_MIN_HZ } from "../eq/nodes.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import { EqGraph } from "./EqGraph.tsx";
import { chainHasFir, gainFactor, outputChannelCount, filterOutputs } from "../eq/chain.ts";
import type { ChainItem } from "../eq/chain.ts";
import { linToDb } from "../eq/freq.ts";
import { formatFreq, formatWidth, subtypeLabel } from "../eq/nodes.ts";
import { DB_RANGES, MAIN_CHANNEL, buildNodeViews, computeViewChain, focusViews } from "../eq/plot.ts";
import type { NodeView } from "../eq/plot.ts";
import { applyStructural, beginGesture, clearError, commitParameters, dismissExternalChange, endGesture, ensureFirCurves, previewParameters, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, DelayParameters, GainParameters } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";
import { Help } from "./Help.tsx";
import { useOverflowFade } from "../lib/overflowFade.ts";

const PROBE = [1000];

function formatGainDb(db: number): string {
  if (db <= -300) return t("muto");
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

/** Testo breve per un elemento della catena che non è un nodo. */
function describeItem(item: ChainItem): string {
  switch (item.kind) {
    case "mixer": {
      const level = item.response ? linToDb(Math.abs(item.response.re[0])) : 0;
      const inverted = item.response !== null && item.response.re[0] < 0;
      return `${formatGainDb(level)}${inverted ? ` · ${t("invertito")}` : ""}`;
    }
    case "gain": {
      const p = item.filter?.parameters as GainParameters;
      const factor = gainFactor(p);
      return `${formatGainDb(linToDb(Math.abs(factor)))}${factor < 0 ? ` · ${t("invertito")}` : ""}`;
    }
    case "delay": {
      const p = item.filter?.parameters as DelayParameters;
      return `${p.delay} ${p.unit ?? "ms"}`;
    }
    case "fir":
      return "FIR";
    default:
      return item.filter?.type ?? "";
  }
}

function outputsLabel(outputs: readonly number[], labels: readonly string[]): string {
  return outputs.map((c) => labels[c] ?? `Out ${c + 1}`).join(", ");
}

function ChainStrip({ items, views }: { items: ChainItem[]; views: NodeView[] }) {
  const colors = new Map(views.map((v) => [v.node.name, v.color]));
  return (
    <ol className="eq-chain" aria-label={t("Catena di elaborazione del canale")}>
      {items.map((item) => (
        <li key={item.id} className="eq-chain-item" data-kind={item.kind} data-bypassed={item.bypassed} title={item.note}>
          {colors.has(item.name) && <i style={{ background: colors.get(item.name) }} />}
          <b>{item.name}</b>
          {item.kind !== "eq" && <span>{describeItem(item)}</span>}
          {item.note && item.kind === "fir" && !item.response && <span className="eq-chain-warn">!</span>}
        </li>
      ))}
    </ol>
  );
}

/** Selezione condivisa tra grafico, pannello del nodo e tabella dei filtri. */
export interface NodeSelection {
  selected: string | null;
  select: (name: string) => void;
}

export interface NodeTableProps {
  views: NodeView[];
  labels: string[];
  onGoMain: () => void;
  /** Con la selezione, ogni riga (condivisa o no) apre l'editor del filtro. */
  selection?: NodeSelection;
  /** Sola lettura (modifiche bloccate): i valori restano testo. */
  readOnly?: boolean;
  /** Canale mostrato: "Collega a" → "Nuova entità" nasce lì. */
  channel?: number;
}

const stopClick = (e: { stopPropagation: () => void }) => e.stopPropagation();

export function NodeTable({ views, labels, onGoMain, selection, readOnly = false, channel = MAIN_CHANNEL }: NodeTableProps) {
  const config = useStudio((s) => s.config);
  // menu "Collega a" (tasto destro sulla riga o icona della catena)
  const [linkMenu, setLinkMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  // menu "Scollega" (filtro su più uscite: solo da questo canale o da tutti)
  const [unlinkMenu, setUnlinkMenu] = useState<UnlinkAt | null>(null);
  // trascinamento di una riga per la maniglia: cambia l'ordine dei filtri nella pipeline
  const [drag, setDrag] = useState<{ from: string; over: string | null; after: boolean } | null>(null);
  const slotOf = (name: string | null) => slotFromItemId(views.find((v) => v.node.name === name)?.itemId ?? null);
  const dropAllowed = (over: string | null): boolean => {
    const a = slotOf(drag?.from ?? null);
    const b = slotOf(over);
    return config !== null && a !== null && b !== null && canReorder(config, a, b);
  };
  const onGripMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    const row = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((el) => (el as HTMLElement).closest?.<HTMLElement>("[data-eqrow]"))
      .find((el): el is HTMLElement => el != null);
    if (!row) {
      if (drag.over !== null) setDrag({ ...drag, over: null });
      return;
    }
    const r = row.getBoundingClientRect();
    const over = row.dataset.eqrow ?? null;
    const after = e.clientY > r.top + r.height / 2;
    if (over !== drag.over || after !== drag.after) setDrag({ ...drag, over, after });
  };
  const onGripUp = () => {
    const cfg = useStudio.getState().config;
    const a = slotOf(drag?.from ?? null);
    const b = slotOf(drag?.over ?? null);
    if (drag && cfg && a && b) {
      const next = reorderFilter(cfg, a, b, drag.after);
      if (next !== cfg) applyStructural(next);
    }
    setDrag(null);
  };
  if (views.length === 0) {
    return <p className="panel-note">{t("Su questo canale non ci sono filtri parametrici.")}</p>;
  }
  return (
    <div className="eq-rows">
      {linkMenu && <LinkMenu name={linkMenu.name} x={linkMenu.x} y={linkMenu.y} channel={channel} onClose={() => setLinkMenu(null)} />}
      {unlinkMenu && (
        <UnlinkMenu name={unlinkMenu.name} x={unlinkMenu.x} y={unlinkMenu.y} channel={channel} outputs={unlinkMenu.outputs} onClose={() => setUnlinkMenu(null)} />
      )}
      {views.map((view) => {
        // i filtri del Main visti da un canale si modificano nel Main
        const params = config && !readOnly && !view.locked ? paramsOf(config, view.node.name) : null;
        const draggable = params !== null && view.itemId !== null;
        const dropState = drag && drag.over === view.node.name && drag.from !== view.node.name ? (dropAllowed(view.node.name) ? (drag.after ? "after" : "before") : "no") : undefined;
        return (
        <div
          key={view.node.name}
          className="eq-row"
          data-eqrow={view.node.name}
          data-drop={dropState}
          data-dragging={drag?.from === view.node.name}
          data-draggable={draggable}
          data-editable={params !== null}
          data-bypassed={view.bypassed}
          data-selected={selection?.selected === view.node.name}
          data-selectable={selection !== undefined}
          role={selection ? "button" : undefined}
          tabIndex={selection ? 0 : undefined}
          aria-pressed={selection ? selection.selected === view.node.name : undefined}
          title={selection ? t("Clic per modificare il filtro") : undefined}
          onClick={() => selection?.select(view.node.name)}
          onContextMenu={(e) => {
            if (readOnly || view.bypassed) return;
            e.preventDefault();
            setLinkMenu({ name: view.node.name, x: e.clientX, y: e.clientY });
          }}
          onKeyDown={(e) => {
            if (!selection || e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              selection.select(view.node.name);
            }
          }}
        >
          {draggable && (
            <span
              className="eq-row-grip"
              title={t("Trascina per cambiare l'ordine")}
              aria-hidden="true"
              onClick={stopClick}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ from: view.node.name, over: null, after: false });
              }}
              onPointerMove={onGripMove}
              onPointerUp={onGripUp}
              onPointerCancel={() => setDrag(null)}
            >
              ⋮⋮
            </span>
          )}
          <span className="eq-dot" style={{ background: view.color }}>
            {view.index + 1}
          </span>
          <span className="eq-row-name">
            <b>{view.node.name}</b>
            {view.locked ? (
              <small>
                {t("filtro del Main")} ·{" "}
                <button
                  type="button"
                  className="link-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onGoMain();
                  }}
                >
                  {t("modifica nel Main")}
                </button>
              </small>
            ) : view.shared && (
              <small title={t("Modificarlo cambia anche gli altri canali che lo usano")}>
                {t("condiviso")} · {outputsLabel(view.usedByOutputs, labels)}
              </small>
            )}
          </span>
          {config && params ? (
            // i clic nei campi non selezionano la riga (e non spostano la pagina sul pannello)
            <span className="eq-row-fields" onClick={stopClick} onKeyDown={stopClick}>
              <NodeFields view={view} config={config} params={params} compact />
              <span className="eq-row-actions">
                {view.bypass !== "unsupported" && (
                  <button
                    type="button"
                    className="ghost-button eq-row-bypass"
                    aria-pressed={view.bypassed}
                    title={view.bypassed ? t("Riattiva") : t("Bypass")}
                    onClick={() => toggleBypass(config, view)}
                  >
                    {view.bypassed ? t("Riattiva") : t("Bypass")}
                  </button>
                )}
                {!readOnly && !view.bypassed && (
                  <button
                    type="button"
                    className="ghost-button eq-row-icon"
                    aria-label={t("Collega {name} a un'entità", { name: view.node.name })}
                    title={t("Collega a un'altra entità o a una nuova (anche col tasto destro sulla riga)")}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setLinkMenu({ name: view.node.name, x: r.left - 220, y: r.bottom + 4 });
                    }}
                  >
                    <Icon name="link" size={16} />
                  </button>
                )}
                {!readOnly && !view.bypassed && stepsUsing(config, view.node.name).length > 0 && (
                  <button
                    type="button"
                    className="ghost-button eq-row-icon"
                    aria-label={t("Scollega {name}", { name: view.node.name })}
                    title={
                      view.usedByOutputs.length > 1
                        ? t("Scollega: solo da questo canale o da tutti; resta definito (lo trovi in Filtri)")
                        : t("Scollega: esce dalla sua entità, ma resta definito (lo trovi in Filtri)")
                    }
                    onClick={(e) => onUnlinkClick(config, view, e, setUnlinkMenu)}
                  >
                    <Icon name="unlink" size={16} />
                  </button>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    className="ghost-button eq-row-icon eq-row-delete"
                    aria-label={t("Elimina {name}", { name: view.node.name })}
                    title={t("Elimina il filtro")}
                    onClick={() => void deleteFilterAsk(view.node.name, view.shared)}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </span>
            </span>
          ) : (
            <>
              <span className="eq-row-type">{subtypeLabel(view.node.subtype)}</span>
              <span className="eq-row-value eq-row-freq">{formatFreq(view.node.freq)}</span>
              <span className="eq-row-value eq-row-gain">
                {view.node.gain === null ? "—" : `${view.node.gain >= 0 ? "+" : ""}${view.node.gain} dB`}
              </span>
              <span className="eq-row-value eq-row-width">{formatWidth(view.node) || "—"}</span>
            </>
          )}
        </div>
        );
      })}
    </div>
  );
}


function paramsOf(config: CamillaConfig, name: string): FilterParameters | null {
  const f = config.filters?.[name];
  return f ? (f.parameters as unknown as FilterParameters) : null;
}

function changeType(config: CamillaConfig, view: NodeView, typeId: string): void {
  const choice = NODE_TYPES.find((nt) => nt.id === typeId);
  if (!choice) return;
  const next = convertNode(view.node, choice);
  if (next.type === view.node.filterType) commitParameters(view.node.name, next.parameters);
  else applyStructural(setFilterKind(config, view.node.name, next.type, next.parameters));
}

function toggleBypass(config: CamillaConfig, view: NodeView): void {
  const next = setNodeBypass(config, view.node.name, !view.bypassed);
  if (next) applyStructural(next);
}

type UnlinkAt = { name: string; outputs: number[]; x: number; y: number };

/**
 * Icona "scollega": un filtro su una sola uscita esce subito dalla sua entità; su più uscite si
 * apre il menu per scegliere "solo da questo canale" o "da tutti".
 */
function onUnlinkClick(config: CamillaConfig, view: NodeView, e: { currentTarget: HTMLElement }, open: (at: UnlinkAt) => void): void {
  if (view.usedByOutputs.length > 1) {
    const r = e.currentTarget.getBoundingClientRect();
    open({ name: view.node.name, outputs: view.usedByOutputs, x: r.left - 220, y: r.bottom + 4 });
  } else {
    unlinkEverywhere(config, view.node.name);
  }
}

/** Chiede il nuovo nome e rinomina il filtro (definizione e ogni step che lo usa); null se annullato. */
async function renameAsk(name: string): Promise<string | null> {
  const to = await askText({
    title: t("Rinomina «{name}»", { name }),
    body: t("Il nome cambia ovunque il filtro è usato. Si può annullare con Ctrl+Z."),
    input: { label: t("Nome"), value: name },
    confirmLabel: t("Rinomina"),
  });
  const cfg = useStudio.getState().config;
  if (to === null || to === name || !cfg) return null;
  const next = renameFilter(cfg, name, to);
  if (!next) {
    await showMessage(t("Nome non valido"), t("Nome non valido o già usato da un altro filtro o processor"));
    return null;
  }
  applyStructural(next);
  return to;
}

/** Nome del filtro con la matita: clic per rinominarlo. */
function RenameName({ name, onRenamed, className }: { name: string; onRenamed: (from: string, to: string) => void; className?: string }) {
  return (
    <button
      type="button"
      className={`eq-rename ${className ?? ""}`}
      title={t("Clic per rinominare il filtro")}
      aria-label={t("Rinomina {name}", { name })}
      onClick={async () => {
        const to = await renameAsk(name);
        if (to) onRenamed(name, to);
      }}
    >
      <b>{name}</b>
      <Icon name="rename" size={13} />
    </button>
  );
}

/** Elimina, dopo conferma: dalla config e da ogni entità. */
async function deleteFilterAsk(name: string, shared: boolean): Promise<void> {
  const ok = await askConfirm({
    title: t("Eliminare il filtro \"{name}\"?", { name }),
    body: shared
      ? t("È usato da più canali: sparisce da tutti. Si può annullare con Ctrl+Z.")
      : t("Viene tolto dalla config. Si può annullare con Ctrl+Z."),
    confirmLabel: t("Elimina"),
    danger: true,
  });
  const cfg = useStudio.getState().config;
  if (!ok || !cfg) return;
  applyStructural(parseStudioName(name) ? removeFilter(cfg, name) : deleteFilterEverywhere(cfg, name));
}

/** Unità breve della larghezza nella riga della tabella: [prima, dopo] il campo. */
function compactWidthUnit(kind: NodeView["node"]["widthKind"]): [string | undefined, string | undefined] {
  switch (kind) {
    case "q":
      return ["Q", undefined];
    case "bandwidth":
      return [undefined, t("ott.")];
    case "slope":
      return [undefined, `dB/${t("ott.")}`];
    default:
      return [undefined, undefined];
  }
}

/**
 * Tipo, frequenza, guadagno e larghezza di un nodo: gli stessi campi nel pannello sotto
 * il grafico e nelle righe della tabella (`compact`). Nella tabella ogni campo è una cella,
 * e quelli che il tipo non ha diventano un trattino, così le colonne restano allineate.
 */
/** Filtri che "+ Filtro" sa creare in un blocco, con valori di partenza sensati. */
const ADD_CHOICES: ReadonlyArray<{ label: string; type: "Biquad" | "BiquadCombo"; parameters: FilterParameters }> = [
  ...NODE_TYPES.map((nt) => {
    const freq = /Highpass/.test(nt.subtype) ? 80 : /Lowpass/.test(nt.subtype) ? 2000 : nt.subtype === "Lowshelf" ? 100 : nt.subtype === "Highshelf" ? 8000 : 1000;
    const made = convertNode({ name: "", filterType: nt.filterType, subtype: nt.subtype, freq, gain: 0, widthKind: null, width: null }, nt);
    if (/LinkwitzRiley/.test(nt.subtype)) (made.parameters as Record<string, unknown>).order = 4;
    return { label: nt.label, type: made.type, parameters: made.parameters };
  }),
  { label: "Tilt", type: "BiquadCombo", parameters: { type: "Tilt", gain: 0 } as unknown as FilterParameters },
];

/** Menu "+ Filtro": sceglie il tipo e lo crea dentro il blocco. */
function AddFilterMenu({ x, y, onPick, onClose }: { x: number; y: number; onPick: (choice: (typeof ADD_CHOICES)[number]) => void; onClose: () => void }) {
  const { ref, at } = usePopover(x, y, onClose);
  return (
    <div ref={ref} className="link-menu" role="menu" aria-label={t("Aggiungi un filtro al blocco")} style={{ left: at.left, top: at.top }}>
      <div className="link-menu-title">{t("Aggiungi al blocco")}</div>
      {ADD_CHOICES.map((c) => (
        <button
          key={c.label}
          type="button"
          role="menuitem"
          onClick={() => {
            onPick(c);
            onClose();
          }}
        >
          <b>{t(c.label)}</b>
        </button>
      ))}
    </div>
  );
}

/** Rotella su un campo del nodo: anteprima dal vivo sui parametri più recenti (un solo Annulla alla fine). */
function liveParameters(name: string, next: (params: FilterParameters) => FilterParameters): void {
  const config = useStudio.getState().config;
  const params = config ? paramsOf(config, name) : null;
  if (!params) return;
  beginGesture();
  previewParameters(name, next(params));
}

function NodeFields({ view, config, params, compact = false }: { view: NodeView; config: CamillaConfig; params: FilterParameters; compact?: boolean }) {
  const { node } = view;
  const name = node.name;
  const samplerate = config.devices.samplerate;
  const typeId = NODE_TYPES.find((nt) => nt.subtype === node.subtype)?.id ?? "";
  const widthKind = node.widthKind;
  const cell = (key: string, content: ReactNode, kind = "value") =>
    compact ? (
      <span key={key} className={`eq-row-${kind} eq-row-cell eq-row-${key}`}>
        {content ?? "—"}
      </span>
    ) : (
      content
    );
  const [widthPrefix, widthUnit] = compactWidthUnit(widthKind);

  const typeSelect = (
    <select
      className="select"
      value={typeId}
      aria-label={compact ? t("Tipo") : undefined}
      onChange={(e) => changeType(config, view, e.currentTarget.value)}
    >
      {typeId === "" && <option value="">{subtypeLabel(node.subtype)}</option>}
      {NODE_TYPES.map((nt) => (
        <option key={nt.id} value={nt.id}>
          {t(nt.label)}
        </option>
      ))}
    </select>
  );
  const orderSelect = (
    <select
      className="select"
      value={node.width ?? 2}
      aria-label={compact ? t("Pendenza") : undefined}
      onChange={(e) => commitParameters(name, withWidth(params, "order", Number(e.currentTarget.value)))}
    >
      {ORDERS.map((o) => (
        <option key={o} value={o}>
          {o * 6} dB/{t("ott")}
        </option>
      ))}
    </select>
  );

  return (
    <>
      {cell(
        "type",
        compact ? (
          typeSelect
        ) : (
          <label className="eq-field">
            <span>{t("Tipo")}</span>
            {typeSelect}
          </label>
        ),
        "type",
      )}
      {cell(
        "freq",
        <NumberField
          label={t("Frequenza")}
          unit="Hz"
          compact={compact}
          value={node.freq}
          min={FREQ_MIN_HZ}
          max={freqMax(samplerate)}
          step={1}
          onCommit={(v) => commitParameters(name, withFreqGain(params, v, node.gain, samplerate))}
          onLive={(v) => liveParameters(name, (p) => withFreqGain(p, v, node.gain, samplerate))}
          onLiveEnd={endGesture}
        />,
      )}
      {cell(
        "gain",
        node.gain !== null ? (
          <NumberField
            label={t("Guadagno")}
            unit="dB"
            compact={compact}
            value={node.gain}
            min={-GAIN_LIMIT_DB}
            max={GAIN_LIMIT_DB}
            step={0.1}
            onCommit={(v) => commitParameters(name, withFreqGain(params, node.freq, v, samplerate))}
            onLive={(v) => liveParameters(name, (p) => withFreqGain(p, node.freq, v, samplerate))}
            onLiveEnd={endGesture}
          />
        ) : null,
      )}
      {cell(
        "width",
        widthKind === "order" && node.width !== null ? (
          compact ? (
            orderSelect
          ) : (
            <label className="eq-field">
              <span>{t("Pendenza")}</span>
              {orderSelect}
            </label>
          )
        ) : widthKind !== null && node.width !== null ? (
          <NumberField
            label={widthLabel(widthKind)}
            compact={compact}
            prefix={widthPrefix}
            unit={compact ? widthUnit : undefined}
            value={node.width}
            step={widthKind === "slope" ? 0.5 : 0.01}
            onCommit={(v) => commitParameters(name, withWidth(params, widthKind, v))}
            onLive={(v) => liveParameters(name, (p) => withWidth(p, widthKind, v))}
            onLiveEnd={endGesture}
          />
        ) : null,
      )}
    </>
  );
}

function NodePanel({ view, config, params, labels, onRemove, channel, onRenamed }: { view: NodeView; config: CamillaConfig; params: FilterParameters; labels: readonly string[]; onRemove: (() => void) | null; channel: number; onRenamed: (from: string, to: string) => void }) {
  const [linkAt, setLinkAt] = useState<{ x: number; y: number } | null>(null);
  const [unlinkAt, setUnlinkAt] = useState<UnlinkAt | null>(null);
  const canLink = !view.bypassed;
  return (
    <div className="eq-node-panel">
      <span className="eq-dot" style={{ background: view.color }}>
        {view.index + 1}
      </span>
      <RenameName name={view.node.name} onRenamed={onRenamed} className="eq-node-name" />
      {view.shared && (
        <small className="eq-node-shared" title={t("Modificarlo cambia anche gli altri canali che lo usano")}>
          {view.locked ? `${t("filtro del Main")} · ` : ""}
          {t("condiviso")} · {outputsLabel(view.usedByOutputs, labels)} · {t("la modifica vale per tutti questi canali")}
        </small>
      )}
      <NodeFields view={view} config={config} params={params} />
      <div className="eq-node-actions">
        {view.bypass !== "unsupported" && (
          <button type="button" className="ghost-button" aria-pressed={view.bypassed} onClick={() => toggleBypass(config, view)}>
            {view.bypassed ? t("Riattiva") : t("Bypass")}
          </button>
        )}
        {canLink && (
          <button
            type="button"
            className="ghost-button eq-row-icon"
            aria-label={t("Collega {name} a un'entità", { name: view.node.name })}
            title={t("Collega a un'altra entità o a una nuova (anche col tasto destro sulla riga)")}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setLinkAt({ x: r.left - 220, y: r.bottom + 4 });
            }}
          >
            <Icon name="link" size={16} />
          </button>
        )}
        {canLink && stepsUsing(config, view.node.name).length > 0 && (
          <button
            type="button"
            className="ghost-button eq-row-icon"
            aria-label={t("Scollega {name}", { name: view.node.name })}
            title={
              view.usedByOutputs.length > 1
                ? t("Scollega: solo da questo canale o da tutti; resta definito (lo trovi in Filtri)")
                : t("Scollega: esce dalla sua entità, ma resta definito (lo trovi in Filtri)")
            }
            onClick={(e) => onUnlinkClick(config, view, e, setUnlinkAt)}
          >
            <Icon name="unlink" size={16} />
          </button>
        )}
        {onRemove ? (
          <button type="button" className="ghost-button danger" onClick={onRemove}>
            {t("Elimina")}
          </button>
        ) : (
          <button
            type="button"
            className="ghost-button eq-row-icon eq-row-delete"
            aria-label={t("Elimina {name}", { name: view.node.name })}
            title={t("Elimina il filtro")}
            onClick={() => void deleteFilterAsk(view.node.name, view.shared)}
          >
            <Icon name="trash" size={16} />
          </button>
        )}
        {linkAt && <LinkMenu name={view.node.name} x={linkAt.x} y={linkAt.y} channel={channel} onClose={() => setLinkAt(null)} />}
        {unlinkAt && (
          <UnlinkMenu name={unlinkAt.name} x={unlinkAt.x} y={unlinkAt.y} channel={channel} outputs={unlinkAt.outputs} onClose={() => setUnlinkAt(null)} />
        )}
      </div>
    </div>
  );
}

interface MenuState {
  name: string;
  x: number;
  y: number;
}

function NodeMenu({ menu, view, config, onClose, onRemove }: { menu: MenuState; view: NodeView | undefined; config: CamillaConfig; onClose: () => void; onRemove: (() => void) | null }) {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);
  if (!view) return null;
  const { node } = view;
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div className="eq-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} role="menu">
      <div className="eq-menu-title">{node.name}</div>
      {NODE_TYPES.map((nt) => (
        <button
          key={nt.id}
          type="button"
          role="menuitemradio"
          aria-checked={nt.subtype === node.subtype}
          onClick={run(() => changeType(config, view, nt.id))}
        >
          {t(nt.label)}
        </button>
      ))}
      <hr />
      {view.bypass !== "unsupported" && (
        <button type="button" role="menuitem" onClick={run(() => toggleBypass(config, view))}>
          {view.bypassed ? t("Riattiva") : t("Bypass")}
        </button>
      )}
      {onRemove && (
        <button type="button" role="menuitem" className="danger" onClick={run(onRemove)}>
          {t("Elimina")}
        </button>
      )}
    </div>
  );
}

export interface EqEditorProps {
  channel: number;
  onChannelChange: (channel: number) => void;
  /** Nodo da preselezionare (nome del filtro). */
  initialSelected?: string | null;
  /** Mostra le schede dei canali (Main + uscite). */
  showChannels?: boolean;
  /** Esc senza nodo selezionato. */
  onEscape?: () => void;
  /** Sola lettura: si guarda soltanto (nessuna modifica da grafico, pannello o tastiera). */
  readOnly?: boolean;
  /** Chiamata quando una modifica viene rifiutata per la sola lettura. */
  onRefuse?: () => void;
  /** Contenuto extra dopo il pannello (la pagina EQ ci mette la tabella dei filtri). */
  renderAside?: (views: NodeView[], shownChannel: number, selection: NodeSelection) => ReactNode;
  /**
   * Blocco raggruppato della Pipeline: si vedono e si modificano solo questi filtri;
   * `onAdd` crea il filtro nuovo dentro il blocco (doppio clic sul grafico).
   */
  focus?: {
    names: readonly string[];
    onAdd: (config: CamillaConfig, parameters: FilterParameters, type?: "Biquad" | "BiquadCombo") => string | null;
    /** Elimina un filtro del blocco (dalla config e dalla pipeline). */
    onRemove: (config: CamillaConfig, name: string) => void;
    /** Un filtro del blocco ha cambiato nome. */
    onRename?: (from: string, to: string) => void;
  };
}

export function EqEditor({ channel, onChannelChange, initialSelected = null, showChannels = true, onEscape, renderAside, readOnly = false, onRefuse, focus }: EqEditorProps) {
  const chipsRef = useOverflowFade<HTMLDivElement>();
  const connection = useStudio((s) => s.connection);
  const config = useStudio((s) => s.config);
  const fir = useEq((s) => s.fir);
  const labels = useChannelLabels("playback");

  const setChannel = onChannelChange;
  const [rangeId, setRangeId] = useState("30");
  const [showFir, setShowFir] = useState(true);
  const [showSingles, setShowSingles] = useState(true);
  const [showPhase, setShowPhase] = useState(false);
  const [showDelay, setShowDelay] = useState(false);

  const outputs = config ? outputChannelCount(config) : 0;
  const isMain = channel === MAIN_CHANNEL;
  const shownChannel = isMain ? MAIN_CHANNEL : Math.min(channel, Math.max(0, outputs - 1));
  const range = DB_RANGES.find((r) => r.id === rangeId) ?? DB_RANGES[1];

  useEffect(() => {
    if (config) ensureFirCurves(config);
  }, [config]);

  const focusNames = focus?.names;
  const only = useMemo(() => (focusNames ? new Set(focusNames) : null), [focusNames]);
  const fullChain = useMemo(
    () => (config ? computeViewChain(config, shownChannel, PROBE, { fir }) : null),
    [config, shownChannel, fir],
  );
  const chain = useMemo(
    () => (fullChain && only ? { ...fullChain, items: fullChain.items.filter((item) => only.has(item.name)) } : fullChain),
    [fullChain, only],
  );
  const views = useMemo(() => {
    if (!config || !fullChain) return [];
    const all = buildNodeViews(config, fullChain);
    return only ? focusViews(all, only) : all;
  }, [config, fullChain, only]);
  /**
   * Filtri EQ della catena (o del blocco) che non hanno un nodo nel grafico: tilt, equalizzatore
   * grafico, PEQ a 5 punti, biquad liberi, DiffEq. Si modificano con il modulo completo sotto.
   */
  const otherFilters = useMemo(() => {
    if (!chain) return [];
    const nodes = new Set(views.map((v) => v.node.name));
    const seen = new Set<string>();
    return chain.items.filter((item) => {
      if (!item.filter || !OTHER_EQ_TYPES.has(item.filter.type) || nodes.has(item.name) || seen.has(item.name)) return false;
      seen.add(item.name);
      return true;
    });
  }, [chain, views]);
  const past = useEq((s) => s.past.length);
  const future = useEq((s) => s.future.length);
  const externalChange = useEq((s) => s.externalChange);
  const error = useEq((s) => s.error);
  const [selected, setSelected] = useState<string | null>(initialSelected);
  useEffect(() => setSelected(initialSelected), [initialSelected]);
  const panelRef = useRef<HTMLFieldSetElement>(null);
  const scrollToPanel = useRef(false);
  const selectFromTable = useCallback((name: string) => {
    setSelected(name);
    scrollToPanel.current = true;
  }, []);
  useEffect(() => {
    if (!scrollToPanel.current) return;
    scrollToPanel.current = false;
    panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const renamed = (from: string, to: string) => {
    focus?.onRename?.(from, to);
    setSelected((cur) => (cur === from ? to : cur));
  };
  const [addAt, setAddAt] = useState<{ x: number; y: number } | null>(null);
  const closeAdd = useCallback(() => setAddAt(null), []);
  const addChoice = (choice: (typeof ADD_CHOICES)[number]) => {
    const cfg = useStudio.getState().config;
    if (!cfg || !focus) return;
    const added = focus.onAdd(cfg, choice.parameters, choice.type);
    if (added) setSelected(added);
  };

  const attach = useEqInteraction({
    readOnly,
    onRefuse,
    onSelect: setSelected,
    onAdd: (freq, gain) => {
      const cfg = useStudio.getState().config;
      if (!cfg) return;
      if (focus) {
        const added = focus.onAdd(cfg, newPeaking(freq, gain, cfg.devices.samplerate));
        if (added) setSelected(added);
        return;
      }
      const channels =
        shownChannel === MAIN_CHANNEL
          ? Array.from({ length: outputChannelCount(cfg) }, (_, i) => i)
          : [shownChannel];
      const { config: next, name } = addStudioNode(cfg, channels, newPeaking(freq, gain, cfg.devices.samplerate));
      applyStructural(next);
      setSelected(name);
    },
    onMenu: (name, x, y) => {
      setSelected(name);
      setMenu({ name, x, y });
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (readOnly) {
        if (e.key === "Escape") {
          if (selected) setSelected(null);
          else onEscape?.();
        }
        return;
      }
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        const cfg = useStudio.getState().config;
        const v = views.find((x) => x.node.name === selected);
        if (cfg && v && (focus || v.studio)) {
          if (focus) focus.onRemove(cfg, selected);
          else applyStructural(removeFilter(cfg, selected));
          setSelected(null);
        }
      } else if (e.key === "Escape") {
        if (selected) setSelected(null);
        else onEscape?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, views, onEscape, readOnly, focus]);

  if (!config || !chain) {
    return (
      <div className="empty">
        <div className="empty-title">
          {connection === "closed" ? t("CamillaDSP non raggiungibile") : t("Connessione a CamillaDSP…")}
        </div>
        <p>{t("Il grafico compare appena viene letta la configurazione.")}</p>
      </div>
    );
  }

  const selectedView = views.find((v) => v.node.name === selected);
  /** Chi si può eliminare da qui: nel blocco tutti, altrimenti solo i filtri di Studio. */
  const removerFor = (view: NodeView | undefined): (() => void) | null => {
    if (!view || (!focus && !view.studio)) return null;
    const name = view.node.name;
    return () => {
      const cfg = useStudio.getState().config;
      if (!cfg) return;
      if (focus) focus.onRemove(cfg, name);
      else applyStructural(removeFilter(cfg, name));
      setSelected(null);
    };
  };
  const selectedParams = selected ? paramsOf(config, selected) : null;
  /**
   * Uscite su cui agisce il filtro selezionato (si illuminano in alto). Senza selezione, nella
   * finestra di un blocco: le uscite del blocco.
   */
  const appliedOn = new Set<number>(
    config
      ? selected
        ? filterOutputs(config, selected)
        : focus
          ? focus.names.flatMap((n) => filterOutputs(config, n))
          : []
      : [],
  );
  const appliedTitle = (label: string) =>
    selected ? t("{name} è applicato su {ch}", { name: selected, ch: label }) : t("Il blocco agisce su {ch}", { ch: label });
  const hasFir = chainHasFir(chain);
  const firLoading = chain.items.some(
    (item) => item.kind === "fir" && !item.response && item.note === t("curva del FIR in caricamento"),
  );

  return (
    <>
      <section className="panel eq-panel">
        <header className="eq-toolbar">
          {showChannels && <div className="chips" role="tablist" aria-label={t("Canale di uscita")} ref={chipsRef}>
            <button
              type="button"
              role="tab"
              className="chip chip-main"
              aria-selected={isMain}
              title={t("Filtri che agiscono su tutte le uscite")}
              onClick={() => setChannel(MAIN_CHANNEL)}
            >
              Main
            </button>
            {labels.map((label, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                className="chip"
                aria-selected={!isMain && i === shownChannel}
                data-applied={appliedOn.has(i) || undefined}
                title={appliedOn.has(i) ? appliedTitle(label) : undefined}
                onClick={() => setChannel(i)}
              >
                {label}
              </button>
            ))}
          </div>}
          {!showChannels && labels.length > 0 && (
            <div className="chips eq-applied" aria-label={t("Uscite su cui agisce")}>
              {labels.map((label, i) => (
                <span key={i} className="chip" data-applied={appliedOn.has(i) || undefined} title={appliedOn.has(i) ? appliedTitle(label) : undefined}>
                  {label}
                </span>
              ))}
            </div>
          )}
          <div className="eq-toolbar-spacer" />
          {focus && (
            <button
              type="button"
              className="ghost-button"
              disabled={readOnly}
              title={t("Scegli il tipo: il filtro nasce dentro questo blocco (come col doppio clic sul grafico)")}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAddAt({ x: r.left, y: r.bottom + 4 });
              }}
            >
              + {t("Filtro")}
            </button>
          )}
          {addAt && <AddFilterMenu x={addAt.x} y={addAt.y} onPick={addChoice} onClose={closeAdd} />}
          <button type="button" className="ghost-button" disabled={readOnly || past === 0} onClick={undo} title={t("Annulla (Ctrl+Z)")}>
            ↶ {t("Annulla")}
          </button>
          <button type="button" className="ghost-button" disabled={readOnly || future === 0} onClick={redo} title={t("Ripristina (Ctrl+Y)")}>
            ↷
          </button>
          <label className="toggle">
            <input type="checkbox" checked={showSingles} onChange={(e) => setShowSingles(e.currentTarget.checked)} />
            {t("Curve singole")}
          </label>
          <label className="toggle" data-disabled={!hasFir}>
            <input
              type="checkbox"
              checked={showFir && hasFir}
              disabled={!hasFir}
              onChange={(e) => setShowFir(e.currentTarget.checked)}
            />
            FIR{firLoading ? "…" : ""}
          </label>
          <label className="toggle">
            <input type="checkbox" checked={showPhase} onChange={(e) => setShowPhase(e.currentTarget.checked)} />
            {t("Fase")}
          </label>
          {showPhase && (
            <label className="toggle" title={t("Aggiunge alla fase il ritardo dei filtri Delay")}>
              <input type="checkbox" checked={showDelay} onChange={(e) => setShowDelay(e.currentTarget.checked)} />
              {t("Ritardi")}
            </label>
          )}
          <select
            className="select"
            aria-label={t("Scala verticale")}
            value={range.id}
            onChange={(e) => setRangeId(e.currentTarget.value)}
          >
            {DB_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </header>

        {externalChange && (
          <div className="eq-banner">
            {t("La configurazione è stata cambiata da un altro programma: il grafico mostra quella nuova.")}
            <button type="button" className="ghost-button" onClick={dismissExternalChange}>
              OK
            </button>
          </div>
        )}
        {error && (
          <div className="eq-banner" data-kind="error">
            {error}
            <button type="button" className="ghost-button" onClick={clearError}>
              {t("Chiudi")}
            </button>
          </div>
        )}

        <EqGraph
          channel={shownChannel}
          range={range}
          showFir={showFir}
          showSingles={showSingles}
          showPhase={showPhase}
          showDelay={showDelay}
          selected={selected}
          attach={attach}
          only={only}
        />

        <div className="eq-legend">
          <span className="legend-item" data-line="total">
            {t("Risposta dell'EQ")}
          </span>
          {hasFir && showFir && (
            <span className="legend-item" data-line="fir">
              {t("Totale con i FIR")}
            </span>
          )}
          {showPhase && (
            <span className="legend-item" data-line="phase">
              {t("Fase")}{showDelay ? "" : ` ${t("(senza ritardi)")}`}
            </span>
          )}
          <Help label={t("Come si usa il grafico")}>
            {t("Trascina un nodo per frequenza e guadagno · rotella del mouse (o Alt+trascina) per Q / pendenza · Shift per la regolazione fine · doppio clic su un punto vuoto per aggiungere una campana · tasto destro sul nodo per il menu.")}
            {t("La curva mostra la forma dell'EQ: i guadagni piatti (filtri Gain e mixer) non sono inclusi.")}
            {t("Nella tabella dei filtri: tipo, frequenza, guadagno e Q si scrivono direttamente nella riga · la maniglia ⋮⋮ a sinistra cambia l'ordine trascinando (solo tra filtri sugli stessi canali; l'ordine non cambia la curva).")}
          </Help>
          <span className="legend-note">
            {config.devices.samplerate / 1000} kHz
            {chain.sourceChannel !== null && ` · ${t("da In {n}", { n: chain.sourceChannel + 1 })}`}
          </span>
        </div>

        {selectedView && selectedParams ? (
          <fieldset className="eq-readonly-fs" disabled={readOnly} ref={panelRef}>
            <NodePanel view={selectedView} config={config} params={selectedParams} labels={labels} onRemove={removerFor(selectedView)} channel={shownChannel} onRenamed={renamed} />
          </fieldset>
        ) : null}
        {menu && (
          <NodeMenu
            menu={menu}
            view={views.find((v) => v.node.name === menu.name)}
            config={config}
            onClose={closeMenu}
            onRemove={removerFor(views.find((v) => v.node.name === menu.name))}
          />
        )}

        <ChainStrip items={chain.items} views={views} />

        {otherFilters.length > 0 && (
          <fieldset className="eq-readonly-fs eq-others" disabled={readOnly}>
            <div className="eq-others-head">
              <b>{t("Altri filtri")}</b>
              <small>{t("Senza un punto da trascinare nel grafico (tilt, equalizzatore grafico, PEQ a 5 punti, ...): si modificano qui.")}</small>
            </div>
            {otherFilters.map((item) => (
              <div key={item.name} className="eq-other">
                <div className="eq-other-title">
                  <RenameName name={item.name} onRenamed={renamed} />
                  <small>{t(typeLabel(item.filter!.type, item.filter!.parameters as unknown as Params))}</small>
                  {item.usedByOutputs.length > 1 && (
                    <small className="eq-node-shared">
                      {t("condiviso")} · {outputsLabel(item.usedByOutputs, labels)} · {t("la modifica vale per tutti questi canali")}
                    </small>
                  )}
                </div>
                <FilterForm name={item.name} kind="filter" type={item.filter!.type} parameters={item.filter!.parameters as unknown as Record<string, unknown>} />
              </div>
            ))}
          </fieldset>
        )}

        {chain.warnings.length > 0 && (
          <ul className="eq-warnings">
            {chain.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </section>

      {renderAside?.(views, shownChannel, { selected, select: selectFromTable })}
    </>
  );
}
