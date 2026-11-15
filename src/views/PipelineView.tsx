import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { NumberField } from "../components/NumberField.tsx";
import { channelCounts } from "../eq/chain.ts";
import type { FilterParameters } from "../eq/nodes.ts";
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
  beginGesture,
  clearError,
  commitParameters,
  endGesture,
  previewParameters,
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
import "./pipeline.css";

const TYPE_ICON: Record<string, { glyph: string; title: string }> = {
  Biquad: { glyph: "∿", title: "Biquad" },
  BiquadCombo: { glyph: "≋", title: "BiquadCombo" },
  Conv: { glyph: "▤", title: "Convoluzione (FIR)" },
  Gain: { glyph: "±", title: "Gain" },
  Delay: { glyph: "⏱", title: "Delay" },
};
const typeIcon = (type: string | undefined) => TYPE_ICON[type ?? ""] ?? { glyph: "•", title: type ?? "filtro mancante" };

/** Gain e Delay non hanno il campo `type` dei Biquad: i parametri passano così come sono. */
const asParams = (p: object) => p as unknown as FilterParameters;

const STRUCTURE_WARNING = "Riordinare o aggiungere step ricostruisce la pipeline: possibile breve click nell'audio.";

// ---------------------------------------------------------------------------
// Editor di Gain e Delay
// ---------------------------------------------------------------------------

function GainEditor({ name, parameters }: { name: string; parameters: GainParameters }) {
  const scale = parameters.scale ?? "dB";
  const send = (patch: Partial<GainParameters>) => commitParameters(name, asParams({ ...parameters, ...patch }));
  const slide = (value: number) => {
    beginGesture();
    previewParameters(name, asParams({ ...parameters, gain: value }));
  };
  return (
    <div className="pl-editor">
      <label className="eq-field pl-slider">
        <span>Guadagno {scale === "dB" ? "(dB)" : "(lineare)"}</span>
        {scale === "dB" ? (
          <input
            type="range"
            min={-60}
            max={20}
            step={0.1}
            value={Math.min(20, Math.max(-60, parameters.gain))}
            onChange={(e) => slide(Number(e.currentTarget.value))}
            onPointerUp={endGesture}
            onKeyUp={endGesture}
            onBlur={endGesture}
          />
        ) : null}
      </label>
      <NumberField
        label="Valore"
        value={parameters.gain}
        step={scale === "dB" ? 0.1 : 0.01}
        unit={scale === "dB" ? "dB" : ""}
        onCommit={(gain) => send({ gain })}
      />
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.inverted === true}
          onChange={(e) => send({ inverted: e.currentTarget.checked })}
        />
        Inverti fase
      </label>
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.mute === true}
          onChange={(e) => send({ mute: e.currentTarget.checked })}
        />
        Mute
      </label>
      <label className="eq-field">
        <span>Scala</span>
        <select
          className="eq-input"
          value={scale}
          onChange={(e) => send({ scale: e.currentTarget.value as "dB" | "linear" })}
        >
          <option value="dB">dB</option>
          <option value="linear">lineare</option>
        </select>
      </label>
    </div>
  );
}

function DelayEditor({ name, parameters }: { name: string; parameters: DelayParameters }) {
  const send = (patch: Partial<DelayParameters>) => commitParameters(name, asParams({ ...parameters, ...patch }));
  return (
    <div className="pl-editor">
      <NumberField label="Ritardo" value={parameters.delay} min={0} step={0.01} onCommit={(delay) => send({ delay })} />
      <label className="eq-field">
        <span>Unità</span>
        <select
          className="eq-input"
          value={parameters.unit ?? "ms"}
          onChange={(e) => send({ unit: e.currentTarget.value as DelayParameters["unit"] })}
        >
          <option value="ms">ms</option>
          <option value="mm">mm</option>
          <option value="samples">campioni</option>
          <option value="us">µs</option>
        </select>
      </label>
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.subsample === true}
          onChange={(e) => send({ subsample: e.currentTarget.checked })}
        />
        Subsample
      </label>
    </div>
  );
}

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
        tutti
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
  drag: { from: number; over: number; dx: number; dy: number } | null;
  setBlockRef: (index: number, el: HTMLElement | null) => void;
  onHandleDown: (index: number, event: ReactPointerEvent<HTMLElement>) => void;
  onDelete: (index: number) => void;
}

