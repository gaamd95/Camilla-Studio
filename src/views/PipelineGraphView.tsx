import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { DelayEditor } from "../components/DelayEditor.tsx";
import { GainEditor } from "../components/GainEditor.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { formatSignedDb } from "../channels/model.ts";
import { formatFreq, nodeFromFilter, subtypeLabel } from "../eq/nodes.ts";
import { MAIN_CHANNEL } from "../eq/plot.ts";
import {
  addBlock,
  buildGraph,
  cableMid,
  cablePath,
  canDeleteBlock,
  connectMixer,
  deleteBlock,
  disconnectMixer,
  moveBlockedReason,
  planMove,
  setBlockBypass,
} from "../graph/model.ts";
import type { GCable, GNode, NewBlockKind } from "../graph/model.ts";
import {
  setMixerSourceGain,
  setMixerSourceInverted,
  setMixerSourceMute,
} from "../pipeline/edit.ts";
import { applyStructural, clearError, redo, undo, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import { openEq } from "../state/ui.ts";
import type { ConvParameters, DelayParameters, GainParameters } from "../types/camilla.ts";
import { PipelineView } from "./PipelineView.tsx";
import "./graph.css";

const MARGIN = 40;
const MIN_K = 0.3;
const MAX_K = 2;

interface View {
  x: number;
  y: number;
  k: number;
}

type Selection = { type: "node"; id: string } | { type: "cable"; id: string };

type Gesture =
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number; moved: boolean; clickNode: string | null; clickCable: string | null }
  | { kind: "node"; id: string; sx: number; sy: number; moved: boolean }
  | { kind: "wire"; channel: number; mixer: string };

const KIND_NAMES: Record<string, string> = {
  eq: "Equalizzatore",
  fir: "Filtro FIR",
  gain: "Guadagno",
  delay: "Ritardo",
  other: "Filtro",
};

const BYPASS_UNAVAILABLE = "Non disponibile da qui: il filtro è in uno step con altri filtri (usa la vista Avanzata)";

function laneName(node: GNode, playback: readonly string[]): string {
  if (node.lane === MAIN_CHANNEL) return "Tutte le uscite";
  return playback[node.lane ?? 0] ?? `Out ${(node.lane ?? 0) + 1}`;
}

// ---------------------------------------------------------------------------
// Pannello del nodo selezionato
// ---------------------------------------------------------------------------

