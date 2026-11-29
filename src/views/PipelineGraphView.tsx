import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { useEditLock } from "../state/lock.ts";
import { layoutApi } from "../api/configs.ts";
import { BlockPalette, Glyph } from "../components/BlockPalette.tsx";
import { FilterForm } from "../components/FilterForm.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { formatDelay, formatSignedDb, gainDb } from "../channels/model.ts";
import { nodeFromFilter, formatFreq, subtypeLabel } from "../eq/nodes.ts";
import { nodeColor } from "../eq/plot.ts";
import { EqEditor } from "../components/EqEditor.tsx";
import { NodeMeter } from "../components/NodeMeter.tsx";
import { MAIN_CHANNEL, eqChannelFor } from "../eq/plot.ts";
import { outputChannelCount } from "../eq/chain.ts";
import { PATCH_MIN_DB, patchCells } from "../mixer/patch.ts";
import { muteTitle, outputMute, rowMuted, rowMutes, setOutputMute, setRowMute } from "../channels/mute.ts";
import {
  setMixerSourceGainLinked as setMixerSourceGain,
  setMixerSourceInvertedLinked as setMixerSourceInverted,
  setMixerSourceMuteLinked as setMixerSourceMute,
  toggleMixerSourceLinked as toggleMixerSource,
} from "../channels/linked.ts";
import { inputMuteTitle, inputMuted, setInputMute } from "../channels/inputs.ts";
import { EQ_TYPES, glyphFor, parsePrimary, primaryDef, primaryNumber, stepPrimary, typeLabel, withPrimary } from "../filters/catalog.ts";
import type { PaletteEntry, Params, PrimaryDef } from "../filters/catalog.ts";
import { readableDb } from "./MixerView.tsx";
import { LONG_PRESS_MS, TAP_MOVE_PX, createTapTracker, pinchStart, pinchView, tapPort } from "../lib/gestures.ts";
import type { PendingPort, PinchStart } from "../lib/gestures.ts";
import { isCoarsePointer, showPressRing } from "../lib/touchContext.ts";
import { applyCompiled, compileGraph, compiledStructureSig, configStructureSig, graphFromConfig } from "../graph/compile.ts";
import {
  channelsInto,
  portChannels,
  setBlockPorts,
  connectPorts,
  deleteNode,
  dropInvalidPorts,
  freeBlock,
  freeMixer,
  freePortPair,
  insertOnCable,
  insertOnCableAt,
  isFree,
  liftBlock,
  moveCableEnd,
  removeCable,
  renameRef,
  updateNode,
} from "../graph/edit.ts";
import {
  GRID,
  MIXER_CELL_W,
  MIXER_MUTE_W,
  MIXER_GUTTER,
  MIXER_PAD,
  MIXER_ROW,
  cableMid,
  cablePath,
  graphBounds,
  nodeSize,
  portCounts,
  portPoint,
  resolveLayout,
  snapPosition,
  tracePortChannel,
} from "../graph/model.ts";
import { blockPorts } from "../graph/model.ts";
import type { Cable, Graph, GraphNode, Layout, Point, PortRef } from "../graph/model.ts";
import {
  addFilterToStep,
  addMixer,
  clampMixerDb,
  deleteFilterEverywhere,
  deleteProcessorEverywhere,
  duplicateFilter,
  duplicateProcessor,
  findSource,
  mixerMuteState,
  renameFilter,
  renameProcessor,
  setMixerChannelCounts,
  uniqueName,
} from "../pipeline/edit.ts";
import { applyStructural, clearError, commitParameters, endGesture, previewStructural, redo, undo, useEq } from "../state/eq.ts";
import { activeConfigName, effectiveMeta, setMetaDraft, useConfigFiles } from "../state/configFiles.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import { openEq, setView as setPageView } from "../state/ui.ts";
import { Help } from "../components/Help.tsx";
import type { CamillaConfig, DelayParameters, Filter, GainParameters } from "../types/camilla.ts";
import { PipelineView } from "./PipelineView.tsx";
import { unusedFilters } from "../filters/usage.ts";
import { MiniCurve } from "../components/MiniCurve.tsx";
import { GroupEqDialog } from "./GroupEqDialog.tsx";
import type { GroupEqTarget } from "./GroupEqDialog.tsx";
import { GROUP_PREFIX, collapseGraph, entityFrames, layoutWithEntities } from "../graph/groups.ts";
import { isParked } from "../filters/bypass.ts";
import { bypassState, setNodeBypass } from "../eq/edit.ts";
import type { EntityFrame } from "../graph/groups.ts";
import { EntityDialog } from "./EntityDialog.tsx";
import type { CollapsedGraph, GraphGroup } from "../graph/groups.ts";
import { EQ_CATEGORIES, filterCategory, groupKind, groupPipeline } from "../pipeline/groups.ts";
import { CATEGORY_GLYPH, filterCount, groupSummary, groupTitle } from "../pipeline/groupText.ts";
import { regroupFilters, separateFilters, setGroupingEnabled, useGroups, useSeparatedFilters } from "../state/groups.ts";
import "./graph.css";
import { dec, t } from "../i18n/index.ts";
import { createWheelClassifier, wheelDeltaY } from "../lib/wheel.ts";
import { notifyLocked } from "../components/EditLockToggle.tsx";

/** Zoom minimo al quale il testo dei blocchi si legge ancora. */
const READABLE_K = 0.75;
const MARGIN = 40;
const MIN_K = 0.25;
const MAX_K = 2;
const RED = "var(--red)";
/** Sotto questo zoom i blocchi si disegnano semplificati (icona e curva, niente dettagli). */
const LOD_K = 0.55;
/** Prefisso delle posizioni della vista raggruppata nel layout salvato. */
const GROUPED_LAYOUT = "g|";

interface View {
  x: number;
  y: number;
  k: number;
}

type Selection =
  | { type: "node"; id: string }
  | { type: "cable"; id: string }
  | { type: "mix"; mixer: string; dest: number; channel: number };

/** Casella di un nodo Mixer colpita dal puntatore. */
interface MixHit {
  dest: number;
  channel: number;
}

type Gesture =
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number; moved: boolean; clickNode: string | null; clickCable: string | null; clickMix: Selection | null }
  | { kind: "node"; id: string; sx: number; sy: number; orig: Point; moved: boolean; alt: boolean; cell: MixHit | null; value: boolean; group?: Record<string, Point>; entityStep?: number }
  | { kind: "marquee"; start: Point; moved: boolean }
  | { kind: "wire"; from: PortRef; side: "in" | "out"; sx: number; sy: number; moved: boolean }
  | {
      kind: "reconnect";
      cableId: string;
      end: "from" | "to";
      /**
       * Iniziato su una porta già collegata o sul cavo: senza trascinare, un tocco sulla porta fa il
       * collegamento a tocchi e un clic sul cavo lo seleziona (`select`).
       */
      tap?: { node: string; port: number; side: "in" | "out"; sx: number; sy: number; moved: boolean; select?: string };
    };

interface Wire {
  anchor: Point;
  x: number;
  y: number;
  reverse: boolean;
}



// ---------------------------------------------------------------------------
// Testi dei nodi
// ---------------------------------------------------------------------------

function definitionOf(config: CamillaConfig, node: GraphNode): { type: string; parameters: Params; kind: "filter" | "processor" } | null {
  if (node.filter !== undefined) {
    const f = config.filters?.[node.filter];
    return f ? { type: f.type, parameters: f.parameters as Params, kind: "filter" } : null;
  }
  if (node.processor !== undefined) {
    const p = config.processors?.[node.processor];
    return p ? { type: p.type, parameters: p.parameters, kind: "processor" } : null;
  }
  return null;
}

function blockDetail(config: CamillaConfig, node: GraphNode): string {
  const def = definitionOf(config, node);
  if (!def) return t("non definito");
  if (def.kind === "filter") {
    const filter = config.filters![node.filter!] as Filter;
    if (filter.type === "Gain") return formatSignedDb(gainDb(filter.parameters as GainParameters));
    if (filter.type === "Delay") return formatDelay(filter.parameters as DelayParameters);
    if (filter.type === "Limiter" || filter.type === "Loudness") {
      const pd = primaryDef(filter.type);
      if (pd) return primaryText(filter.type, pd, filter.parameters as Params);
    }
    if (filter.type === "Biquad" || filter.type === "BiquadCombo") {
      const eq = nodeFromFilter(node.filter!, filter);
      if (eq) return `${subtypeLabel(eq.subtype)} ${formatFreq(eq.freq)}`;
    }
  }
  return typeLabel(def.type, def.parameters);
}

const blockTitle = (node: GraphNode) => node.filter ?? node.processor ?? "";

/** Valore principale di un blocco filtro, se ne ha uno modificabile dal nodo. */
function primaryOfNode(config: CamillaConfig, node: GraphNode): { def: PrimaryDef; params: Params; name: string; type: string } | null {
  if (node.kind !== "block" || node.filter === undefined) return null;
  const f = config.filters?.[node.filter];
  if (!f) return null;
  const params = f.parameters as Params;
  const def = primaryDef(f.type, params);
  return def ? { def, params, name: node.filter, type: f.type } : null;
}

/**
 * Blocco raggruppato con un filtro solo che non è un EQ (ritardo, guadagno...): si comporta come quel
 * filtro (clic per selezionarlo, rotella per regolarlo, clic sul numero per scriverlo).
 */
function soloMemberOf(graph: Graph | null | undefined, config: CamillaConfig | null | undefined, n: GraphNode | undefined): GraphNode | undefined {
  if (!graph || !config || n?.kind !== "group" || n.members?.length !== 1) return undefined;
  const m = graph.nodes.find((x) => x.id === n.members![0]);
  const f = m?.filter !== undefined ? config.filters?.[m.filter] : undefined;
  return m && f && !EQ_TYPES.has(f.type) ? m : undefined;
}

/** Il valore principale scritto sul nodo (con `override` durante la rotella). */
function primaryText(type: string, def: PrimaryDef, params: Params, override?: number): string {
  const v = override ?? primaryNumber(def, params);
  if (type === "Volume") return t("Fader {name}", { name: String(params.fader ?? "") });
  if (v === null) return typeLabel(type, params);
  if (type === "Delay") return formatDelay({ delay: v, unit: (params.unit as DelayParameters["unit"]) ?? "ms" });
  if (type === "Gain" && def.unit === "") return `× ${dec(String(v))}`;
  if (type === "Loudness") return t("Rif. {v}", { v: formatSignedDb(v) });
  return formatSignedDb(v);
}

/** Campo di testo che applica con Invio o uscendo, annulla con Esc. */
function InlineNumber({ initial, unit, className, onDone }: { initial: string; unit?: string; className?: string; onDone: (value: number | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (apply: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(apply ? parsePrimary(ref.current?.value ?? "") : null);
  };
  return (
    <span className={`gr-inline ${className ?? ""}`} data-ui>
      <input
        ref={ref}
        defaultValue={initial}
        inputMode="decimal"
        aria-label={t("Valore")}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(true);
          else if (e.key === "Escape") {
            e.stopPropagation();
            finish(false);
          }
        }}
        onBlur={() => finish(true)}
      />
      {unit && <small>{unit}</small>}
    </span>
  );
}

/** Il nodo sta a valle di un mixer (i suoi canali sono quelli di uscita). */
function afterMixer(graph: Graph, id: string): boolean {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const c of graph.cables) {
      if (c.to.node !== cur || seen.has(c.from.node)) continue;
      if (graph.nodes.find((n) => n.id === c.from.node)?.kind === "mixer") return true;
      seen.add(c.from.node);
      stack.push(c.from.node);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Pannello del nodo selezionato
// ---------------------------------------------------------------------------

interface Ctx {
  graph: Graph;
  config: CamillaConfig;
  capture: readonly string[];
  playback: readonly string[];
  commit: (graph: Graph, config: CamillaConfig, always?: boolean) => void;
  remap: (idMap: Record<string, string>) => void;
  place: (id: string, at: Point) => void;
  pos: (id: string) => Point;
  select: (s: Selection | null) => void;
  toast: (text: string) => void;
  /** Pipeline bloccata: niente modifiche alla struttura. */
  locked: boolean;
}

function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const done = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="eq-field">
      <span>{t("Nome")}</span>
      <input
        className="eq-input"
        value={draft ?? value}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") setDraft(null);
        }}
      />
    </label>
  );
}