function StepBlock({ config, step, index, channelCount, chLabel, drag, setBlockRef, onHandleDown, onDelete }: BlockProps) {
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
        <span className="pl-sub">{mixer ? `${mixer.channels.in} → ${mixer.channels.out} canali` : "mixer non definito"}</span>
      </div>
    );
  } else if (step.type === "Processor") {
    const processor = config.processors?.[step.name];
    kind = "Processor";
    body = (
      <div className="pl-body">
        <strong>{step.name}</strong>
        <span className="pl-sub">{processor?.type ?? "processore non definito"}</span>
      </div>
    );
  } else {
    kind = "Filtri";
    const fs = step as FilterStep;
    const channels = fs.channels ?? null;
    badge = (
      <button
        type="button"
        className="pl-badge"
        aria-expanded={picking}
        title="Modifica i canali di questo step"
        onClick={() => setPicking(!picking)}
      >
        {channels === null ? "tutti" : channels.map((c) => chLabel(c)).join(", ")}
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
            const editable = filter?.type === "Gain" || filter?.type === "Delay";
            const key = name;
            return (
              <li key={`${name}-${i}`} className="pl-filter" data-type={filter?.type ?? "missing"} data-open={editing === key}>
                <button
                  type="button"
                  className="pl-chip"
                  title={`${icon.title}${editable ? " — clic per modificare" : ""}`}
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
                    aria-label={`Sposta ${name} prima`}
                    title="Prima"
                    onClick={() => apply(moveFilterInStep(config, index, i, i - 1))}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="pl-mini"
                    disabled={i === fs.names.length - 1}
                    aria-label={`Sposta ${name} dopo`}
                    title="Dopo"
                    onClick={() => apply(moveFilterInStep(config, index, i, i + 1))}
                  >
                    ›
                  </button>
                  <button
                    type="button"
                    className="pl-mini"
                    aria-label={`Togli ${name} dallo step`}
                    title="Togli dallo step (il filtro resta definito)"
                    onClick={() => apply(removeFilterFromStep(config, index, name))}
                  >
                    ×
                  </button>
                </span>
                {editing === key && filter?.type === "Gain" && (
                  <GainEditor name={name} parameters={filter.parameters} />
                )}
                {editing === key && filter?.type === "Delay" && (
                  <DelayEditor name={name} parameters={filter.parameters} />
                )}
              </li>
            );
          })}
          {fs.names.length === 0 && <li className="pl-empty">nessun filtro</li>}
        </ul>
        {adding ? (
          <div className="pl-add">
            <select
              className="eq-input"
              defaultValue=""
              aria-label="Filtro da aggiungere"
              onChange={(e) => {
                const name = e.currentTarget.value;
                if (name) apply(addFilterToStep(config, index, name));
                setAdding(false);
              }}
            >
              <option value="" disabled>
                scegli un filtro…
              </option>
              {choices.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button type="button" className="ghost-button" onClick={() => setAdding(false)}>
              Annulla
            </button>
          </div>
        ) : (
          <button type="button" className="ghost-button pl-addbtn" disabled={choices.length === 0} onClick={() => setAdding(true)}>
            + filtro
          </button>
        )}
      </div>
    );
  }

  return (
    <article
      ref={(el) => setBlockRef(index, el)}
      className="pl-step"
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
          aria-label={`Trascina lo step ${index + 1} per spostarlo`}
          title="Trascina per riordinare"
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
          title={bypassed ? "Step in bypass: clic per riattivarlo" : "Metti lo step in bypass"}
          onClick={() => apply(setStepBypass(config, index, !bypassed))}
        >
          Bypass
        </button>
        <button type="button" className="pl-mini" aria-label={`Elimina lo step ${index + 1}`} title="Elimina lo step" onClick={() => onDelete(index)}>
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
        <p className="eq-hint">In attesa della configurazione di CamillaDSP…</p>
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
            + Step di filtri
          </button>
          <div className="eq-toolbar-spacer" />
          <button type="button" className="ghost-button" disabled={past === 0} onClick={undo} title="Annulla (Ctrl+Z)">
            ↶ Annulla
          </button>
          <button type="button" className="ghost-button" disabled={future === 0} onClick={redo} title="Ripristina (Ctrl+Y)">
            ↷
          </button>
        </header>
        <div className="pl-warning" role="note">
          <span aria-hidden="true">⚠</span> {STRUCTURE_WARNING}
        </div>
        {error && (
          <div className="eq-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="ghost-button" onClick={clearError}>
              Chiudi
            </button>
          </div>
        )}
        <div className="pl-flow" aria-label="Pipeline" data-dragging={drag !== null}>
          <div className="pl-terminal">Ingresso · {config.devices.capture.channels} canali</div>
          {pipeline.map((step, i) => (
            <StepBlock
              key={`${i}-${step.type}-${"name" in step ? step.name : ""}`}
              config={config}
              step={step}
              index={i}
              channelCount={counts[i] ?? playbackCount}
              chLabel={labelFor(i)}
              drag={drag}
              setBlockRef={setBlockRef}
              onHandleDown={onHandleDown}
              onDelete={setConfirm}
            />
          ))}
          <div className="pl-terminal">Uscita · {endCount} canali</div>
        </div>
        {pipeline.length === 0 && <p className="eq-hint">La pipeline è vuota.</p>}
      </section>

      {confirm !== null && pipeline[confirm] && (
        <Dialog title="Eliminare lo step?" onClose={() => setConfirm(null)}>
          <p>
            Lo step {confirm + 1} ({pipeline[confirm].type === "Filter" ? "Filtri" : pipeline[confirm].type}) viene tolto dalla
            pipeline. I filtri restano definiti nella config. {STRUCTURE_WARNING}
          </p>
          <div className="pl-dialog-actions">
            <button type="button" className="ghost-button" onClick={() => setConfirm(null)}>
              Annulla
            </button>
            <button
              type="button"
              className="ghost-button danger"
              onClick={() => {
                applyStructural(deleteStep(config, confirm));
                setConfirm(null);
              }}
            >
              Elimina
            </button>
          </div>
        </Dialog>
      )}

      {creating && (
        <Dialog title="Nuovo step di filtri" onClose={() => setCreating(false)}>
          <label className="eq-field">
            <span>Primo filtro</span>
            <select className="eq-input" value={newFilter} onChange={(e) => setNewFilter(e.currentTarget.value)}>
              {filterNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div className="eq-field">
            <span>Canali</span>
            <ChannelPicker
              count={endCount}
              labels={labelFor(pipeline.length)}
              value={newChannels}
              onChange={setNewChannels}
            />
          </div>
          <p className="pl-sub">Lo step viene aggiunto in coda alla pipeline; poi si può trascinare dove serve.</p>
          <div className="pl-dialog-actions">
            <button type="button" className="ghost-button" onClick={() => setCreating(false)}>
              Annulla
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
              Aggiungi
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