function NodePanel({ node, playback, onClose }: { node: GNode; playback: readonly string[]; onClose: () => void }) {
  const config = useStudio((s) => s.config)!;
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setConfirm(false), [node.id]);
  const names = node.filterNames;
  const filterOf = (name: string) => config.filters?.[name];
  const bypassTarget = !node.bypassed;
  const bypassPlan = names.length > 0 ? setBlockBypass(config, names, bypassTarget) : null;
  const deletable = names.length > 0 && canDeleteBlock(names);

  let body: ReactNode = null;
  const first = names[0] ? filterOf(names[0]) : undefined;
  if (node.blockKind === "eq") {
    body = (
      <ul className="gr-list">
        {names.map((n) => {
          const eq = nodeFromFilter(n, filterOf(n));
          return (
            <li key={n}>
              <b>{n}</b>
              <span>
                {eq
                  ? `${subtypeLabel(eq.subtype)} ${formatFreq(eq.freq)}${eq.gain !== null ? ` ${formatSignedDb(eq.gain)}` : ""}`
                  : (filterOf(n)?.type ?? "")}
              </span>
            </li>
          );
        })}
      </ul>
    );
  } else if (node.blockKind === "gain" && first?.type === "Gain") {
    body = <GainEditor name={names[0]} parameters={first.parameters as GainParameters} />;
  } else if (node.blockKind === "delay" && first?.type === "Delay") {
    body = <DelayEditor name={names[0]} parameters={first.parameters as DelayParameters} />;
  } else if (node.blockKind === "fir" && first?.type === "Conv") {
    const p = first.parameters as ConvParameters;
    body = (
      <p className="gr-note">
        Filtro di convoluzione{p.filename ? `: ${p.filename}` : ""}. I coefficienti si cambiano dalla vista Avanzata.
      </p>
    );
  } else if (node.kind === "mixer") {
    body = <p className="gr-note">Trascina da un ingresso a un'uscita per collegarli; clicca un cavo per modificarne il guadagno.</p>;
  } else if (node.kind === "input" || node.kind === "output") {
    body = <p className="gr-note">{node.kind === "input" ? "Ingresso" : "Uscita"} del dispositivo.</p>;
  } else if (node.kind === "junction") {
    body = <p className="gr-note">{node.title}</p>;
  }

  return (
    <aside className="gr-panel" data-ui>
      <header>
        <div>
          <strong>{node.kind === "mixer" ? `Mixer ${node.label}` : node.label}</strong>
          <small>
            {node.blockKind ? KIND_NAMES[node.blockKind] : ""}
            {node.lane !== null ? ` · ${laneName(node, playback)}` : ""}
          </small>
        </div>
        <button type="button" className="ghost-button" onClick={onClose} aria-label="Chiudi pannello">
          ✕
        </button>
      </header>
      {node.shared && (
        <p className="gr-note gr-shared-note" style={{ borderColor: node.sharedColor ?? undefined }}>
          Filtro condiviso con {node.sharedWith.map((o) => playback[o] ?? `Out ${o + 1}`).join(", ")}: una modifica vale per tutti.
        </p>
      )}
      {body}
      {node.blockKind === "eq" && (
        <button type="button" className="ghost-button" onClick={() => openEq(node.lane ?? 0)}>
          Apri nell'EQ
        </button>
      )}
      {names.length > 0 && (
        <div className="gr-actions">
          <button
            type="button"
            className="ghost-button"
            aria-pressed={node.bypassed}
            disabled={!bypassPlan}
            title={bypassPlan ? undefined : BYPASS_UNAVAILABLE}
            onClick={() => bypassPlan && applyStructural(bypassPlan)}
          >
            {node.bypassed ? "Riattiva" : "Bypass"}
          </button>
          {deletable &&
            (confirm ? (
              <span className="gr-confirm">
                Eliminare?
                <button
                  type="button"
                  className="ghost-button danger"
                  onClick={() => {
                    const next = deleteBlock(config, names);
                    if (next) applyStructural(next);
                    onClose();
                  }}
                >
                  Sì, elimina
                </button>
                <button type="button" className="ghost-button" onClick={() => setConfirm(false)}>
                  Annulla
                </button>
              </span>
            ) : (
              <button type="button" className="ghost-button danger" onClick={() => setConfirm(true)}>
                Elimina
              </button>
            ))}
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Editor del cavo del mixer
// ---------------------------------------------------------------------------

function CableEditor({ cable, onClose }: { cable: GCable; onClose: () => void }) {
  const config = useStudio((s) => s.config)!;
  const { mixerName, dest, channel } = cable;
  if (mixerName === undefined || dest === undefined || channel === undefined) return null;
  const apply = (next: typeof config) => applyStructural(next);
  const pos = cableMid(cable.from, cable.to);
  const source = config.mixers?.[mixerName]?.mapping.find((m) => m.dest === dest)?.sources.find((s) => s.channel === channel);
  if (!source) return null;
  return (
    <div className="gr-cable-editor" data-ui style={{ left: pos.x, top: pos.y + 14 }}>
      <NumberField
        label="Guadagno"
        unit="dB"
        step={0.5}
        value={cable.gainDb ?? -60}
        onCommit={(db) => apply(setMixerSourceGain(config, mixerName, dest, channel, db))}
      />
      <label className="pl-check">
        <input
          type="checkbox"
          checked={source.inverted === true}
          onChange={(e) => apply(setMixerSourceInverted(config, mixerName, dest, channel, e.currentTarget.checked))}
        />
        Inverti (Ø)
      </label>
      <label className="pl-check">
        <input
          type="checkbox"
          checked={source.mute === true}
          onChange={(e) => apply(setMixerSourceMute(config, mixerName, dest, channel, e.currentTarget.checked))}
        />
        Muto
      </label>
      <button
        type="button"
        className="ghost-button danger"
        onClick={() => {
          apply(disconnectMixer(config, mixerName, dest, channel));
          onClose();
        }}
      >
        Elimina
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

export function PipelineGraphView() {
  const config = useStudio((s) => s.config);
  const past = useEq((s) => s.past.length);
  const future = useEq((s) => s.future.length);
  const error = useEq((s) => s.error);
  const playback = useChannelLabels("playback");
  const capture = useChannelLabels("capture");
  const labels = useMemo(() => ({ capture, playback }), [capture, playback]);

  const [list, setList] = useState(false);
  const [view, setView] = useState<View>({ x: MARGIN, y: MARGIN, k: 1 });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [nodeDrag, setNodeDrag] = useState<{ id: string; dx: number } | null>(null);
  const [wire, setWire] = useState<{ from: { x: number; y: number }; x: number; y: number } | null>(null);
  const [addMenu, setAddMenu] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [hint, setHint] = useState<{ id: string; text: string } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(false);

  const graph = useMemo(() => (config ? buildGraph(config, labels) : null), [config, labels]);

  const fit = () => {
    const el = stage.current;
    if (!el || !graph) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const k = Math.min(MAX_K, Math.max(MIN_K, Math.min(w / (graph.width + MARGIN * 2), h / (graph.height + MARGIN * 2), 1.2)));
    setView({ k, x: (w - graph.width * k) / 2, y: Math.max(12, (h - graph.height * k) / 2) });
  };

  useLayoutEffect(() => {
    if (!list && graph && !fitted.current && stage.current) {
      fitted.current = true;
      fit();
    }
  });
  useEffect(() => {
    if (list) fitted.current = false;
  }, [list]);

  // zoom con la rotella, attorno al puntatore (listener non passivo)
  useEffect(() => {
    const el = stage.current;
    if (!el || list) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const v = viewRef.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * Math.exp(-e.deltaY * 0.0015)));
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      setView({ k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // scorciatoie da tastiera
  useEffect(() => {
    if (list) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (e.key === "Escape") setSelection(null);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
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
            Vista elenco
          </button>
          <span className="gr-hint">Clicca per tornare alla vista a nodi.</span>
        </div>
        <PipelineView />
      </div>
    );
  }

  if (!config || !graph) {
    return <p className="ch-nodata">Nessuna configurazione: collegati a CamillaDSP per vedere la pipeline.</p>;
  }

  const toCanvas = (cx: number, cy: number) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: (cx - rect.left - view.x) / view.k, y: (cy - rect.top - view.y) / view.k };
  };

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const selNode = selection?.type === "node" ? nodeById.get(selection.id) : undefined;
  const selCable = selection?.type === "cable" ? graph.cables.find((c) => c.id === selection.id) : undefined;
  const firstMixer = graph.nodes.find((n) => n.kind === "mixer");

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = e.target as Element;
    if (t.closest("[data-ui]")) return;
    setAddMenu(null);
    const inPort = t.closest<HTMLElement>("[data-in-port]");
    const nodeEl = t.closest<HTMLElement>("[data-node]");
    const cableEl = t.closest<SVGElement>("[data-cable]");
    stage.current!.setPointerCapture(e.pointerId);
    if (inPort && firstMixer) {
      const channel = Number(inPort.dataset.inPort);
      const p = toCanvas(e.clientX, e.clientY);
      const port = firstMixer.inPorts![channel];
      gesture.current = { kind: "wire", channel, mixer: firstMixer.mixerName! };
      setWire({ from: { x: port.x, y: port.y }, x: p.x, y: p.y });
      return;
    }
    const node = nodeEl ? nodeById.get(nodeEl.dataset.node!) : undefined;
    if (node?.kind === "block") {
      gesture.current = { kind: "node", id: node.id, sx: e.clientX, sy: e.clientY, moved: false };
      return;
    }
    gesture.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      ox: view.x,
      oy: view.y,
      moved: false,
      clickNode: node?.id ?? null,
      clickCable: cableEl?.dataset.cable ?? null,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "wire") {
      const p = toCanvas(e.clientX, e.clientY);
      setWire((w) => (w ? { ...w, x: p.x, y: p.y } : w));
    } else if (g.kind === "node") {
      const dx = (e.clientX - g.sx) / view.k;
      if (!g.moved && Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) < 5) return;
      g.moved = true;
      setNodeDrag({ id: g.id, dx });
    } else {
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      g.moved = true;
      setView({ ...view, x: g.ox + dx, y: g.oy + dy });
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    setWire(null);
    setNodeDrag(null);
    if (!g) return;
    if (g.kind === "wire") {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-out-port]");
      if (!target) return;
      const dest = Number(target.dataset.outPort);
      const next = connectMixer(config, g.mixer, dest, g.channel);
      if (next !== config) {
        applyStructural(next);
        setSelection({ type: "cable", id: `mix:${firstMixer!.mixerStep}:${dest}:${g.channel}` });
      } else {
        setSelection({ type: "cable", id: `mix:${firstMixer!.mixerStep}:${dest}:${g.channel}` });
      }
    } else if (g.kind === "node") {
      const node = nodeById.get(g.id);
      if (!node) return;
      if (!g.moved) {
        setSelection({ type: "node", id: node.id });
        return;
      }
      const dx = (e.clientX - g.sx) / view.k;
      const centre = node.x + node.w / 2 + dx;
      const blocks = graph.nodes.filter((n) => n.kind === "block" && n.lane === node.lane);
      const to = blocks.filter((n) => n.id !== node.id && n.x + n.w / 2 < centre).length;
      if (to === node.index) return;
      const result = planMove(config, node.lane!, node.index, to, labels);
      if (result.ok) applyStructural(result.config);
      else setToast(result.reason);
    } else if (!g.moved) {
      if (g.clickNode) setSelection({ type: "node", id: g.clickNode });
      else if (g.clickCable) setSelection({ type: "cable", id: g.clickCable });
      else setSelection(null);
    }
  };

  const showHint = (node: GNode) => {
    if (node.kind !== "block") return;
    const reason = moveBlockedReason(config, node.lane!, node.index, labels);
    setHint(reason ? { id: node.id, text: reason } : null);
  };

  const addAndClose = (channel: number, kind: NewBlockKind) => {
    applyStructural(addBlock(config, channel, kind).config);
    setAddMenu(null);
  };

  const svgW = graph.width + MARGIN * 2;
  const svgH = graph.height + MARGIN * 2;

  return (
    <div className="gr-view">
      <div className="gr-toolbar" data-ui>
        <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title="Annulla (Ctrl+Z)">
          ↶ Annulla
        </button>
        <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title="Ripristina (Ctrl+Y)">
          ↷
        </button>
        <button type="button" className="ghost-button" onClick={fit}>
          Adatta alla finestra
        </button>
        <span className="gr-spacer" />
        <button type="button" className="ghost-button" aria-pressed="false" onClick={() => setList(true)}>
          Vista elenco
        </button>
      </div>
      <div className="gr-banner" role="note">
        Aggiungere, spostare o eliminare blocchi e cavi ricarica la pipeline e può causare un breve click; i valori di guadagno e
        ritardo si applicano invece al volo.
      </div>
      {error && (
        <div className="eq-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="ghost-button" onClick={clearError}>
            Chiudi
          </button>
        </div>
      )}
      <div
        className="gr-stage"
        ref={stage}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="gr-canvas" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="gr-cables" width={svgW} height={svgH} style={{ left: -MARGIN, top: -MARGIN }} aria-hidden="true">
            <g transform={`translate(${MARGIN} ${MARGIN})`}>
              {graph.cables.map((c) => {
                const d = cablePath(c.from, c.to);
                const mid = cableMid(c.from, c.to);
                const selected = selection?.type === "cable" && selection.id === c.id;
                return (
                  <g key={c.id} className="gr-cg" data-kind={c.kind} data-selected={selected} data-muted={c.muted}>
                    <path className="gr-cable" d={d} stroke={c.color} />
                    {c.kind === "mixer" && <path className="gr-cable-hit" d={d} data-cable={c.id} />}
                    {c.label && (
                      <text className="gr-cable-label" x={mid.x} y={mid.y - 5} textAnchor="middle">
                        {c.label}
                      </text>
                    )}
                  </g>
                );
              })}
              {wire && <path className="gr-cable gr-wire" d={cablePath(wire.from, { x: wire.x, y: wire.y })} />}
            </g>
          </svg>

          {graph.nodes.map((n) => {
            const selected = selection?.type === "node" && selection.id === n.id;
            const dragging = nodeDrag?.id === n.id;
            const style: CSSProperties = {
              left: n.x,
              top: n.y,
              width: n.w,
              height: n.h,
              borderColor: n.color,
              transform: dragging ? `translateX(${nodeDrag!.dx}px)` : undefined,
              zIndex: dragging ? 5 : undefined,
            };
            if (n.kind === "junction") {
              return <div key={n.id} className="gr-junction" style={style} title={n.title} data-node={n.id} />;
            }
            return (
              <div
                key={n.id}
                className="gr-node"
                data-kind={n.kind}
                data-selected={selected}
                data-bypassed={n.bypassed}
                data-dragging={dragging}
                data-block={n.blockKind ?? undefined}
                data-node={n.id}
                style={style}
                title={n.kind === "mixer" ? undefined : n.title}
                onPointerEnter={() => showHint(n)}
                onPointerLeave={() => setHint(null)}
              >
                {n.kind === "mixer" ? (
                  <>
                    <span className="gr-node-title">Mixer · {n.label}</span>
                    {n.inPorts!.map((p) => (
                      <i key={`i${p.channel}`} className="gr-port gr-port-in" style={{ left: 0, top: p.y - n.y }} />
                    ))}
                    {n.outPorts!.map((p) => (
                      <i
                        key={`o${p.channel}`}
                        className="gr-port gr-port-out gr-port-drop"
                        data-out-port={p.channel}
                        style={{ left: n.w, top: p.y - n.y }}
                      />
                    ))}
                  </>
                ) : (
                  <>
                    <span className="gr-node-label">{n.label}</span>
                    {n.detail && <span className="gr-node-detail">{n.detail}</span>}
                    {n.kind !== "input" && <i className="gr-port gr-port-in" style={{ top: n.h / 2 }} />}
                    {n.kind === "input" ? (
                      <i
                        className="gr-port gr-port-out gr-port-drag"
                        data-in-port={n.channel}
                        style={{ top: n.h / 2 }}
                        title="Trascina su un'uscita del mixer per collegarla"
                      />
                    ) : (
                      n.kind !== "output" && <i className="gr-port gr-port-out" style={{ top: n.h / 2 }} />
                    )}
                    {n.shared && (
                      <span
                        className="gr-link-badge"
                        style={{ background: n.sharedColor ?? undefined }}
                        title={`Condiviso con ${n.sharedWith.map((o) => playback[o] ?? `Out ${o + 1}`).join(", ")}`}
                      >
                        ⛓
                      </span>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {hint && nodeById.get(hint.id) && (
            <div className="gr-tip" style={{ left: nodeById.get(hint.id)!.x, top: nodeById.get(hint.id)!.y - 8 }}>
              {hint.text}
            </div>
          )}

          {graph.addButtons.map((b) => (
            <div key={b.channel} className="gr-add" data-ui style={{ left: b.x, top: b.y }}>
              <button
                type="button"
                className="gr-add-btn"
                aria-label={`Aggiungi un blocco a ${playback[b.channel] ?? `Out ${b.channel + 1}`}`}
                title="Aggiungi un blocco"
                onClick={() => setAddMenu(addMenu === b.channel ? null : b.channel)}
              >
                +
              </button>
              {addMenu === b.channel && (
                <div className="gr-add-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => addAndClose(b.channel, "gain")}>
                    Gain
                  </button>
                  <button type="button" role="menuitem" onClick={() => addAndClose(b.channel, "delay")}>
                    Delay
                  </button>
                  <button type="button" role="menuitem" onClick={() => addAndClose(b.channel, "eq")}>
                    EQ (campana)
                  </button>
                </div>
              )}
            </div>
          ))}

          {selCable && <CableEditor cable={selCable} onClose={() => setSelection(null)} />}
        </div>

        {toast && (
          <div className="gr-toast" role="alert" data-ui>
            <span>{toast}</span>
            <button type="button" className="ghost-button" onClick={() => setToast(null)}>
              OK
            </button>
          </div>
        )}
        {selNode && <NodePanel node={selNode} playback={playback} onClose={() => setSelection(null)} />}
      </div>
    </div>
  );
}