function NodePanel({ node, ctx, onClose }: { node: GraphNode; ctx: Ctx; onClose: () => void }) {
  const { graph, config } = ctx;
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setConfirm(false), [node.id]);

  if (node.kind === "input" || node.kind === "output") {
    const labels = node.kind === "input" ? ctx.capture : ctx.playback;
    return (
      <aside className="gr-panel" data-ui>
        <header>
          <div>
            <strong>{labels[node.channel ?? 0]}</strong>
            <small>{node.kind === "input" ? t("Ingresso del dispositivo") : t("Uscita del dispositivo")}</small>
          </div>
          <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi pannello")}>
            ✕
          </button>
        </header>
        <Help>{t("Trascina dalla porta a un'altra porta per collegare. Ogni cavo porta un solo canale.")}</Help>
      </aside>
    );
  }

  if (node.kind === "mixer") {
    const mixer = config.mixers?.[node.mixer ?? ""];
    return (
      <aside className="gr-panel" data-ui>
        <header>
          <div>
            <strong>{t("Mixer {name}", { name: node.mixer ?? "" })}</strong>
            <small>{t("Mescola e smista i canali")}</small>
          </div>
          <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi pannello")}>
            ✕
          </button>
        </header>
        {mixer && (
          <div className="pl-editor">
            <NumberField
              label={t("Ingressi")}
              disabled={ctx.locked}
              value={mixer.channels.in}
              min={1}
              step={1}
              onCommit={(v) => {
                const next = setMixerChannelCounts(config, node.mixer!, v, mixer.channels.out);
                ctx.commit(dropInvalidPorts(graph, next), next);
              }}
            />
            <NumberField
              label={t("Uscite")}
              disabled={ctx.locked}
              value={mixer.channels.out}
              min={1}
              step={1}
              onCommit={(v) => {
                const next = setMixerChannelCounts(config, node.mixer!, mixer.channels.in, v);
                ctx.commit(dropInvalidPorts(graph, next), next);
              }}
            />
          </div>
        )}
        {mixer && (
          <fieldset className="gr-fieldset gr-mx-mutes" disabled={ctx.locked}>
            <span className="gr-label">{t("Uscite mute")}</span>
            {rowMutes(config, node.mixer!).map((muted, dest) => {
              const outName = mixer.labels?.[dest]?.trim() || `Out ${dest + 1}`;
              return (
                <label key={dest} className="pl-check" title={t("Silenzia l'uscita {name}", { name: outName })}>
                  <input
                    type="checkbox"
                    checked={muted}
                    onChange={(e) => applyStructural(setRowMute(config, node.mixer!, dest, e.currentTarget.checked))}
                  />
                  {outName}
                </label>
              );
            })}
          </fieldset>
        )}
        <Help>
          {t("Il routing interno è la tabella nel nodo (colonne = ingressi, righe = uscite): clic su una casella vuota per collegare a 0 dB, clic sul valore per modificarlo (poi anche con la rotella), tasto destro per fase, mute e scollega.")}
        </Help>
        <div className="gr-actions">
          {confirm ? (
            <span className="gr-confirm">
              {t("Eliminare?")}
              <button
                type="button"
                className="ghost-button danger"
                onClick={() => {
                  ctx.commit(deleteNode(graph, node.id), config);
                  onClose();
                }}
              >
                {t("Sì, elimina")}
              </button>
              <button type="button" className="ghost-button" onClick={() => setConfirm(false)}>
                {t("Annulla")}
              </button>
            </span>
          ) : (
            <button type="button" className="ghost-button danger" disabled={ctx.locked} onClick={() => setConfirm(true)}>
              {t("Elimina")}
            </button>
          )}
        </div>
      </aside>
    );
  }

  const def = definitionOf(config, node);
  const name = blockTitle(node);
  const channels = channelsInto(graph, node.id);
  const names = afterMixer(graph, node.id) ? ctx.playback : ctx.capture;
  const sharedWith = graph.nodes.filter((n) => n.id !== node.id && n.filter === node.filter && node.filter !== undefined).length;
  const free = isFree(graph, node.id);
  const ports = blockPorts(node);
  const maxPorts = Math.max(ctx.config.devices.playback.channels, ctx.config.devices.capture.channels, ports);
  const portCh = portChannels(graph, node);
  const setPorts = (n: number) => ctx.commit(setBlockPorts(graph, node.id, Math.min(maxPorts, Math.max(1, n))), config);

  const rename = (to: string) => {
    const kind = node.filter !== undefined ? "filter" : "processor";
    const next = kind === "filter" ? renameFilter(config, name, to) : renameProcessor(config, name, to);
    if (!next) {
      ctx.toast(t("Nome non valido o già usato da un altro filtro o processor"));
      return;
    }
    const r = renameRef(graph, kind, name, to);
    ctx.remap(r.idMap);
    ctx.commit(r.graph, next, true);
    if (r.idMap[node.id]) ctx.select({ type: "node", id: r.idMap[node.id] });
  };

  const duplicate = () => {
    const r = node.filter !== undefined ? duplicateFilter(config, name) : duplicateProcessor(config, name);
    if (!r) return;
    const placed = freeBlock(graph, node.filter !== undefined ? { filter: r.name } : { processor: r.name }, ports);
    const at = ctx.pos(node.id);
    ctx.place(placed.node.id, { x: at.x + 30, y: at.y + 70 });
    ctx.commit(placed.graph, r.config, true);
    ctx.select({ type: "node", id: placed.node.id });
  };

  const isSeparated = node.filter !== undefined && useGroups.getState().separated.has(node.filter);

  const remove = () => {
    let next = config;
    if (free) next = node.filter !== undefined ? deleteFilterEverywhere(config, name) : deleteProcessorEverywhere(config, name);
    const g2 = deleteNode(graph, node.id);
    // il filtro resta definito finché un altro nodo lo usa
    const stillUsed = g2.nodes.some((n) => (node.filter !== undefined ? n.filter === name : n.processor === name));
    ctx.commit(g2, stillUsed ? config : next, free && !stillUsed);
    onClose();
  };

  return (
    <aside className="gr-panel" data-ui>
      <header>
        <div>
          <strong>{name}</strong>
          <small>{def ? typeLabel(def.type, def.parameters) : t("Non definito")}{free ? ` · ${node.filter !== undefined && isParked(config, name) ? t("in bypass") : t("non collegato")}` : ""}</small>
        </div>
        <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi pannello")}>
          ✕
        </button>
      </header>
      {ctx.locked && <p className="gr-note">{t("Pipeline bloccata: parametri in sola lettura.")}</p>}
      <fieldset className="gr-fieldset" disabled={ctx.locked}>
      <NameField value={name} onCommit={rename} />
      <div className="gr-ports-row">
        <span className="gr-label">{t("Numero di canali")}</span>
        <div className="gr-stepper" role="group" aria-label={t("Numero di canali")}>
          <button type="button" className="ghost-button" disabled={ctx.locked || ports <= 1} aria-label={t("Un canale in meno")} onClick={() => setPorts(ports - 1)}>
            −
          </button>
          <output aria-live="polite">{ports}</output>
          <button type="button" className="ghost-button" disabled={ctx.locked || ports >= maxPorts} aria-label={t("Un canale in più")} onClick={() => setPorts(ports + 1)}>
            +
          </button>
        </div>
        {ports < maxPorts && ports > 1 && portCh.some((c, i) => i === ports - 1 && c !== null) && <span className="gr-note">{t("Togliere l'ultima porta stacca i suoi cavi.")}</span>}
      </div>
      {sharedWith > 0 && (
        <p className="gr-note gr-shared-note">{t("Questo filtro è usato anche da altri {n} blocchi: una modifica vale per tutti.", { n: sharedWith })}</p>
      )}
      {def && <FilterForm name={name} kind={def.kind} type={def.type} parameters={def.parameters} />}
      </fieldset>
      <div className="gr-channels">
        <span className="gr-label">{t("Canali sulle porte")}</span>
        {channels.length > 0 ? (
          <ol className="gr-port-list">
            {portCh.map((c, i) => (
              <li key={i}>
                {t("Porta {n}:", { n: i + 1 })} {c === null ? <em>{t("vuota")}</em> : names[c] ?? t("Canale {n}", { n: c + 1 })}
              </li>
            ))}
          </ol>
        ) : (
          <span className="gr-note">{t("Nessuno: i canali si decidono con i cavi.")}</span>
        )}
      </div>
      {def && EQ_TYPES.has(def.type) && (
        <button type="button" className="ghost-button" onClick={() => openEq(eqChannelFor(config, name, channels[0] ?? 0), name)}>
          {t("Apri nell'EQ")}
        </button>
      )}
      {isSeparated && (
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            // come nella vista elenco: tornano insieme tutti i filtri separati della stessa catena
            const sep = useGroups.getState().separated;
            const chain = [...collapseGraph(graph, config).groups.values()].find((g) => g.members.includes(node.id));
            regroupFilters(chain ? chain.names.filter((n) => sep.has(n)) : [name]);
            onClose();
          }}
        >
          {t("Rimetti nel blocco")}
        </button>
      )}
      <fieldset className="gr-fieldset" disabled={ctx.locked}>
      {node.filter !== undefined && isParked(config, name) && (
        <p className="gr-note">{t("Filtro in bypass: Riattiva lo rimette al suo posto nella catena.")}</p>
      )}
      <div className="gr-actions">
        {node.filter !== undefined && bypassState(config, name) !== "unsupported" ? (
          <button
            type="button"
            className="ghost-button"
            aria-pressed={bypassState(config, name) === "bypassed"}
            title={t("Spegne solo questo filtro; per tutta l'entità usa il nome sul riquadro")}
            onClick={() => {
              const next = setNodeBypass(config, name, bypassState(config, name) !== "bypassed");
              if (next) applyStructural(next);
            }}
          >
            {bypassState(config, name) === "bypassed" ? t("Riattiva") : t("Bypass")}
          </button>
        ) : (
          <button
            type="button"
            className="ghost-button"
            aria-pressed={node.bypassed === true}
            onClick={() => ctx.commit(updateNode(graph, node.id, { bypassed: node.bypassed !== true }), config)}
          >
            {node.bypassed ? t("Riattiva") : t("Bypass")}
          </button>
        )}
        <button type="button" className="ghost-button" disabled={ctx.locked} onClick={duplicate}>
          {t("Duplica")}
        </button>
        {confirm ? (
          <span className="gr-confirm">
            {t("Eliminare?")}
            <button type="button" className="ghost-button danger" onClick={remove}>
              {t("Sì, elimina")}
            </button>
            <button type="button" className="ghost-button" onClick={() => setConfirm(false)}>
              {t("Annulla")}
            </button>
          </span>
        ) : (
          <button type="button" className="ghost-button danger" disabled={ctx.locked} onClick={() => setConfirm(true)}>
            {t("Elimina")}
          </button>
        )}
      </div>
      </fieldset>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Pannello di un blocco raggruppato
// ---------------------------------------------------------------------------

/** I filtri del gruppo che suonano: quelli in bypass non entrano nella curva (tutti, se lo sono tutti). */
function activeNames(group: GraphGroup): string[] {
  if (group.bypassed || group.bypassedNames.length === 0) return group.names;
  const off = new Set(group.bypassedNames);
  return group.names.filter((n) => !off.has(n));
}

function GroupPanel({ group, ctx, onClose, onOpenEq }: { group: GraphGroup; ctx: Ctx; onClose: () => void; onOpenEq: () => void }) {
  const { graph, config } = ctx;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const bypassed = group.bypassed;
  // spegne (o riaccende) i filtri del blocco, uno per uno, in una sola modifica
  const setBypass = () => {
    let next = config;
    for (const name of group.names) next = setNodeBypass(next, name, !bypassed) ?? next;
    applyStructural(next);
  };
  return (
    <aside className="gr-panel" data-ui>
      <header>
        <div>
          <strong>
            {CATEGORY_GLYPH[group.category]} {groupTitle(config, group.category, group.names)} · {filterCount(group.members.length)}
          </strong>
          <small>{group.channels.map((c) => ctx.playback[c] ?? t("Canale {n}", { n: c + 1 })).join(", ")}</small>
        </div>
        <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi pannello")}>
          ✕
        </button>
      </header>
      <ol className="gr-group-list">
        {group.members.map((id) => {
          const m = byId.get(id);
          const off = m?.bypassed === true;
          return (
            <li key={id} data-bypassed={off}>
              <b>{m?.filter}</b>
              <span>{off ? t("in bypass") : m ? blockDetail(config, m) : ""}</span>
            </li>
          );
        })}
      </ol>
      <div className="gr-actions">
        {EQ_CATEGORIES.has(group.category) && (
          <button type="button" className="ghost-button cfg-primary" onClick={onOpenEq}>
            {t("Apri EQ del blocco")}
          </button>
        )}
        <button type="button" className="ghost-button" aria-pressed={bypassed} disabled={ctx.locked} onClick={setBypass}>
          {bypassed ? t("Riattiva") : t("Bypass")}
        </button>
        <button
          type="button"
          className="ghost-button"
          title={t("Mostra questi filtri uno per uno")}
          onClick={() => {
            separateFilters(group.names);
            onClose();
          }}
        >
          {t("Separa")}
        </button>
      </div>
      <Help>{t("Blocco raggruppato: filtri consecutivi della stessa categoria sugli stessi canali. È solo un modo di vederli: la config non cambia. Il pulsante Raggruppa nella barra lo spegne.")}</Help>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Blocco raggruppato "esploso": i suoi filtri in fila, con i cavi, modificabili
// ---------------------------------------------------------------------------

const PEEK_GAP = 44;
const PEEK_PAD = 40;
const PEEK_HEAD = 36;

/** Dimensioni del blocco esploso (per centrarlo sul gruppo). */
/** Un filtro dentro il riquadro aperto: come sul grafo, più lo spazio per il suo tasto "⋯". */
const peekNodeSize = (m: GraphNode, config: CamillaConfig) => {
  const z = nodeSize(m, config);
  return { w: z.w + 22, h: z.h };
};

function peekSize(members: GraphNode[], config: CamillaConfig): { w: number; h: number } {
  const sizes = members.map((m) => peekNodeSize(m, config));
  const h = Math.max(NODE_H_MIN, ...sizes.map((z) => z.h));
  const w = PEEK_PAD * 2 + sizes.reduce((a, z) => a + z.w, 0) + PEEK_GAP * Math.max(0, members.length - 1);
  return { w, h: PEEK_HEAD + h + 20 };
}
const NODE_H_MIN = 56;

function GroupPeek({
  group,
  ctx,
  at,
  onClose,
  onSettings,
  onMemberPanel,
  armed,
  onArm,
  preview,
}: {
  group: GraphGroup;
  ctx: Ctx;
  /** Angolo in alto a sinistra, in coordinate del grafo. */
  at: Point;
  onClose: () => void;
  onSettings: () => void;
  onMemberPanel: (id: string) => void;
  /** Filtro cliccato: la rotella sopra di lui ne regola il valore. */
  armed: string | null;
  onArm: (id: string) => void;
  /** Valore in anteprima durante la rotella (chiave `p:<id>`). */
  preview: { key: string; value: number } | null;
}) {
  const { graph, config, locked } = ctx;
  const [editing, setEditing] = useState<string | null>(null);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const members = group.members.map((id) => byId.get(id)).filter((n): n is GraphNode => n !== undefined);
  if (members.length === 0) return null;
  const sizes = members.map((m) => peekNodeSize(m, config));
  const { w, h } = peekSize(members, config);
  const rowH = h - PEEK_HEAD - 20;
  let x = PEEK_PAD;
  const placed = members.map((_m, i) => {
    const p = { x, y: PEEK_HEAD + (rowH - sizes[i].h) / 2 };
    x += sizes[i].w + PEEK_GAP;
    return p;
  });
  const ports = blockPorts(members[0]);
  // un filo per canale: entra a sinistra, attraversa i filtri, esce a destra
  const wires = Array.from({ length: ports }, (_, port) => {
    const pts: Point[] = [];
    members.forEach((m, i) => {
      pts.push(portPoint(m, config, placed[i], "in", port));
      pts.push(portPoint(m, config, placed[i], "out", port));
    });
    const first = pts[0];
    const last = pts[pts.length - 1];
    const segs = [cablePath({ x: 0, y: first.y }, first)];
    for (let k = 1; k + 1 < pts.length; k += 2) segs.push(cablePath(pts[k], pts[k + 1]));
    segs.push(cablePath(last, { x: w, y: last.y }));
    return { d: segs.join(" "), color: nodeColor(group.channels[port] ?? port), y: first.y, yOut: last.y };
  });
  return (
    <div className="gr-peek" data-ui style={{ left: at.x, top: at.y, width: w, height: h }} onPointerDown={(e) => e.stopPropagation()}>
      <header className="gr-peek-head">
        <strong>
          {CATEGORY_GLYPH[group.category]} {groupTitle(config, group.category, group.names)}
        </strong>
        <small title={group.channels.map((c) => ctx.playback[c] ?? t("Canale {n}", { n: c + 1 })).join(", ")}>
          {group.channels.map((c) => ctx.playback[c] ?? t("Canale {n}", { n: c + 1 })).join(", ")}
        </small>
        <button type="button" className="ghost-button" onClick={onSettings} title={t("Bypass del blocco, Separa")}>
          ⋯
        </button>
        <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi")}>
          ×
        </button>
      </header>
      <svg className="gr-peek-wires" width={w} height={h} aria-hidden="true">
        {wires.map((wire, i) => (
          <path key={i} d={wire.d} stroke={wire.color} className="gr-cable" />
        ))}
      </svg>
      {members.map((m, i) => {
        const def = definitionOf(config, m);
        const prim = primaryOfNode(config, m);
        const editable = prim !== null && !prim.def.readonly && !locked;
        return (
          <div
            key={m.id}
            className="gr-node gr-peek-node"
            data-kind="block"
            data-peek-member={m.id}
            data-selected={armed === m.id}
            onClick={() => onArm(m.id)}
            data-bypassed={m.bypassed === true}
            style={{ left: placed[i].x, top: placed[i].y, width: sizes[i].w, height: sizes[i].h }}
            title={editable ? t("Clic sul valore per modificarlo · dopo il clic, rotella: regola") : undefined}
          >
            <span className="gr-glyph">
              <Glyph name={def ? glyphFor(def.type, def.parameters) : "generic"} size={20} />
            </span>
            <span className="gr-node-text">
              <span className="gr-node-label">{blockTitle(m)}</span>
              {editing === m.id && prim ? (
                <InlineNumber
                  initial={dec(String(primaryNumber(prim.def, prim.params) ?? ""))}
                  unit={prim.def.unit}
                  onDone={(v) => {
                    setEditing(null);
                    if (v === null) return;
                    const f = useStudio.getState().config?.filters?.[prim.name];
                    if (f) commitParameters(prim.name, withPrimary(prim.def, f.parameters as Params, v) as never);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="gr-node-detail gr-peek-value"
                  data-editable={editable}
                  disabled={!editable}
                  onClick={() => setEditing(m.id)}
                >
                  {prim && preview?.key === `p:${m.id}` ? primaryText(prim.type, prim.def, prim.params, preview.value) : blockDetail(config, m)}
                </button>
              )}
            </span>
            <button type="button" className="ghost-button gr-peek-more" onClick={() => onMemberPanel(m.id)} aria-label={t("Impostazioni di {name}", { name: blockTitle(m) })} title={t("Impostazioni")}>
              ⋯
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor di un cavo interno al mixer
// ---------------------------------------------------------------------------

function MixCableEditor({ sel, at, config, locked, onClose }: { sel: Extract<Selection, { type: "mix" }>; at: Point; config: CamillaConfig; locked: boolean; onClose: () => void }) {
  const { mixer, dest, channel } = sel;
  const def = config.mixers?.[mixer] ?? { channels: { in: 0, out: 0 }, mapping: [] };
  const source = findSource(def, dest, channel);
  if (!source) return null;
  const db = gainDb(source);
  // stesso stato e stessi due livelli di mute della Matrice: sorgente e uscita
  const mute = mixerMuteState(def, dest, channel);
  const outName = def.labels?.[dest]?.trim() || `Out ${dest + 1}`;
  return (
    <fieldset className="gr-cable-editor gr-fieldset" disabled={locked} data-ui style={{ left: at.x, top: at.y + 14 }}>
      <NumberField
        label={t("Guadagno")}
        unit="dB"
        step={0.5}
        value={Number.isFinite(db) ? db : -60}
        onCommit={(v) => applyStructural(setMixerSourceGain(config, mixer, dest, channel, v))}
        onLive={(v) => {
          const c = useStudio.getState().config;
          if (c) previewStructural(setMixerSourceGain(c, mixer, dest, channel, v));
        }}
        onLiveEnd={endGesture}
      />
      <label className="pl-check">
        <input type="checkbox" checked={source.inverted === true} onChange={(e) => applyStructural(setMixerSourceInverted(config, mixer, dest, channel, e.currentTarget.checked))} />
        {t("Inverti (Ø)")}
      </label>
      <label className="pl-check">
        <input type="checkbox" checked={mute.source} onChange={(e) => applyStructural(setMixerSourceMute(config, mixer, dest, channel, e.currentTarget.checked))} />
        {t("Muto")}
      </label>
      <label className="pl-check" title={t("Silenzia l'uscita {name}", { name: outName })}>
        <input type="checkbox" checked={rowMuted(config, mixer, dest)} onChange={(e) => applyStructural(setRowMute(config, mixer, dest, e.currentTarget.checked))} />
        {t("Mute uscita")}
      </label>
      <button
        type="button"
        className="ghost-button danger"
        disabled={locked}
        onClick={() => {
          applyStructural(toggleMixerSource(config, mixer, dest, channel));
          onClose();
        }}
      >
        {t("Scollega")}
      </button>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

/** Distanza minima tra un punto e la curva del cavo (campionata). */
const SNAP_KEY = "camilla-studio.pipeline-snap";
function loadSnap(): boolean {
  try {
    return localStorage.getItem(SNAP_KEY) !== "0";
  } catch {
    return true;
  }
}

const WHEEL_DEBOUNCE_MS = 400;

function distanceToCable(a: Point, b: Point, p: Point): number {
  const dx = Math.max(36, Math.abs(b.x - a.x) / 2);
  let best = Infinity;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const x = u * u * u * a.x + 3 * u * u * t * (a.x + dx) + 3 * u * t * t * (b.x - dx) + t * t * t * b.x;
    const y = u * u * u * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * b.y;
    best = Math.min(best, Math.hypot(x - p.x, y - p.y));
  }
  return best;
}

export function PipelineGraphView() {
  const storeConfig = useStudio((s) => s.config);
  const configPath = useStudio((s) => s.configPath);
  const past = useEq((s) => s.past.length);
  // modifiche al grafo fatte mentre era incompleto (non ancora nella cronologia della config)
  const [graphPastCount, setGraphPastCount] = useState(0);
  const graphPastRef = useRef<Graph[]>([]);
  const setGraphPast = (next: Graph[]) => {
    graphPastRef.current = next;
    setGraphPastCount(next.length);
  };
  const undoAnyRef = useRef<() => void>(() => undo());
  const future = useEq((s) => s.future.length);
  const error = useEq((s) => s.error);
  const playback = useChannelLabels("playback");
  const capture = useChannelLabels("capture");
  const metaDraft = useConfigFiles((s) => s.metaDraft);

  const [list, setList] = useState(false);
  const [view, setView] = useState<View>({ x: MARGIN, y: MARGIN, k: 1 });
  const [graph, setGraph] = useState<Graph | null>(null);
  const [positions, setPositions] = useState<Layout>({});
  const [mixerOver, setMixerOver] = useState<Record<string, { in: number; out: number }>>({});
  const [selection, setSelection] = useState<Selection | null>(null);
  // selezione multipla (Shift + clic, Shift + trascina sul vuoto): i blocchi si spostano insieme
  const [multi, setMulti] = useState<ReadonlySet<string>>(new Set());
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    // i blocchi cancellati escono dalla selezione multipla
    setMulti((cur) => {
      const alive = [...cur].filter((id) => id.startsWith(GROUP_PREFIX) || graph?.nodes.some((n) => n.id === id));
      return alive.length === cur.size ? cur : new Set(alive);
    });
  }, [graph]);
  const [wire, setWire] = useState<Wire | null>(null);
  const [dropCable, setDropCable] = useState<string | null>(null);
  /** Palette dei blocchi aperta; `free`: aperta da "+ Blocco", il blocco nasce sempre libero. */
  const [palette, setPalette] = useState<{ sx: number; sy: number; at: Point; free?: boolean } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const locked = useEditLock((l) => l.locked);
  const [snap, setSnap] = useState(loadSnap);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] } | null>(null);
  const [edit, setEdit] = useState<{ key: string; initial: string } | null>(null);
  const [preview, setPreview] = useState<{ key: string; value: number } | null>(null);
  const [eqOverlay, setEqOverlay] = useState<{ channel: number; filter: string | null } | null>(null);
  const [groupEq, setGroupEq] = useState<GroupEqTarget | null>(null);
  /** Blocco raggruppato aperto ("esploso") sopra il grafo. */
  const [peek, setPeek] = useState<string | null>(null);
  const [peekArmed, setPeekArmedState] = useState<string | null>(null);
  // la rotella legge il ref: vale subito dopo il clic, anche prima del nuovo render
  const peekArmedRef = useRef<string | null>(null);
  const setPeekArmed = (id: string | null) => {
    peekArmedRef.current = id;
    setPeekArmedState(id);
  };
  useEffect(() => setPeekArmed(null), [peek]);
  const grouped = useGroups((s) => s.enabled);
  const separated = useSeparatedFilters();
  const lockedRef = useRef(false);
  lockedRef.current = locked;
  const eqOpenRef = useRef(false);
  eqOpenRef.current = eqOverlay !== null || groupEq !== null;
  const wheelRef = useRef<{ key: string; value: number; timer: number; apply: (v: number) => void } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  // touch: puntatori attivi, pizzico, pressione lunga, doppio tap
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<PinchStart | null>(null);
  const pressTimer = useRef<number | null>(null);
  const taps = useRef(createTapTracker());
  const [pending, setPending] = useState<PendingPort>(null);
  const [touchUi, setTouchUi] = useState(false);
  const [fine, setFine] = useState(false);
  const clearPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  useEffect(() => clearPress, []);
  const fitted = useRef(false);
  const lastSig = useRef<string | null>(null);
  const appliedSig = useRef<string | null>(null);
  const savedLayout = useRef<Layout | null>(null);
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const layoutName = activeConfigName(configPath);

  // blocchi raggruppati: solo la vista cambia, `graph` resta quello vero
  const groupedRef = useRef(grouped);
  groupedRef.current = grouped;
  const separatedRef = useRef(separated);
  separatedRef.current = separated;
  /**
   * Disposizioni sistemate dall'utente (o salvate), una per vista: con i gruppi i blocchi sono
   * altri e stanno in altri posti. null = disposizione automatica. Sul server stanno nella
   * stessa mappa, quelle della vista raggruppata con il prefisso "g|".
   */
  const layoutsRef = useRef<{ flat: Layout | null; grouped: Layout | null }>({ flat: null, grouped: null });
  const modeOf = (): "flat" | "grouped" => (groupedRef.current ? "grouped" : "flat");
  const displayOf = (g: Graph, c: CamillaConfig): Graph => (groupedRef.current ? collapseGraph(g, c, separatedRef.current).graph : g);
  /** Posizioni per la vista: salvate dove ci sono, il gruppo dove stava il suo primo blocco. */
  const resolveDisplay = (g: Graph, c: CamillaConfig): Layout => {
    const vg = displayOf(g, c);
    const saved = layoutsRef.current[modeOf()];
    if (!saved || Object.keys(saved).length === 0) return layoutWithEntities(vg, g, c);
    const base: Layout = { ...saved };
    for (const n of vg.nodes) {
      const first = n.members?.[0];
      if (n.kind === "group" && !base[n.id] && first && base[first]) base[n.id] = base[first];
    }
    return { ...base, ...resolveLayout(vg, c, base) };
  };

  // config con i conteggi dei mixer in attesa che il grafo sia valido
  const config = useMemo(() => {
    if (!storeConfig) return null;
    let c = storeConfig;
    for (const [name, v] of Object.entries(mixerOver)) c = setMixerChannelCounts(c, name, v.in, v.out);
    return c;
  }, [storeConfig, mixerOver]);

  // grafo <- config (all'avvio e quando la struttura cambia da fuori: annulla, config ricaricata)
  useEffect(() => {
    if (!storeConfig) return;
    const sig = configStructureSig(storeConfig);
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    const next = graphFromConfig(storeConfig);
    appliedSig.current = compiledStructureSig(compileGraph(next, storeConfig));
    setMixerOver({});
    setGraphPast([]);
    setGraph(next);
    setPositions(resolveDisplay(next, storeConfig));
  }, [storeConfig]);

  // posizioni salvate dal server
  useEffect(() => {
    savedLayout.current = null;
    layoutsRef.current = { flat: null, grouped: null };
    if (!layoutName) return;
    let alive = true;
    layoutApi.getState(layoutName).then(
      ({ nodes: saved }) => {
        if (!alive || !saved) return;
        savedLayout.current = saved;
        const flat: Layout = {};
        const groupedLayout: Layout = {};
        for (const [id, p] of Object.entries(saved)) {
          if (id.startsWith(GROUPED_LAYOUT)) groupedLayout[id.slice(GROUPED_LAYOUT.length)] = p;
          else flat[id] = p;
        }
        layoutsRef.current = {
          flat: Object.keys(flat).length ? flat : null,
          grouped: Object.keys(groupedLayout).length ? groupedLayout : null,
        };
        const c = useStudio.getState().config;
        setGraph((g) => {
          if (g && c) setPositions(resolveDisplay(g, c));
          return g;
        });
        fitted.current = false;
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [layoutName]);

  const scheduleSave = (next: Layout) => {
    layoutsRef.current = { ...layoutsRef.current, [modeOf()]: next };
    if (!layoutName) return;
    const { flat, grouped: groupedLayout } = layoutsRef.current;
    const all: Layout = { ...flat };
    for (const [id, p] of Object.entries(groupedLayout ?? {})) all[GROUPED_LAYOUT + id] = p;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void layoutApi.save(layoutName, all).catch(() => undefined), 600);
  };
  const toggleSnap = () => {
    const next = !snap;
    setSnap(next);
    try {
      localStorage.setItem(SNAP_KEY, next ? "1" : "0");
    } catch {
      /* ignorato */
    }
  };
  /** Rotella su un valore: anteprima locale e un solo invio dopo l'ultimo scatto. */
  /** `live`: chiamata a ogni scatto con il valore nuovo (per farlo sentire subito). */
  const nudge = (key: string, base: number, next: (cur: number) => number, apply: (v: number) => void, live?: (v: number) => void) => {
    const w = wheelRef.current;
    if (w && w.key !== key) {
      window.clearTimeout(w.timer);
      w.apply(w.value);
    }
    const cur = w && w.key === key ? w.value : base;
    if (w && w.key === key) window.clearTimeout(w.timer);
    const value = next(cur);
    const timer = window.setTimeout(() => {
      wheelRef.current = null;
      setPreview(null);
      apply(value);
    }, WHEEL_DEBOUNCE_MS);
    wheelRef.current = { key, value, timer, apply };
    setPreview({ key, value });
    live?.(value);
  };
  useEffect(
    () => () => {
      if (wheelRef.current) window.clearTimeout(wheelRef.current.timer);
    },
    [],
  );
  /** Passo del valore principale di un blocco (rotella, o −/+ su touch). */
  const stepNodeValue = (node: GraphNode, dir: 1 | -1, fineStep: boolean) => {
    if (!config) return;
    const prim = primaryOfNode(config, node);
    if (!prim || prim.def.readonly) return;
    if (refuseIfLocked()) return;
    const base = primaryNumber(prim.def, prim.params);
    if (base === null) return;
    nudge(`p:${node.id}`, base, (cur) => stepPrimary(prim.def, cur, dir, fineStep), (v) => {
      const c = useStudio.getState().config;
      const f = c?.filters?.[prim.name];
      if (f) commitParameters(prim.name, withPrimary(prim.def, f.parameters as Params, v) as never);
    });
  };
  /** Rifiuta un'azione strutturale quando la Pipeline è bloccata. */
  const refuseIfLocked = (): boolean => {
    if (!lockedRef.current) return false;
    notifyLocked();
    return true;
  };
  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const collapsed = useMemo<CollapsedGraph | null>(
    () => (graph && config && grouped ? collapseGraph(graph, config, separated) : null),
    [graph, config, grouped, separated],
  );
  /** Il grafo che si disegna: con i gruppi al posto dei loro blocchi. */
  const vgraph = collapsed?.graph ?? graph;
  /** Riquadri delle entità (step Filter con nome o con più filtri) attorno ai loro nodi. */
  const frames = useMemo(() => (graph && vgraph && config ? entityFrames(graph, vgraph, config) : []), [graph, vgraph, config]);
  /** Step dell'entità aperta nella sua finestra (clic sulla linguetta del riquadro). */
  const [entityStep, setEntityStep] = useState<number | null>(null);
  // con la finestra dell'entità aperta i tasti del grafo (Canc, frecce...) restano alla finestra
  if (entityStep !== null) eqOpenRef.current = true;
  // gruppi accesi/spenti o filtri separati: posizioni per i nodi nuovi della vista
  const groupsKey = collapsed ? [...collapsed.groups.keys()].join("|") : "";
  useEffect(() => {
    if (graph && config) setPositions(resolveDisplay(graph, config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsKey, grouped]);
  const auto = useMemo(() => (vgraph && graph && config ? layoutWithEntities(vgraph, graph, config) : {}), [vgraph, graph, config]);
  const compiled = useMemo(() => (graph && config ? compileGraph(graph, config) : null), [graph, config]);
  const pos = (id: string): Point => positions[id] ?? auto[id] ?? { x: 0, y: 0 };
  /** Rettangolo del riquadro di un'entità: i suoi nodi più un margine piccolo (il nome sta sul bordo). */
  const frameRect = (f: EntityFrame): { x: number; y: number; w: number; h: number } | null => {
    if (!config || !vgraph) return null;
    const byView = new Map(vgraph.nodes.map((n) => [n.id, n]));
    const boxes = f.nodes.flatMap((id) => {
      const node = byView.get(id);
      if (!node) return [];
      const at = pos(id);
      const size = nodeSize(node, config);
      return [{ x: at.x, y: at.y, r: at.x + size.w, b: at.y + size.h }];
    });
    if (boxes.length === 0) return null;
    const PAD = 5;
    const x = Math.min(...boxes.map((b) => b.x)) - PAD;
    const y = Math.min(...boxes.map((b) => b.y)) - PAD;
    return { x, y, w: Math.max(...boxes.map((b) => b.r)) + PAD - x, h: Math.max(...boxes.map((b) => b.b)) + PAD - y };
  };
  const place = (id: string, at: Point) => {
    const next = { ...positionsRef.current, [id]: at };
    positionsRef.current = next;
    setPositions(next);
    scheduleSave(next);
  };

  const cableErrors = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of compiled?.errors ?? []) if (e.cableId && !map.has(e.cableId)) map.set(e.cableId, e.message);
    return map;
  }, [compiled]);
  const portErrors = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of compiled?.errors ?? []) if (e.nodeId && e.port !== undefined) map.set(`${e.nodeId}#${e.port}`, e.message);
    return map;
  }, [compiled]);
  const nodeErrors = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of compiled?.errors ?? []) if (e.nodeId) map.set(e.nodeId, [...(map.get(e.nodeId) ?? []), e.message]);
    return map;
  }, [compiled]);

  /**
   * Applica una modifica del grafo: la config cambia solo se il grafo è valido e
   * la struttura compilata è diversa da quella già applicata (spostare i nodi non
   * invia nulla). `always` è per le sole definizioni (nuovo blocco, rinomina),
   * che non toccano il modo in cui i canali sono collegati.
   */
  const commit = (nextGraph: Graph, nextConfig: CamillaConfig, always = false, record = true) => {
    const current = useStudio.getState().config;
    if (!current) return;
    const result = compileGraph(nextGraph, nextConfig);
    // grafo incompleto: la modifica non arriva alla config (e alla sua cronologia), quindi la si
    // ricorda qui per "Annulla"; appena il grafo vale e si applica, basta la cronologia della config
    if (result.ok || always) setGraphPast([]);
    else if (record && graph) setGraphPast([...graphPastRef.current, graph].slice(-50));
    let target = nextConfig;
    if (result.ok) {
      const sig = compiledStructureSig(result);
      if (sig !== appliedSig.current) target = applyCompiled(nextConfig, result);
      appliedSig.current = sig;
    }
    setGraph(nextGraph);
    const applies = result.ok || always;
    if (applies && target !== current) {
      // con il grafo incompleto non si inviano i conteggi cambiati dei mixer esistenti (la pipeline
      // non tornerebbe), ma i mixer appena creati sì: non sono ancora collegati e non rompono nulla
      const added = Object.fromEntries(Object.entries(target.mixers ?? {}).filter(([name]) => !current.mixers?.[name]));
      const final = result.ok ? target : { ...target, mixers: { ...current.mixers, ...added } };
      lastSig.current = configStructureSig(final);
      setMixerOver(result.ok ? {} : mixerOver);
      applyStructural(final);
    } else if (!applies) {
      const over: Record<string, { in: number; out: number }> = {};
      for (const [name, m] of Object.entries(nextConfig.mixers ?? {})) {
        const base = current.mixers?.[name]?.channels;
        if (base && (base.in !== m.channels.in || base.out !== m.channels.out)) over[name] = m.channels;
      }
      setMixerOver(over);
    }
  };

  /** Annulla: prima le modifiche al grafo non ancora applicate (grafo incompleto), poi la config. */
  const undoAny = () => {
    const stack = graphPastRef.current;
    if (stack.length > 0 && config) {
      const prev = stack[stack.length - 1];
      setGraphPast(stack.slice(0, -1));
      commit(prev, config, false, false);
      return;
    }
    undo();
  };
  undoAnyRef.current = undoAny;

  const remap = (idMap: Record<string, string>) => {
    const next: Layout = {};
    for (const [id, p] of Object.entries(positionsRef.current)) next[idMap[id] ?? id] = p;
    positionsRef.current = next;
    setPositions(next);
    scheduleSave(next);
  };

  const bounds = () => (vgraph && config ? graphBounds(vgraph, config, { ...auto, ...positions }) : { x: 0, y: 0, w: 400, h: 300 });

  /**
   * Zoom sul grafo:
   * - "fit" (Adatta): tutto il grafo dentro la finestra;
   * - "fill" (Riempi): il grafo riempie la finestra in un senso (l'altezza se è largo, la
   *   larghezza se è alto) e nell'altro si scorre; i blocchi restano grandi e leggibili;
   * - "actual" (1:1): dimensione reale, blocchi leggibili; si esplora scorrendo;
   * - "auto": Adatta se così il testo si legge ancora, altrimenti Riempi.
   */
  const fit = (mode: "fit" | "fill" | "actual" | "auto" = "auto") => {
    const el = stage.current;
    if (!el || !graph) return;
    const b = bounds();
    const w = el.clientWidth;
    const h = el.clientHeight;
    const kw = w / (b.w + MARGIN * 2);
    const kh = h / (b.h + MARGIN * 2);
    const kFit = Math.min(kw, kh);
    const kFill = Math.max(kw, kh);
    const chosen =
      mode === "actual" ? 1 : mode === "fit" ? kFit : mode === "fill" ? kFill : kFit >= READABLE_K ? kFit : Math.min(kFill, Math.max(kFit, READABLE_K));
    const k = Math.min(1.2, Math.max(MIN_K, chosen));
    // quando il grafo sborda, parte dall'inizio (ingressi a sinistra, primo canale in alto)
    const x = b.w * k + MARGIN * 2 > w ? MARGIN - b.x * k : (w - b.w * k) / 2 - b.x * k;
    const y = b.h * k + MARGIN * 2 > h ? MARGIN - b.y * k : (h - b.h * k) / 2 - b.y * k;
    setView({ k, x, y });
  };

  useLayoutEffect(() => {
    if (!list && graph && !fitted.current && stage.current && stage.current.clientWidth > 0) {
      fitted.current = true;
      fit();
    }
  });
  useEffect(() => {
    if (list) fitted.current = false;
  }, [list]);

  const rearrange = () => {
    if (!vgraph || !graph || !config || refuseIfLocked()) return;
    const next = { ...positionsRef.current, ...layoutWithEntities(vgraph, graph, config) };
    positionsRef.current = next;
    setPositions(next);
    scheduleSave(next);
    fitted.current = false;
  };

  // Rotella e trackpad (listener non passivo):
  // - trackpad a due dita: sposta il grafo, non cambia mai un valore;
  // - pizzico o Ctrl/⌘ + rotella: zoom attorno al puntatore;
  // - rotella del mouse: sopra un valore già selezionato (clic) lo regola, altrimenti fa zoom.
  //   Così zoomando non si cambia un valore per sbaglio passandoci sopra.
  const wheelKind = useRef(createWheelClassifier());
  /** Casella del Mixer cliccata per ultima ("m:mixer|dest|canale"): la rotella la regola. */
  const armedCell = useRef<string | null>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el || list) return;
    const onWheel = (e: WheelEvent) => {
      const peekEl = (e.target as Element).closest(".gr-peek");
      if ((e.target as Element).closest("[data-ui]") && !peekEl) return;
      e.preventDefault();
      const kind = wheelKind.current(e);
      if (kind === "trackpad") {
        // forma funzionale: due eventi prima del render non perdono uno spostamento
        const { deltaX, deltaY } = e;
        setView((cur) => ({ ...cur, x: cur.x - deltaX, y: cur.y - deltaY }));
        return;
      }
      // la rotella del mouse su un valore selezionato (blocco o casella del Mixer cliccati) lo regola
      // dentro un blocco esploso: la rotella regola il filtro cliccato, altrimenti zoom
      const memberEl = peekEl && kind === "mouse" ? (e.target as Element).closest<HTMLElement>("[data-peek-member]") : null;
      if (memberEl && graph && config && memberEl.dataset.peekMember === peekArmedRef.current) {
        const member = graph.nodes.find((n) => n.id === memberEl.dataset.peekMember);
        const prim = member ? primaryOfNode(config, member) : null;
        if (member && prim && !prim.def.readonly) {
          stepNodeValue(member, wheelDeltaY(e) < 0 ? 1 : -1, e.shiftKey);
          return;
        }
      }
      const nodeEl = kind === "mouse" ? (e.target as Element).closest<HTMLElement>("[data-node]") : null;
      const sel = selectionRef.current;
      const hoverCell = (e.target as Element).closest<HTMLElement>("[data-mxcell]");
      const hoverNode = nodeEl ? (graph?.nodes.find((n) => n.id === nodeEl.dataset.node) ?? vgraph?.nodes.find((n) => n.id === nodeEl.dataset.node)) : undefined;
      const armed =
        hoverNode !== undefined &&
        (hoverNode.kind === "mixer"
          ? hoverCell !== null && armedCell.current === `m:${hoverNode.mixer}|${hoverCell.dataset.mxcell}` &&
            ((sel?.type === "node" && sel.id === hoverNode.id) || (sel?.type === "mix" && sel.mixer === hoverNode.mixer))
          : sel?.type === "node" && sel.id === hoverNode.id);
      if (nodeEl && armed && graph && config) {
        const node = soloMemberOf(graph, config, hoverNode) ?? hoverNode;
        const dir: 1 | -1 = wheelDeltaY(e) < 0 ? 1 : -1;
        const cellEl = hoverCell;
        if (lockedRef.current) {
          const hasValue = node && ((node.kind === "mixer" && cellEl) || (primaryOfNode(config, node) && !primaryOfNode(config, node)!.def.readonly));
          if (hasValue) {
            refuseIfLocked();
            return;
          }
        }
        if (node?.kind === "mixer" && cellEl) {
          const [dest, channel] = cellEl.dataset.mxcell!.split("|").map(Number);
          const cell = patchCells(config.mixers![node.mixer!])[dest]?.[channel];
          if (cell?.connected) {
            const mixer = node.mixer!;
            // ogni scatto va subito a CamillaDSP; alla fine della rotella una sola voce di Annulla
            nudge(`m:${mixer}|${dest}|${channel}`, Number.isFinite(cell.db) ? cell.db : PATCH_MIN_DB, (cur) => clampMixerDb(cur + dir * (e.shiftKey ? 0.1 : 0.5)), () => endGesture(), (v) => {
              const c = useStudio.getState().config;
              if (c) previewStructural(setMixerSourceGain(c, mixer, dest, channel, v));
            });
            return;
          }
        }
        const prim = primaryOfNode(config, node ?? ({} as GraphNode));
        if (node && prim && !prim.def.readonly) {
          const base = primaryNumber(prim.def, prim.params);
          if (base !== null) {
            nudge(`p:${node.id}`, base, (cur) => stepPrimary(prim.def, cur, dir, e.shiftKey), (v) => {
              const c = useStudio.getState().config;
              const f = c?.filters?.[prim.name];
              if (f) commitParameters(prim.name, withPrimary(prim.def, f.parameters as Params, v) as never);
            });
            return;
          }
        }
      }
      const rect = el.getBoundingClientRect();
      const v = viewRef.current;
      // il pizzico manda scatti piccoli: serve un fattore più ampio della rotella
      const factor = e.ctrlKey && Math.abs(e.deltaY) < 40 ? 0.01 : 0.0015;
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * Math.exp(-e.deltaY * factor)));
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      setView({ k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const deleteSelectedCable = useRef<() => void>(() => undefined);
  deleteSelectedCable.current = () => {
    const sel = selectionRef.current;
    if (!graph || !config || sel?.type !== "cable" || refuseIfLocked()) return;
    commit(removeCable(graph, sel.id), config);
    setSelection(null);
  };

  // scorciatoie da tastiera
  useEffect(() => {
    if (list) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (eqOpenRef.current) return; // la finestra EQ gestisce i suoi tasti
      if (e.key === "Escape") {
        setPeek(null);
        setMulti(new Set());
        setSelection(null);
        setPanel(null);
        setPalette(null);
        setPending(null);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelectedCable.current();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undoAnyRef.current();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  if (list) {
    return (
      <div className="gr-list-wrap">
        <div className="gr-toolbar">
          <button type="button" className="ghost-button" aria-pressed="true" onClick={() => setList(false)}>
            {t("Vista elenco")}
          </button>
          <span className="gr-hint">{t("Clicca per tornare alla vista a nodi.")}</span>
        </div>
        <PipelineView />
      </div>
    );
  }

  if (!storeConfig || !config || !graph || !vgraph || !compiled) {
    return <p className="ch-nodata">{t("Nessuna configurazione: collegati a CamillaDSP per vedere la pipeline.")}</p>;
  }

  const nodeById = new Map(vgraph.nodes.map((n) => [n.id, n]));
  if (collapsed) for (const [member, gid] of collapsed.memberOf) nodeById.set(member, nodeById.get(gid)!);
  const groupOf = (n: GraphNode | undefined) => (n?.kind === "group" ? collapsed?.groups.get(n.id) : undefined);
  /** Il blocco vero dietro una porta del gruppo: il primo per gli ingressi, l'ultimo per le uscite. */
  const portNodeId = (n: GraphNode, side: "in" | "out") => (n.kind === "group" && n.members?.length ? (side === "in" ? n.members[0] : n.members[n.members.length - 1]) : n.id);
  const openGroupEq = (group: GraphGroup) => {
    // gli step della config in cui stanno i filtri del blocco (per aggiungere filtri al posto giusto)
    const key = [...group.channels].sort((a, b) => a - b).join(",");
    let start = 0;
    let end = (config.pipeline?.length ?? 1) - 1;
    for (const u of groupPipeline(config, separated)) {
      if (u.kind !== "run" || (u.run.channels ?? []).join(",") !== key) continue;
      if (u.run.groups.some((g) => g.members.some((m) => m.name === group.names[0]))) {
        start = u.run.start;
        end = u.run.end;
        break;
      }
    }
    setPanel(null);
    setGroupEq({
      start,
      end,
      category: group.category,
      names: group.names,
      where: group.channels.map((c) => playback[c] ?? `Out ${c + 1}`).join(", "),
      channel: group.channels[0] ?? 0,
    });
  };
  const portAt = (ref: PortRef, side: "in" | "out"): Point => {
    const n = nodeById.get(ref.node);
    return n ? portPoint(n, config, pos(n.id), side, ref.port) : { x: 0, y: 0 };
  };
  const labelOf = (n: GraphNode) => (n.kind === "input" ? capture[n.channel ?? 0] : playback[n.channel ?? 0]);

  const rel = (p: Point): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: p.x - rect.left, y: p.y - rect.top };
  };
  const toCanvas = (cx: number, cy: number): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: (cx - rect.left - view.x) / view.k, y: (cy - rect.top - view.y) / view.k };
  };

  const selectAndOpen = (s: Selection | null) => {
    setSelection(s);
    setPanel(s?.type === "node" ? s.id : null);
  };
  const ctx: Ctx = { graph, config, capture, playback, commit, remap, place, pos, select: selectAndOpen, toast: setToast, locked };

  const selNode = panel ? (vgraph.nodes.find((n) => n.id === panel) ?? graph.nodes.find((n) => n.id === panel)) : undefined;
  const unusedCount = unusedFilters(config).length;
  const selCable = selection?.type === "cable" ? graph.cables.find((c) => c.id === selection.id) : undefined;

  // ---- creazione di blocchi ----
  const createBlock = (entry: PaletteEntry, at: Point, free = false) => {
    if (refuseIfLocked()) {
      setPalette(null);
      return;
    }
    let cfg = config;
    let g = graph;
    let node: GraphNode;
    const spec = entry.create;
    if (spec.target === "mixer") {
      const n = cfg.devices.playback.channels;
      const added = addMixer(cfg, n, n);
      cfg = added.config;
      const free = freeMixer(g, added.name);
      g = free.graph;
      node = free.node;
    } else {
      const name = uniqueName({ ...cfg.filters, ...cfg.processors }, entry.baseName);
      const parameters = structuredClone(spec.parameters);
      // un filtro creato dentro il riquadro di un'entità entra in quell'entità (in coda al suo step)
      // solo con un punto scelto (tasto destro): da "+ Blocco" il blocco nasce libero
      const inside = spec.target === "filter" && !free ? frames.find((f) => {
        const r = frameRect(f);
        return f.step >= 0 && r !== null && at.x >= r.x && at.x <= r.x + r.w && at.y >= r.y && at.y <= r.y + r.h;
      }) : undefined;
      if (inside && spec.target === "filter") {
        const withFilter = { ...cfg, filters: { ...cfg.filters, [name]: { type: spec.type, description: null, parameters } as Filter } };
        // posizione nella catena: dopo i filtri dell'entità che stanno a sinistra del punto
        const byView = new Map((vgraph?.nodes ?? []).map((n) => [n.id, n]));
        const ordered = inside.nodes
          .map((id) => byView.get(id))
          .filter((v): v is GraphNode => v !== undefined)
          .sort((a, b) => pos(a.id).x - pos(b.id).x);
        let index = 0;
        let right: GraphNode | undefined;
        let left: GraphNode | undefined;
        for (const v of ordered) {
          if (pos(v.id).x + nodeSize(v, cfg).w / 2 < at.x) {
            index += v.kind === "group" ? (v.members?.length ?? 1) : 1;
            left = v;
          } else if (!right) right = v;
        }
        // il grafo si ricostruisce dalla config: il blocco nuovo (id f:<nome>) nasce dove si è cliccato;
        // se però si unisce al gruppo alla sua destra (di cui diventa il primo blocco), prende il posto
        // di quel gruppo, che così non si sposta (place salva anche lo schema delle posizioni)
        const kindOf = (v: GraphNode | undefined): string | null => {
          if (!v) return null;
          if (v.kind === "group") return groupKind(collapsed?.groups.get(v.id)?.category ?? "other");
          return v.filter ? groupKind(filterCategory(cfg.filters?.[v.filter])) : null;
        };
        const mine = groupKind(filterCategory(withFilter.filters[name]));
        const size = nodeSize({ id: `f:${name}`, kind: "block", filter: name }, withFilter);
        const joinsRight = grouped && right !== undefined && kindOf(right) === mine && kindOf(left) !== mine;
        const spot = joinsRight && right ? pos(right.id) : { x: at.x - size.w / 2, y: at.y - size.h / 2 };
        place(`f:${name}`, spot);
        // il gruppo che nasce col blocco nuovo in testa ha id grp:f:<nome>: stesso posto
        if (joinsRight) place(`${GROUP_PREFIX}f:${name}`, spot);
        applyStructural(addFilterToStep(withFilter, inside.step, name, index));
        setPalette(null);
        return;
      }
      if (spec.target === "filter") {
        cfg = { ...cfg, filters: { ...cfg.filters, [name]: { type: spec.type, description: null, parameters } as Filter } };
        const free = freeBlock(g, { filter: name });
        g = free.graph;
        node = free.node;
      } else {
        if ("channels" in parameters) parameters.channels = cfg.devices.playback.channels;
        cfg = { ...cfg, processors: { ...cfg.processors, [name]: { type: spec.type, description: null, parameters } } };
        const free = freeBlock(g, { processor: name }, cfg.devices.playback.channels);
        g = free.graph;
        node = free.node;
      }
    }
    const size = nodeSize(node, cfg);
    place(node.id, { x: at.x - size.w / 2, y: at.y - size.h / 2 });
    commit(g, cfg, true);
    selectAndOpen({ type: "node", id: node.id });
    setPalette(null);
  };

  const openPalette = (clientX: number, clientY: number) => {
    if (refuseIfLocked()) return;
    const rect = stage.current!.getBoundingClientRect();
    const sx = Math.min(Math.max(8, clientX - rect.left), Math.max(8, rect.width - 260));
    const sy = Math.min(Math.max(8, clientY - rect.top), Math.max(8, rect.height - 380));
    setPalette({ sx, sy, at: toCanvas(clientX, clientY) });
  };

  const openPaletteFromButton = () => {
    const rect = stage.current!.getBoundingClientRect();
    openPalette(rect.left + 24, rect.top + 24);
    setPalette((p) => (p ? { ...p, at: toCanvas(rect.left + rect.width / 2 - 120, rect.top + rect.height / 2), free: true } : p));
  };

  // ---- interazioni del puntatore ----
  const dropTarget = (e: { clientX: number; clientY: number }, want: "in" | "out", exclude: string): PortRef | null => {
    const els = document.elementsFromPoint(e.clientX, e.clientY);
    for (const el of els) {
      const port = (el as HTMLElement).closest?.<HTMLElement>("[data-port]");
      if (port && port.dataset.side === want && port.dataset.node !== exclude) {
        return { node: port.dataset.node!, port: Number(port.dataset.index) };
      }
    }
    for (const el of els) {
      const nodeEl = (el as HTMLElement).closest?.<HTMLElement>("[data-node]");
      const n = nodeEl ? nodeById.get(nodeEl.dataset.node!) : undefined;
      if (!n || n.id === exclude) continue;
      const counts = portCounts(n, config);
      if (want === "in" && counts.inputs === 1) return { node: portNodeId(n, "in"), port: 0 };
      if (want === "out" && counts.outputs === 1) return { node: portNodeId(n, "out"), port: 0 };
    }
    return null;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = e.target as Element;
    if (t.closest("[data-ui]")) return;
    const touchLike = e.pointerType !== "mouse";
    if (touchLike !== touchUi) setTouchUi(touchLike);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchLike && pointers.current.size === 2) {
      // due dita: pizzico (zoom) e pan; ogni gesto a un dito si annulla
      clearPress();
      gesture.current = null;
      setWire(null);
      setDropCable(null);
      setGuides(null);
      stage.current!.setPointerCapture(e.pointerId);
      const [a, b] = [...pointers.current.values()].map(rel);
      pinch.current = pinchStart(a, b, viewRef.current);
      return;
    }
    if (pointers.current.size > 1) return;
    setPalette(null);
    const p = toCanvas(e.clientX, e.clientY);
    const portEl = t.closest<HTMLElement>("[data-port]");
    if (portEl && refuseIfLocked()) return;
    if (t.closest("[data-cable-end]") && refuseIfLocked()) return;
    stage.current!.setPointerCapture(e.pointerId);
    if (portEl) {
      const side = portEl.dataset.side as "in" | "out";
      const from: PortRef = { node: portEl.dataset.node!, port: Number(portEl.dataset.index) };
      // porta già collegata: un cavo nuovo da qui non sarebbe valido (un'uscita non si divide,
      // un ingresso accetta un solo cavo), quindi si prende in mano il cavo che c'è
      const existing =
        side === "in"
          ? graph.cables.find((c) => c.to.node === from.node && c.to.port === from.port)
          : graph.cables.find((c) => c.from.node === from.node && c.from.port === from.port);
      if (existing) {
        const end = side === "in" ? "to" : "from";
        gesture.current = { kind: "reconnect", cableId: existing.id, end, tap: { ...from, side, sx: e.clientX, sy: e.clientY, moved: false } };
        setWire({ anchor: end === "to" ? portAt(existing.from, "out") : portAt(existing.to, "in"), x: p.x, y: p.y, reverse: end === "from" });
        return;
      }
      gesture.current = { kind: "wire", from, side, sx: e.clientX, sy: e.clientY, moved: false };
      setWire({ anchor: portAt(from, side), x: p.x, y: p.y, reverse: side === "in" });
      return;
    }
    // linguetta del riquadro di un'entità: trascinandola si sposta l'entità intera, un clic la apre
    const tabEl = t.closest<HTMLElement>("[data-entity-tab]");
    if (tabEl) {
      const f = frames.find((fr) => fr.entity === tabEl.dataset.entityTab);
      if (f && f.nodes.length > 0) {
        gesture.current = {
          kind: "node",
          id: f.nodes[0],
          sx: e.clientX,
          sy: e.clientY,
          orig: pos(f.nodes[0]),
          moved: false,
          alt: false,
          cell: null,
          value: false,
          group: Object.fromEntries(f.nodes.map((id) => [id, pos(id)])),
          entityStep: f.step,
        };
        return;
      }
    }
    const handle = t.closest<SVGElement>("[data-cable-end]");
    if (handle) {
      const cable = graph.cables.find((c) => c.id === handle.dataset.cable);
      if (cable) {
        const end = handle.dataset.cableEnd as "from" | "to";
        gesture.current = { kind: "reconnect", cableId: cable.id, end };
        setWire({ anchor: end === "to" ? portAt(cable.from, "out") : portAt(cable.to, "in"), x: p.x, y: p.y, reverse: end === "from" });
        return;
      }
    }
    const nodeEl = t.closest<HTMLElement>("[data-node]");
    const node = nodeEl ? nodeById.get(nodeEl.dataset.node!) : undefined;
    if (node && e.shiftKey && !touchLike) {
      // Shift + clic: aggiunge o toglie il blocco dalla selezione multipla
      const next = new Set(multi);
      if (next.size === 0 && selection?.type === "node" && selection.id !== node.id) next.add(selection.id);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      setMulti(next);
      setSelection(null);
      setPanel(null);
      return;
    }
    if (node) {
      if (!multi.has(node.id) && multi.size > 0) setMulti(new Set());
      const cellEl = t.closest<HTMLElement>("[data-mxcell]");
      const [cd, cc] = cellEl ? cellEl.dataset.mxcell!.split("|").map(Number) : [];
      gesture.current = {
        kind: "node",
        id: node.id,
        sx: e.clientX,
        sy: e.clientY,
        orig: pos(node.id),
        moved: false,
        alt: e.altKey,
        cell: cellEl ? { dest: cd, channel: cc } : null,
        value: t.closest("[data-value]") !== null,
        group: multi.has(node.id) && multi.size > 1 ? Object.fromEntries([...multi].map((id) => [id, pos(id)])) : undefined,
      };
      startPress(e, t);
      return;
    }
    if (e.shiftKey && !touchLike) {
      // Shift + trascina sul vuoto: rettangolo di selezione
      gesture.current = { kind: "marquee", start: p, moved: false };
      setMarquee({ x: p.x, y: p.y, w: 0, h: 0 });
      return;
    }
    const cableEl = t.closest<SVGElement>("[data-cable]");
    // trascinare un cavo dal centro: si stacca l'estremità più vicina e il cavo segue il puntatore
    // (lasciato su un filtro libero lo mette in mezzo); un clic senza muoversi lo seleziona
    if (cableEl && !lockedRef.current) {
      const id = cableEl.dataset.cable!;
      const shown = vgraph.cables.find((c) => c.id === id);
      if (shown && graph.cables.some((c) => c.id === id)) {
        const a = portAt(shown.from, "out");
        const b = portAt(shown.to, "in");
        const end = Math.hypot(p.x - b.x, p.y - b.y) <= Math.hypot(p.x - a.x, p.y - a.y) ? "to" : "from";
        gesture.current = {
          kind: "reconnect",
          cableId: id,
          end,
          tap: { node: "", port: 0, side: "in", sx: e.clientX, sy: e.clientY, moved: false, select: id },
        };
        setWire({ anchor: end === "to" ? a : b, x: p.x, y: p.y, reverse: end === "from" });
        return;
      }
    }
    const mixEl = t.closest<SVGElement>("[data-mix]");
    let clickMix: Selection | null = null;
    if (mixEl) {
      const [mixer, dest, channel] = mixEl.dataset.mix!.split("|");
      clickMix = { type: "mix", mixer, dest: Number(dest), channel: Number(channel) };
    }
    gesture.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      ox: view.x,
      oy: view.y,
      moved: false,
      clickNode: null,
      clickCable: cableEl?.dataset.cable ?? null,
      clickMix,
    };
    startPress(e, t);
  };

  /** Pressione lunga (touch/penna): stesse azioni del tasto destro, con un anello di feedback. */
  const startPress = (e: ReactPointerEvent<HTMLDivElement>, target: Element) => {
    if (e.pointerType === "mouse") return;
    clearPress();
    const { clientX, clientY } = e;
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      const g = gesture.current;
      if (!g || (g.kind !== "node" && g.kind !== "pan") || g.moved) return;
      gesture.current = null;
      showPressRing(clientX, clientY);
      contextAt(target, clientX, clientY);
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current) {
      if (pointers.current.size >= 2) {
        const [a, b] = [...pointers.current.values()].map(rel);
        setView(pinchView(pinch.current, a, b, MIN_K, MAX_K));
      }
      return;
    }
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "wire" || g.kind === "reconnect") {
      if (g.kind === "wire" && !g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > TAP_MOVE_PX) g.moved = true;
      if (g.kind === "reconnect" && g.tap && !g.tap.moved && Math.hypot(e.clientX - g.tap.sx, e.clientY - g.tap.sy) > TAP_MOVE_PX) g.tap.moved = true;
      const p = toCanvas(e.clientX, e.clientY);
      setWire((w) => (w ? { ...w, x: p.x, y: p.y } : w));
    } else if (g.kind === "node") {
      if (!g.moved && Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) < 5) return;
      const node = nodeById.get(g.id);
      if (lockedRef.current) {
        // bloccata: il trascinamento è rifiutato (una sola volta per gesto)
        if (!g.moved) {
          g.moved = true;
          refuseIfLocked();
        }
        return;
      }
      if (!g.moved && g.alt && node?.kind === "block" && !isFree(graph, g.id)) {
        // Alt: il blocco esce dalla catena e i vicini si ricollegano
        commit(liftBlock(graph, g.id), config);
      }
      g.moved = true;
      if (g.group) {
        // più blocchi selezionati: si spostano tutti dello stesso tratto
        // la griglia si applica allo spostamento, non a ogni blocco: le distanze tra i blocchi restano
        const step = snap && !e.altKey ? GRID : 1;
        const dx = Math.round((e.clientX - g.sx) / view.k / step) * step;
        const dy = Math.round((e.clientY - g.sy) / view.k / step) * step;
        const next = { ...positionsRef.current };
        for (const [id, o] of Object.entries(g.group)) next[id] = { x: o.x + dx, y: o.y + dy };
        positionsRef.current = next;
        setPositions(next);
        return;
      }
      let at = { x: g.orig.x + (e.clientX - g.sx) / view.k, y: g.orig.y + (e.clientY - g.sy) / view.k };
      if (snap && !e.altKey && node) {
        const size = nodeSize(node, config);
        const others = vgraph.nodes
          .filter((n) => n.id !== g.id)
          .map((n) => ({ ...pos(n.id), ...nodeSize(n, config) }));
        const s = snapPosition({ ...at, w: size.w, h: size.h }, others);
        at = { x: s.x, y: s.y };
        setGuides(s.guides.x.length || s.guides.y.length ? s.guides : null);
      } else if (guides) {
        setGuides(null);
      }
      const next = { ...positionsRef.current, [g.id]: at };
      positionsRef.current = next;
      setPositions(next);
      if (node?.kind === "block" && isFree(graph, g.id)) {
        const size = nodeSize(node, config);
        const centre = { x: at.x + size.w / 2, y: at.y + size.h / 2 };
        let best: { id: string; d: number } | null = null;
        for (const c of graph.cables) {
          if (c.from.node === g.id || c.to.node === g.id) continue;
          const d = distanceToCable(portAt(c.from, "out"), portAt(c.to, "in"), centre);
          if (d < (isCoarsePointer() ? 42 : 26) && (!best || d < best.d)) best = { id: c.id, d };
        }
        setDropCable(best?.id ?? null);
      } else if (dropCable) {
        setDropCable(null);
      }
    } else if (g.kind === "marquee") {
      const q = toCanvas(e.clientX, e.clientY);
      g.moved = true;
      setMarquee({ x: Math.min(g.start.x, q.x), y: Math.min(g.start.y, q.y), w: Math.abs(q.x - g.start.x), h: Math.abs(q.y - g.start.y) });
    } else {
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      g.moved = true;
      setView({ ...view, x: g.ox + dx, y: g.oy + dy });
    }
  };

  /** Clic sinistro (senza spostamento) su un nodo: EQ, valore principale, casella del Mixer o selezione. */
  /** `onValue`: il clic era sul numero del blocco (si scrive), non sul blocco (si seleziona). */
  const onNodeClick = (id: string, cell: MixHit | null, onValue = false) => {
    const node = nodeById.get(id);
    setSelection({ type: "node", id });
    if (!node) return;
    if (pending && !lockedRef.current) {
      // collegamento a tocchi: il tocco sul corpo di un blocco con una sola porta utile collega
      const want = pending.side === "out" ? "in" : "out";
      const counts = portCounts(node, config);
      if ((want === "in" ? counts.inputs : counts.outputs) === 1) tapConnect({ node: portNodeId(node, want), port: 0, side: want });
      else setToast(t("Tocca una porta del blocco"));
      return;
    }
    // bloccato: il clic seleziona soltanto (niente EQ, niente modifica sul posto)
    if (lockedRef.current) {
      refuseIfLocked();
      return;
    }
    armedCell.current = node.kind === "mixer" && cell ? `m:${node.mixer}|${cell.dest}|${cell.channel}` : null;
    if (node.kind === "mixer" && cell) {
      const mixer = config.mixers?.[node.mixer ?? ""];
      const c = mixer ? patchCells(mixer)[cell.dest]?.[cell.channel] : undefined;
      if (!mixer || !c) return;
      if (c.connected) {
        if (refuseIfLocked()) return;
        const db = Number.isFinite(c.db) ? c.db : PATCH_MIN_DB;
        setEdit({ key: `m:${node.mixer}|${cell.dest}|${cell.channel}`, initial: dec(String(Math.round(db * 10) / 10)) });
      } else if (!refuseIfLocked()) {
        applyStructural(toggleMixerSource(config, node.mixer!, cell.dest, cell.channel));
      }
      return;
    }
    const group = groupOf(node);
    if (group) {
      if (EQ_CATEGORIES.has(group.category)) openGroupEq(group);
      // un filtro solo: come un blocco normale (resta selezionato, rotella per regolarlo, clic sul numero per scriverlo)
      else if (soloMemberOf(graph, config, node)) {
        setPeek(null);
        const solo = soloMemberOf(graph, config, node)!;
        const prim = primaryOfNode(config, solo);
        if (onValue && prim && !prim.def.readonly) {
          const v = primaryNumber(prim.def, prim.params);
          if (v !== null && !refuseIfLocked()) setEdit({ key: `p:${solo.id}`, initial: dec(String(v)) });
        }
      } else {
        setPanel(null);
        setPeek(node.id);
      }
      return;
    }
    if (node.kind !== "block") return;
    const def = definitionOf(config, node);
    if (def?.kind === "filter" && EQ_TYPES.has(def.type)) {
      const chans = channelsInto(graph, node.id);
      const outs = outputChannelCount(config);
      const guess = afterMixer(graph, node.id) && outs > 1 && chans.length >= outs ? MAIN_CHANNEL : (chans[0] ?? 0);
      // una vista dell'EQ in cui il filtro c'è davvero, così si può modificare (anche se condiviso)
      const channel = node.filter ? eqChannelFor(config, node.filter, guess) : guess;
      setEqOverlay({ channel, filter: node.filter ?? null });
      return;
    }
    // clic sul blocco: resta selezionato e la rotella ne regola il valore; clic sul numero: si scrive
    const prim = primaryOfNode(config, node);
    if (onValue && prim && !prim.def.readonly) {
      const v = primaryNumber(prim.def, prim.params);
      if (v !== null && refuseIfLocked()) return;
      if (v !== null) setEdit({ key: `p:${node.id}`, initial: dec(String(v)) });
    }
  };

  const doConnect = (from: PortRef, to: PortRef) => {
    const r = connectPorts(graph, config, from, to);
    if (r.ok) {
      commit(r.graph, config);
      setSelection({ type: "cable", id: r.added[0].id });
    } else {
      setToast(r.reason);
    }
  };
  /** Collegamento a tocchi: tocca un'uscita e poi un ingresso (o viceversa). */
  const tapConnect = (tapped: { node: string; port: number; side: "in" | "out" }) => {
    const r = tapPort(pending, tapped);
    setPending(r.next);
    if (r.connect) doConnect(r.connect.from, r.connect.to);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    clearPress();
    const had = pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      gesture.current = null;
      return;
    }
    if (!had && e.pointerType !== "mouse") return;
    const g = gesture.current;
    gesture.current = null;
    setWire(null);
    const cable = dropCable;
    setDropCable(null);
    if (!g) return;
    if (g.kind === "wire") {
      if (!g.moved && e.pointerType !== "mouse" && e.type === "pointerup") {
        tapConnect({ node: g.from.node, port: g.from.port, side: g.side });
        return;
      }
      const target = dropTarget(e, g.side === "out" ? "in" : "out", g.from.node);
      if (!target) return;
      const from = g.side === "out" ? g.from : target;
      const to = g.side === "out" ? target : g.from;
      const r = connectPorts(graph, config, from, to);
      if (r.ok) {
        commit(r.graph, config);
        setSelection({ type: "cable", id: r.added[0].id });
      } else {
        setToast(r.reason);
      }
    } else if (g.kind === "reconnect") {
      // tocco su una porta collegata senza trascinare: come prima, collegamento a tocchi
      if (g.tap && !g.tap.moved) {
        if (g.tap.select) setSelection({ type: "cable", id: g.tap.select });
        else if (e.pointerType !== "mouse" && e.type === "pointerup") tapConnect({ node: g.tap.node, port: g.tap.port, side: g.tap.side });
        return;
      }
      const moving = graph.cables.find((c) => c.id === g.cableId);
      const exclude = g.end === "to" ? (moving?.from.node ?? "") : (moving?.to.node ?? "");
      const want = g.end === "to" ? "in" : "out";
      // su una porta libera di un blocco (ingresso o uscita): il blocco va in mezzo al cavo
      const anySide = dropTarget(e, want, exclude) ?? dropTarget(e, want === "in" ? "out" : "in", exclude);
      if (anySide && freePortPair(graph, anySide.node, anySide.port)) {
        const inserted = insertOnCableAt(graph, anySide.node, g.cableId, anySide.port);
        if (inserted) {
          commit(inserted, config);
          setSelection(null);
          return;
        }
      }
      const target = dropTarget(e, want, exclude);
      if (!target) return;
      const r = moveCableEnd(graph, config, g.cableId, g.end, target);
      if (r.ok) {
        commit(r.graph, config);
        setSelection({ type: "cable", id: r.added[0].id });
      } else {
        setToast(r.reason);
      }
    } else if (g.kind === "marquee") {
      const r = marquee;
      setMarquee(null);
      if (r && g.moved) {
        const inside = vgraph.nodes.filter((n) => {
          const at = pos(n.id);
          const sz = nodeSize(n, config);
          return at.x < r.x + r.w && at.x + sz.w > r.x && at.y < r.y + r.h && at.y + sz.h > r.y;
        });
        setMulti(new Set([...multi, ...inside.map((n) => n.id)]));
        setSelection(null);
        setPanel(null);
      }
    } else if (g.kind === "node") {
      setGuides(null);
      if (!g.moved) {
        if (g.entityStep !== undefined) {
          if (!refuseIfLocked() && g.entityStep >= 0) setEntityStep(g.entityStep);
          return;
        }
        onNodeClick(g.id, g.cell, g.value);
        return;
      }
      if (lockedRef.current) return;
      scheduleSave(positionsRef.current);
      // un blocco libero lasciato su un cavo ci si inserisce
      const lifted = nodeById.get(g.id);
      if (cable && lifted?.kind === "block") {
        const next = insertOnCable(graph, g.id, cable);
        if (next) commit(next, config);
      }
    } else if (!g.moved) {
      if (g.clickMix) setSelection(g.clickMix);
      else if (g.clickCable) setSelection({ type: "cable", id: g.clickCable });
      else {
        setMulti(new Set());
        setSelection(null);
        setPanel(null);
        setPeek(null);
        setPending(null);
        // doppio tap sullo sfondo: adatta alla finestra
        if (e.pointerType !== "mouse" && e.type === "pointerup" && taps.current.tap({ t: e.timeStamp, x: e.clientX, y: e.clientY })) fit("auto");
      }
    }
  };

  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const t = e.target as Element;
    if (t.closest("[data-ui]")) return;
    e.preventDefault();
    contextAt(t, e.clientX, e.clientY);
  };
  const contextAt = (t: Element, clientX: number, clientY: number) => {
    const cableEl = t.closest<SVGElement>("[data-cable]");
    if (cableEl) {
      if (refuseIfLocked()) return;
      commit(removeCable(graph, cableEl.dataset.cable!), config);
      setSelection(null);
      return;
    }
    const nodeEl = t.closest<HTMLElement>("[data-node]");
    if (nodeEl) {
      // tasto destro: impostazioni. Su una casella del Mixer collegata: fase, mute, scollega.
      const node = nodeById.get(nodeEl.dataset.node!);
      if (!node) return;
      const cellEl = t.closest<HTMLElement>("[data-mxcell]");
      if (node.kind === "mixer" && cellEl) {
        const [dest, channel] = cellEl.dataset.mxcell!.split("|").map(Number);
        const mixer = config.mixers?.[node.mixer ?? ""];
        if (mixer && findSource(mixer, dest, channel)) {
          armedCell.current = `m:${node.mixer}|${dest}|${channel}`;
          setPanel(null);
          setSelection({ type: "mix", mixer: node.mixer!, dest, channel });
        }
        return;
      }
      selectAndOpen({ type: "node", id: soloMemberOf(graph, config, node)?.id ?? node.id });
      return;
    }
    openPalette(clientX, clientY);
  };

  // ---- rendering ----
  const meta = effectiveMeta(storeConfig, metaDraft);
  const errors = compiled.errors;
  const status = compiled.ok
    ? t("Grafo valido · applicato")
    : `${t("Da completare:")} ${errors[0]?.message ?? t("il grafo non è valido")}${errors.length > 1 ? ` (+${errors.length - 1})` : ""}`;

  const cableColor = (c: Cable) => (cableErrors.has(c.id) ? RED : nodeColor(c.channel));
  const wireEnds = wire ? (wire.reverse ? { a: { x: wire.x, y: wire.y }, b: wire.anchor } : { a: wire.anchor, b: { x: wire.x, y: wire.y } }) : null;

  // editor di una casella del Mixer (tasto destro): posizione sotto la casella
  const selMixNode = selection?.type === "mix" ? graph.nodes.find((n) => n.kind === "mixer" && n.mixer === selection.mixer) : undefined;
  const selMixAt = selMixNode && selection?.type === "mix"
    ? {
        x: pos(selMixNode.id).x + MIXER_GUTTER + (selection.channel + 0.5) * MIXER_CELL_W,
        y: pos(selMixNode.id).y + MIXER_PAD + (selection.dest + 1) * MIXER_ROW,
      }
    : undefined;
  const editing = (key: string) => edit?.key === key;
  const shown = (key: string, value: number) => (preview?.key === key ? preview.value : value);

  return (
    <div className="gr-view">
      <div className="gr-toolbar" data-ui>
        <button type="button" className="ghost-button" disabled={past === 0 && graphPastCount === 0} onClick={undoAny} title={t("Annulla (Ctrl+Z)")}>
          ↶ {t("Annulla")}
        </button>
        <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title={t("Ripristina (Ctrl+Y)")}>
          ↷
        </button>
        <button type="button" className="ghost-button cfg-primary" disabled={locked} onClick={openPaletteFromButton}>
          {t("+ Blocco")}
        </button>
        <span className="gr-zoom" role="group" aria-label={t("Zoom")}>
          <button type="button" className="ghost-button" onClick={() => fit("fit")} title={t("Tutto il grafo dentro la finestra")}>
            {t("Adatta")}
          </button>
          <button type="button" className="ghost-button" onClick={() => fit("fill")} title={t("Riempie la finestra in un senso; nell'altro si scorre")}>
            {t("Riempi")}
          </button>
          <button type="button" className="ghost-button" onClick={() => fit("actual")} title={t("Dimensione reale: blocchi leggibili, si esplora scorrendo")}>
            1:1
          </button>
        </span>
        <button type="button" className="ghost-button" disabled={locked} onClick={rearrange}>
          {t("Disposizione automatica")}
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
        <button type="button" className="ghost-button" onClick={() => setPageView("filters")} title={t("Apre la pagina Filtri: tutti i filtri definiti, dove sono usati, azioni su più filtri")}>
          {t("Filtri")}
          {unusedCount > 0 && <span className="fp-open-count" title={t("{n} non usati", { n: unusedCount })}>{unusedCount}</span>}
        </button>
        <button
          type="button"
          className="ghost-button"
          aria-pressed={snap}
          onClick={toggleSnap}
          title={t("Snap alla griglia di {n} px e alle guide di allineamento (Alt = temporaneamente disattivato)", { n: GRID })}
        >
          Snap
        </button>
        <label className="gr-meta">
          <span>{t("Titolo")}</span>
          <input className="eq-input" value={meta.title ?? ""} onChange={(e) => setMetaDraft({ title: e.target.value })} />
        </label>
        <label className="gr-meta">
          <span>{t("Descrizione")}</span>
          <input className="eq-input" value={meta.description ?? ""} onChange={(e) => setMetaDraft({ description: e.target.value })} />
        </label>
        <span className="gr-spacer" />
        {locked && <span className="gr-hint">{t("Pipeline bloccata: solo lettura")}</span>}
        <Help label={t("Come si usa la pipeline")} align="end">
          {t("Clic sul blocco: seleziona (poi la rotella ne regola il valore) · Clic sul numero: scrivilo · Tasto destro: impostazioni · Tieni premuto: sposta · Due dita sul trackpad: scorri · Pizzico o ⌘ + rotella: zoom · Rotella del mouse: zoom")}
          {t("Shift + clic: aggiungi o togli un blocco dalla selezione · Shift + trascina sul vuoto: seleziona con un rettangolo · Trascina un blocco selezionato: si spostano tutti · Esc: svuota la selezione")}
          {t("I blocchi senza cavi restano nella config ma non elaborano il suono. Trascina da una porta all'altra per collegare.")}
          {t("Blocchi raggruppati: clic su un blocco EQ apre la sua finestra EQ; clic su Ritardo e guadagno o FIR lo apre sopra il grafo, dove ogni filtro si regola come gli altri blocchi (clic e rotella, o clic sul numero) · Tasto destro sul blocco: Bypass e Separa · Raggruppa nella barra li accende e spegne.")}
        </Help>
        <button type="button" className="ghost-button" aria-pressed="false" onClick={() => setList(true)}>
          {t("Vista elenco")}
        </button>
      </div>
      <div className="gr-status" data-ok={compiled.ok} role="status" title={errors.map((x) => x.message).join("\n")}>
        <i aria-hidden="true" />
        <span>{status}</span>
      </div>
      {error && (
        <div className="eq-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="ghost-button" onClick={clearError}>
            {t("Chiudi")}
          </button>
        </div>
      )}
      <div
        className="gr-stage"
        data-locked={locked}
        style={{ backgroundSize: `${GRID * view.k}px ${GRID * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        ref={stage}
        data-own-press
        data-no-zoom
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={onContextMenu}
      >
        <div className="gr-canvas" data-peek={peek ? "true" : undefined} data-lod={view.k < LOD_K ? "low" : undefined} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {marquee && <div className="gr-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          <svg className="gr-cables" aria-hidden="true">
            {guides?.x.map((x) => <line key={`gx${x}`} className="gr-guide" x1={x} x2={x} y1={-4000} y2={4000} />)}
            {guides?.y.map((y) => <line key={`gy${y}`} className="gr-guide" x1={-4000} x2={4000} y1={y} y2={y} />)}
            {vgraph.cables.map((c) => {
              if (!nodeById.has(c.from.node) || !nodeById.has(c.to.node)) return null;
              const a = portAt(c.from, "out");
              const b = portAt(c.to, "in");
              const d = cablePath(a, b);
              const selected = selection?.type === "cable" && selection.id === c.id;
              const err = cableErrors.get(c.id);
              return (
                <g key={c.id} className="gr-cg" data-kind="patch" data-selected={selected} data-error={err !== undefined} data-drop={dropCable === c.id}>
                  <path className="gr-cable" d={d} stroke={cableColor(c)} />
                  <path className="gr-cable-hit" d={d} data-cable={c.id}>
                    <title>{err ?? t("Canale {n}", { n: c.channel + 1 })}</title>
                  </path>
                </g>
              );
            })}
            {selCable && nodeById.has(selCable.from.node) && nodeById.has(selCable.to.node) && (
              <g>
                <circle className="gr-handle" cx={portAt(selCable.from, "out").x} cy={portAt(selCable.from, "out").y} r={7} data-cable={selCable.id} data-cable-end="from" />
                <circle className="gr-handle" cx={portAt(selCable.to, "in").x} cy={portAt(selCable.to, "in").y} r={7} data-cable={selCable.id} data-cable-end="to" />
              </g>
            )}
            {wireEnds && <path className="gr-cable gr-wire" d={cablePath(wireEnds.a, wireEnds.b)} />}
          </svg>

          {frames.map((f) => {
            const rect = frameRect(f);
            if (!rect) return null;
            const { x, y, w, h } = rect;
            return (
              <div key={f.entity} className="gr-entity" style={{ left: x, top: y, width: w, height: h }}>
                <button
                  type="button"
                  className="gr-entity-name"
                  data-entity-tab={f.entity}
                  title={t("Entità: {names}. Trascina per spostarla tutta; clic per nome, canali, bypass o per eliminarla.", { names: f.names.join(", ") })}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !refuseIfLocked() && f.step >= 0) {
                      e.preventDefault();
                      setEntityStep(f.step);
                    }
                  }}
                >
                  {f.name || t("Entità senza nome")}
                </button>
              </div>
            );
          })}

          {vgraph.nodes.map((n) => {
            const at = pos(n.id);
            const size = nodeSize(n, config);
            const selected = (selection?.type === "node" && selection.id === n.id) || multi.has(n.id);
            const group = groupOf(n);
            const free = n.kind !== "input" && n.kind !== "output" && !group && isFree(graph, n.id);
            const errs = group ? group.members.flatMap((m) => nodeErrors.get(m) ?? []) : nodeErrors.get(n.id);
            const inId = portNodeId(n, "in");
            const outId = portNodeId(n, "out");
            const style: CSSProperties = { left: at.x, top: at.y, width: size.w, height: size.h };
            const counts = portCounts(n, config);
            const def = n.kind === "block" ? definitionOf(config, n) : null;
            const prim = primaryOfNode(config, n);
            return (
              <div
                key={n.id}
                className="gr-node"
                data-kind={n.kind}
                data-selected={selected}
                data-bypassed={n.bypassed === true}
                data-free={free}
                data-error={errs !== undefined && errs.length > 0}
                data-category={group?.category}
                data-node={n.id}
                style={style}
                title={errs?.join("\n")}
              >
                {n.kind === "mixer" && (
                  <>
                    <span className="gr-node-title">{t("Mixer · {name}", { name: n.mixer ?? "" })}</span>
                    {free && <span className="gr-free-tag">{n.filter !== undefined && isParked(config, n.filter) ? t("in bypass") : t("non collegato")}</span>}
                    {config.mixers?.[n.mixer ?? ""] && (() => {
                      const mixer = config.mixers![n.mixer!];
                      const cells = patchCells(mixer);
                      // nel mixer d'uscita il mute di riga è il mute dell'uscita (uguale a Canali e Mixer)
                      const outMuted = rowMutes(config, n.mixer!);
                      return (
                        <div className="gr-mx">
                          {Array.from({ length: mixer.channels.in }, (_, c) => (
                            <span key={`h${c}`} className="gr-mx-head" style={{ left: MIXER_GUTTER + c * MIXER_CELL_W, width: MIXER_CELL_W }}>
                              {c + 1}
                            </span>
                          ))}
                          {Array.from({ length: mixer.channels.in }, (_, c) => {
                            const tp = tracePortChannel(graph, n.id, "in", c);
                            return tp ? (
                              <span key={`im${c}`} className="gr-mx-inmeter" style={{ top: MIXER_PAD + c * MIXER_ROW }}>
                                <NodeMeter side={tp.side} channel={tp.channel} size="mini" />
                              </span>
                            ) : null;
                          })}
                          {cells.map((row, dest) => {
                            const tp = tracePortChannel(graph, n.id, "out", dest);
                            return (
                              <div key={`r${dest}`} className="gr-mx-row" data-muted={outMuted[dest] === true} style={{ top: MIXER_PAD + dest * MIXER_ROW, height: MIXER_ROW }}>
                                {row.map((cell) => {
                                  const key = `m:${n.mixer}|${dest}|${cell.channel}`;
                                  const db = shown(key, cell.db);
                                  const muted = cell.muted;
                                  return (
                                    <span
                                      key={cell.channel}
                                      className="gr-mx-cell"
                                      data-mxcell={`${dest}|${cell.channel}`}
                                      data-on={cell.connected}
                                      data-muted={muted}
                                      style={{ left: MIXER_GUTTER + cell.channel * MIXER_CELL_W, width: MIXER_CELL_W }}
                                      title={cell.connected ? t("Clic: modifica (poi rotella: ±0,5 dB) · tasto destro: Ø, mute, scollega") : t("Clic: collega a 0 dB")}
                                    >
                                      {editing(key) ? (
                                        <InlineNumber
                                          initial={edit!.initial}
                                          className="gr-mx-input"
                                          onDone={(v) => {
                                            setEdit(null);
                                            if (v === null) return;
                                            const c = useStudio.getState().config;
                                            if (c) applyStructural(setMixerSourceGain(c, n.mixer!, dest, cell.channel, clampMixerDb(v)));
                                          }}
                                        />
                                      ) : cell.connected ? (
                                        <>
                                          <b>{readableDb(db)}</b>
                                          {(cell.inverted || muted) && (
                                            <i>
                                              {cell.inverted ? "Ø" : ""}
                                              {muted ? "M" : ""}
                                            </i>
                                          )}
                                        </>
                                      ) : (
                                        <em>—</em>
                                      )}
                                    </span>
                                  );
                                })}
                                <button
                                  type="button"
                                  className="gr-mx-rowmute"
                                  data-ui
                                  aria-pressed={outMuted[dest] === true}
                                  style={{ left: MIXER_GUTTER + mixer.channels.in * MIXER_CELL_W + 3, width: MIXER_MUTE_W - 4 }}
                                  title={outMuted[dest] === true ? t("Riattiva l'uscita {name}", { name: mixer.labels?.[dest]?.trim() || `Out ${dest + 1}` }) : t("Silenzia l'uscita {name}", { name: mixer.labels?.[dest]?.trim() || `Out ${dest + 1}` })}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (refuseIfLocked()) return;
                                    const c = useStudio.getState().config;
                                    if (c) applyStructural(setRowMute(c, n.mixer!, dest, outMuted[dest] !== true));
                                  }}
                                >
                                  M
                                </button>
                                {tp && (
                                  <span className="gr-mx-outmeter" style={{ left: MIXER_GUTTER + mixer.channels.in * MIXER_CELL_W + MIXER_MUTE_W + 6 }}>
                                    <NodeMeter side={tp.side} channel={tp.channel} size="mini" />
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </>
                )}
                {n.kind === "block" && (
                  <>
                    <span className="gr-glyph">
                      <Glyph name={def ? glyphFor(def.type, def.parameters) : "generic"} size={20} />
                    </span>
                    <span className="gr-node-text">
                      <span className="gr-node-label">{blockTitle(n)}</span>
                      {editing(`p:${n.id}`) && prim ? (
                        <InlineNumber
                          initial={edit!.initial}
                          unit={prim.def.unit}
                          onDone={(v) => {
                            setEdit(null);
                            if (v === null) return;
                            const f = useStudio.getState().config?.filters?.[prim.name];
                            if (f) commitParameters(prim.name, withPrimary(prim.def, f.parameters as Params, v) as never);
                          }}
                        />
                      ) : (
                        <span
                          className="gr-node-detail"
                          data-editable={prim !== null && !prim.def.readonly}
                          data-value={prim !== null && !prim.def.readonly && !free ? "" : undefined}
                          title={prim !== null && !prim.def.readonly && !free ? t("Clic sul valore per modificarlo · dopo il clic, rotella: regola") : undefined}
                        >
                          {free
                            ? n.filter !== undefined && isParked(config, n.filter) ? t("in bypass") : t("non collegato")
                            : prim && preview?.key === `p:${n.id}`
                              ? primaryText(prim.type, prim.def, prim.params, preview.value)
                              : blockDetail(config, n)}
                        </span>
                      )}
                    </span>
                  </>
                )}
                {group && (
                  <>
                    <span className="gr-group-head">
                      <span className="gr-group-glyph" aria-hidden="true">
                        {CATEGORY_GLYPH[group.category]}
                      </span>
                      <span className="gr-node-label">{groupTitle(config, group.category, group.names)}</span>
                      {EQ_CATEGORIES.has(group.category) && <span className="gr-group-count">{filterCount(group.members.length)}</span>}
                      {!group.bypassed && group.bypassedNames.length > 0 && (
                        <span className="gr-group-off" title={t("In bypass: {names}", { names: group.bypassedNames.join(", ") })}>
                          {t("{n} in bypass", { n: group.bypassedNames.length })}
                        </span>
                      )}
                    </span>
                    {EQ_CATEGORIES.has(group.category) ? (
                      <MiniCurve config={config} names={activeNames(group)} width={size.w - 28} height={28} dim={group.bypassed} />
                    ) : (
                      (() => {
                        const solo = soloMemberOf(graph, config, n);
                        const sp = solo ? primaryOfNode(config, solo) : null;
                        const editable = sp !== null && !sp.def.readonly;
                        if (solo && sp && editing(`p:${solo.id}`)) {
                          return (
                            <InlineNumber
                              initial={edit!.initial}
                              unit={sp.def.unit}
                              onDone={(v) => {
                                setEdit(null);
                                if (v === null) return;
                                const f = useStudio.getState().config?.filters?.[sp.name];
                                if (f) commitParameters(sp.name, withPrimary(sp.def, f.parameters as Params, v) as never);
                              }}
                            />
                          );
                        }
                        return (
                          <span
                            className="gr-node-detail gr-group-summary"
                            data-editable={editable || undefined}
                            data-value={editable ? "" : undefined}
                            title={editable ? t("Clic sul valore per modificarlo · dopo il clic, rotella: regola") : undefined}
                          >
                            {filterCount(group.members.length)} ·{" "}
                            {solo && sp && preview?.key === `p:${solo.id}` ? primaryText(sp.type, sp.def, sp.params, preview.value) : groupSummary(config, group.names)}
                          </span>
                        );
                      })()
                    )}
                  </>
                )}
                {(n.kind === "input" || n.kind === "output") && (
                  <>
                    <span className="gr-node-label">{labelOf(n)}</span>
                    <NodeMeter side={n.kind === "input" ? "capture" : "playback"} channel={n.channel ?? 0} className="gr-io-meter" />
                    {n.kind === "input" && (() => {
                      // mute dell'ingresso: lo stesso "M" di Canali e Mixer (Gain d'ingresso prima del mixer)
                      const ch = n.channel ?? 0;
                      const muted = inputMuted(config, ch);
                      return (
                        <button
                          type="button"
                          className="gr-io-mute"
                          data-ui
                          aria-pressed={muted}
                          title={inputMuteTitle(muted, labelOf(n))}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (refuseIfLocked()) return;
                            const c = useStudio.getState().config;
                            if (c) applyStructural(setInputMute(c, ch, !muted));
                          }}
                        >
                          M
                        </button>
                      );
                    })()}
                    {n.kind === "output" && (() => {
                      // mute dell'uscita: lo stesso "M" di Canali e Mixer (riga dell'ultimo mixer o Gain del canale)
                      const ch = n.channel ?? 0;
                      const mute = outputMute(config, ch);
                      return (
                        <button
                          type="button"
                          className="gr-io-mute"
                          data-ui
                          aria-pressed={mute.muted}
                          title={muteTitle(mute, labelOf(n))}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (refuseIfLocked()) return;
                            const c = useStudio.getState().config;
                            if (c) applyStructural(setOutputMute(c, ch, !mute.muted));
                          }}
                        >
                          M
                        </button>
                      );
                    })()}
                  </>
                )}
                {Array.from({ length: counts.inputs }, (_, i) => {
                  const p = portPoint(n, config, at, "in", i);
                  const cable = graph.cables.find((c) => c.to.node === inId && c.to.port === i);
                  const perr = portErrors.get(`${inId}#${i}`);
                  return (
                    <i
                      key={`i${i}`}
                      className="gr-port gr-port-in"
                      data-port
                      data-side="in"
                      data-pending={pending?.node === inId && pending.side === "in" && pending.port === i}
                      data-node={inId}
                      data-index={i}
                      data-filled={cable !== undefined}
                      data-error={perr !== undefined}
                      title={perr}
                      style={{ left: 0, top: p.y - at.y, ...(cable ? { background: nodeColor(cable.channel) } : {}) }}
                    >
                      {n.kind === "mixer" && <b>{i + 1}</b>}
                    </i>
                  );
                })}
                {Array.from({ length: counts.outputs }, (_, i) => {
                  const p = portPoint(n, config, at, "out", i);
                  const cable = graph.cables.find((c) => c.from.node === outId && c.from.port === i);
                  const perr = portErrors.get(`${outId}#${i}`);
                  return (
                    <i
                      key={`o${i}`}
                      className="gr-port gr-port-out"
                      data-port
                      data-side="out"
                      data-pending={pending?.node === outId && pending.side === "out" && pending.port === i}
                      data-node={outId}
                      data-index={i}
                      data-filled={cable !== undefined}
                      data-error={perr !== undefined}
                      title={perr}
                      style={{ left: size.w, top: p.y - at.y, ...(cable ? { background: nodeColor(cable.channel) } : {}) }}
                    >
                      {n.kind === "mixer" && <b>{i + 1}</b>}
                    </i>
                  );
                })}
              </div>
            );
          })}

          {peek && collapsed?.groups.get(peek) && (() => {
            const group = collapsed.groups.get(peek)!;
            const gNode = nodeById.get(peek);
            const members = group.members.map((id) => graph.nodes.find((n) => n.id === id)).filter((n): n is GraphNode => n !== undefined);
            if (!gNode) return null;
            const gp = pos(peek);
            const gs = nodeSize(gNode, config);
            const ps = peekSize(members, config);
            return (
              <GroupPeek
                group={group}
                ctx={ctx}
                at={{ x: gp.x + gs.w / 2 - ps.w / 2, y: gp.y + gs.h / 2 - ps.h / 2 }}
                onClose={() => setPeek(null)}
                onSettings={() => selectAndOpen({ type: "node", id: peek })}
                onMemberPanel={(id) => selectAndOpen({ type: "node", id })}
                armed={peekArmed}
                onArm={setPeekArmed}
                preview={preview}
              />
            );
          })()}
          {selMixAt && selection?.type === "mix" && <MixCableEditor sel={selection} at={{ x: selMixAt.x, y: selMixAt.y - 14 }} config={config} locked={locked} onClose={() => setSelection(null)} />}
          {selCable && nodeById.has(selCable.from.node) && nodeById.has(selCable.to.node) && (
            <div className="gr-cable-editor" data-ui style={{ left: cableMid(portAt(selCable.from, "out"), portAt(selCable.to, "in")).x, top: cableMid(portAt(selCable.from, "out"), portAt(selCable.to, "in")).y + 12 }}>
              <span className="gr-cable-info">
                {t("Canale {n}", { n: selCable.channel + 1 })}
                {cableErrors.get(selCable.id) ? ` · ${cableErrors.get(selCable.id)}` : ""}
              </span>
              <button type="button" className="ghost-button danger" onClick={deleteSelectedCable.current}>
                {t("Stacca (Canc)")}
              </button>
            </div>
          )}
        </div>

        {palette && <BlockPalette x={palette.sx} y={palette.sy} onPick={(entry) => createBlock(entry, palette.at, palette.free === true)} onClose={() => setPalette(null)} />}
        {toast && (
          <div className="gr-toast" role="alert" data-ui>
            <span>{toast}</span>
            <button type="button" className="ghost-button" onClick={() => setToast(null)}>
              OK
            </button>
          </div>
        )}
        {touchUi && selection?.type === "node" && !panel && (() => {
          const sn = nodeById.get(selection.id);
          const prim = sn ? primaryOfNode(config, sn) : null;
          if (!sn || !prim || prim.def.readonly) return null;
          const at = pos(sn.id);
          const size = nodeSize(sn, config);
          return (
            <div className="gr-stepper-float" data-ui style={{ left: view.x + (at.x + size.w / 2) * view.k, top: view.y + (at.y + size.h) * view.k + 8 }}>
              <button type="button" className="ghost-button" aria-label={t("Diminuisci")} onClick={() => stepNodeValue(sn, -1, fine)}>
                −
              </button>
              <button type="button" className="ghost-button" aria-pressed={fine} onClick={() => setFine(!fine)} title={t("Passo fine")}>
                {t("Fine")}
              </button>
              <button type="button" className="ghost-button" aria-label={t("Aumenta")} onClick={() => stepNodeValue(sn, 1, fine)}>
                +
              </button>
            </div>
          );
        })()}
        {pending && (
          <div className="gr-pending-hint" data-ui>
            {pending.side === "out" ? t("Tocca un ingresso per collegare") : t("Tocca un'uscita per collegare")} · {t("tocca il vuoto per annullare")}
          </div>
        )}
        {selNode && groupOf(selNode) ? (
          <GroupPanel group={groupOf(selNode)!} ctx={ctx} onClose={() => setPanel(null)} onOpenEq={() => openGroupEq(groupOf(selNode)!)} />
        ) : (
          selNode && <NodePanel node={selNode} ctx={ctx} onClose={() => setPanel(null)} />
        )}
      </div>
      {groupEq && <GroupEqDialog target={groupEq} locked={locked} onLocked={refuseIfLocked} onClose={() => setGroupEq(null)} />}
      {entityStep !== null && storeConfig && <EntityDialog config={storeConfig} step={entityStep} onClose={() => setEntityStep(null)} />}
      {eqOverlay && (
        <div className="gr-eq-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setEqOverlay(null)}>
          <div className="gr-eq-card" role="dialog" aria-label={t("Editor EQ")}>
            <header className="gr-eq-head">
              <strong>EQ</strong>
              <span className="gr-eq-spacer" />
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  const { channel, filter } = eqOverlay;
                  setEqOverlay(null);
                  openEq(channel, filter ?? undefined);
                }}
              >
                {t("Apri pagina EQ")}
              </button>
              <button type="button" className="ghost-button" onClick={() => setEqOverlay(null)} aria-label={t("Chiudi")}>
                ×
              </button>
            </header>
            <div className="eq-view">
              <EqEditor
                channel={eqOverlay.channel}
                onChannelChange={(channel) => setEqOverlay({ channel, filter: null })}
                initialSelected={eqOverlay.filter}
                readOnly={locked}
                onRefuse={refuseIfLocked}
                onEscape={() => setEqOverlay(null)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
