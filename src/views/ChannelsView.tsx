import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { addOwnGain, CH_GAIN_MAX_DB, CH_GAIN_MIN_DB } from "../channels/edit.ts";
import { buildStrips, formatSignedDb, gainDb } from "../channels/model.ts";
import { muteTitle, muteWhere, outputMute, setOutputMute } from "../channels/mute.ts";
import { partnerOf, unlinkStereo } from "../channels/stereo.ts";
import type { Side } from "../channels/stereo.ts";
import { linkChannels, partnerGainOf } from "../channels/linked.ts";
import { addInputGain, inputChannelCount, inputGainOf, inputGainParams, inputMuteTitle, setInputMute } from "../channels/inputs.ts";
import type { BlockModel, StripModel } from "../channels/model.ts";
import { DelayEditor } from "../components/DelayEditor.tsx";
import { GainEditor } from "../components/GainEditor.tsx";
import { ImportEqDialog } from "../components/ImportEqDialog.tsx";
import { GroupEqDialog } from "./GroupEqDialog.tsx";
import type { GroupEqTarget } from "./GroupEqDialog.tsx";
import { notifyLocked } from "../components/EditLockToggle.tsx";
import { useEditLock } from "../state/lock.ts";
import { LabelEditor } from "../components/LabelEditor.tsx";
import { MeterBank } from "../components/MeterBank.tsx";
import { computeChannelChain, firKey, outputChannelCount } from "../eq/chain.ts";
import { logFreqGrid } from "../eq/freq.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import { MAIN_CHANNEL, computeViewChain } from "../eq/plot.ts";
import { setStepBypass } from "../pipeline/edit.ts";
import {
  applyStructural,
  beginGesture,
  commitParameters,
  endGesture,
  ensureFirCurves,
  previewParameters,
  useEq,
} from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import { setView } from "../state/ui.ts";
import type { CamillaConfig, ConvParameters, DelayParameters, FilterStep, GainParameters } from "../types/camilla.ts";
import { channelKey } from "../pipeline/steps.ts";
import "./channels.css";
import { t } from "../i18n/index.ts";
import { Help } from "../components/Help.tsx";

const GRID = logFreqGrid(20, 20000, 48);
const asParams = (p: object) => p as unknown as FilterParameters;

// ---------------------------------------------------------------------------
// Miniatura della curva
// ---------------------------------------------------------------------------

function MiniCurve({ curve, dim }: { curve: number[]; dim: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { width: w, height: h } = canvas;
    ctx.clearRect(0, 0, w, h);
    const range = Math.max(6, Math.ceil(Math.max(...curve.map(Math.abs)) / 3) * 3);
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    // come nell'EQ e nel marchio: massa viola sotto la curva, linea bianca sopra
    const trace = () => {
      ctx.beginPath();
      curve.forEach((db, i) => {
        const x = (i / (curve.length - 1)) * w;
        const y = h / 2 - (Math.max(-range, Math.min(range, db)) / range) * (h / 2 - 3);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
    };
    trace();
    ctx.lineTo(w, h / 2);
    ctx.lineTo(0, h / 2);
    ctx.closePath();
    ctx.fillStyle = "rgba(119,0,255,0.35)";
    ctx.fill();
    trace();
    ctx.strokeStyle = "#f2f4f8";
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [curve]);
  return <canvas ref={ref} className="ch-curve" width={192} height={56} data-dim={dim} aria-hidden="true" />;
}

// ---------------------------------------------------------------------------
// Fader del guadagno proprio del canale
// ---------------------------------------------------------------------------

const MARKS = [12, 0, -12, -24, -36, -48, -60];
const RANGE = CH_GAIN_MAX_DB - CH_GAIN_MIN_DB;
const fractionOf = (db: number) => Math.min(1, Math.max(0, (db - CH_GAIN_MIN_DB) / RANGE));
const clampDb = (db: number) => Math.round(Math.min(CH_GAIN_MAX_DB, Math.max(CH_GAIN_MIN_DB, db)) * 10) / 10;

function ChannelFader({ name, label, params, partner }: { name: string; label: string; params: GainParameters; partner?: string | null }) {
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ lastY: number; db: number } | null>(null);
  const db = gainDb(params);
  const shown = Number.isFinite(db) ? db : CH_GAIN_MIN_DB;
  const linear = params.scale === "linear";

  const write = (value: number, live: boolean) => {
    const next = { ...params, gain: linear ? Math.pow(10, value / 20) : value };
    if (!partner) {
      if (live) previewParameters(name, asParams(next));
      else commitParameters(name, asParams(next));
      return;
    }
    // coppia stereo (issue #14): lo stesso valore anche sul Gain dell'altro canale, un solo Annulla
    if (!live) beginGesture();
    previewParameters(name, asParams(next));
    const other = useStudio.getState().config?.filters?.[partner];
    if (other?.type === "Gain") {
      const p = other.parameters as GainParameters;
      previewParameters(partner, asParams({ ...p, gain: p.scale === "linear" ? Math.pow(10, value / 20) : value }));
    }
    if (!live) endGesture();
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    beginGesture();
    const start = e.shiftKey ? shown : clampDb(CH_GAIN_MIN_DB + (1 - (e.clientY - rect.top) / rect.height) * RANGE);
    drag.current = { lastY: e.clientY, db: start };
    if (!e.shiftKey) write(start, true);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const rect = railRef.current?.getBoundingClientRect();
    if (!d || !rect) return;
    let value: number;
    if (e.shiftKey) {
      // Shift: movimento fine, un decimo della corsa normale
      d.db = Math.min(CH_GAIN_MAX_DB, Math.max(CH_GAIN_MIN_DB, d.db + ((d.lastY - e.clientY) / rect.height) * RANGE * 0.1));
      value = clampDb(d.db);
    } else {
      value = clampDb(CH_GAIN_MIN_DB + (1 - (e.clientY - rect.top) / rect.height) * RANGE);
      d.db = value;
    }
    d.lastY = e.clientY;
    if (value !== shown) write(value, true);
  };
  const up = () => {
    if (drag.current) {
      drag.current = null;
      endGesture();
    }
  };
  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.5;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") write(clampDb(shown + step), false);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") write(clampDb(shown - step), false);
    else if (e.key === "Home") write(0, false);
    else return;
    e.preventDefault();
  };

  return (
    <div className="ch-fader" data-muted={params.mute === true}>
      <div className="ch-fader-marks" aria-hidden="true">
        {MARKS.map((m) => (
          <span key={m} style={{ bottom: `${fractionOf(m) * 100}%` }}>
            {m}
          </span>
        ))}
      </div>
      <div
        ref={railRef}
        className="ch-fader-rail"
        role="slider"
        tabIndex={0}
        aria-label={t("Guadagno {name}", { name: label })}
        aria-orientation="vertical"
        aria-valuemin={CH_GAIN_MIN_DB}
        aria-valuemax={CH_GAIN_MAX_DB}
        aria-valuenow={shown}
        title={t("Trascina · Maiusc = fine · doppio clic = 0 dB")}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
        onDoubleClick={() => write(0, false)}
      >
        <div className="ch-fader-level" style={{ height: `${fractionOf(shown) * 100}%` }} />
        <div className="ch-fader-cap" style={{ bottom: `${fractionOf(shown) * 100}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Strip
// ---------------------------------------------------------------------------

interface Selection {
  channel: number;
  id: string;
}

function BlockButton({
  block,
  selected,
  labels,
  onClick,
}: {
  block: BlockModel;
  selected: boolean;
  labels: string[];
  onClick: () => void;
}) {
  const shared = block.shared ? t("Condiviso con: {list}", { list: block.sharedWith.map((c) => labels[c] ?? `Out ${c + 1}`).join(", ") }) : "";
  return (
    <button
      type="button"
      className="ch-block"
      data-kind={block.kind}
      data-bypassed={block.bypassed}
      aria-pressed={selected}
      title={[block.title, shared, block.bypassed ? t("In bypass") : ""].filter(Boolean).join(" · ")}
      onClick={onClick}
    >
      {block.shared && (
        <span className="ch-link" aria-label={shared}>
          ⛓
        </span>
      )}
      {block.kind === "eq" && block.curveDb && <MiniCurve curve={block.curveDb} dim={block.bypassed} />}
      <span className="ch-block-label">{block.label}</span>
      {block.detail && <span className="ch-block-detail">{block.detail}</span>}
    </button>
  );
}

/** Collegamento stereo di una striscia (issue #14): menu per collegare, o il canale collegato. */
function StereoControl({ side, channel, labels }: { side: Side; channel: number; labels: readonly string[] }) {
  const config = useStudio((s) => s.config);
  if (!config) return null;
  const nameOf = (i: number) => labels[i] ?? (side === "capture" ? `In ${i + 1}` : `Out ${i + 1}`);
  const partner = partnerOf(config, side, channel);
  if (partner !== null) {
    return (
      <button
        type="button"
        className="ch-stereo"
        data-linked="true"
        title={t("In stereo con {name}: mute, guadagno e mixer valgono per tutti e due · clic per scollegare", { name: nameOf(partner) })}
        onClick={() => applyStructural(unlinkStereo(config, side, channel))}
      >
        ⛓ {nameOf(partner)}
      </button>
    );
  }
  const count = side === "capture" ? inputChannelCount(config) : outputChannelCount(config);
  return (
    <select
      className="ch-stereo"
      value=""
      aria-label={t("Collega {name} in stereo", { name: nameOf(channel) })}
      title={t("Collega in stereo con un altro canale: l'altro prende guadagno e mute di questo")}
      onChange={(e) => {
        if (e.currentTarget.value !== "") applyStructural(linkChannels(config, side, channel, Number(e.currentTarget.value)));
      }}
    >
      <option value="">{t("Stereo…")}</option>
      {Array.from({ length: count }, (_, i) => i)
        .filter((i) => i !== channel)
        .map((i) => (
          <option key={i} value={i}>
            {nameOf(i)}
            {partnerOf(config, side, i) !== null ? " ⛓" : ""}
          </option>
        ))}
    </select>
  );
}

/** Striscia d'ingresso (issue #13): misuratore di cattura, Gain d'ingresso prima del mixer, mute. */
function InputStrip({ channel, label, last, labels }: { channel: number; label: string; last: boolean; labels: readonly string[] }) {
  const config = useStudio((s) => s.config);
  if (!config) return null;
  const name = inputGainOf(config, channel);
  const params = inputGainParams(config, channel);
  const muted = params?.mute === true;
  return (
    <section className="ch-strip" data-input="true" data-last-input={last} aria-label={label}>
      <header className="ch-head">
        <h2 title={label}>{label}</h2>
        <StereoControl side="capture" channel={channel} labels={labels} />
        <span className="ch-source" title={t("Ingresso: agisce prima del mixer, su tutte le uscite che lo usano")}>
          {t("ingresso")}
        </span>
      </header>
      <div className="ch-blocks">
        <span className="ch-empty">{t("prima del mixer")}</span>
      </div>
      <footer className="ch-foot">
        <div className="ch-levels">
          <div className="ch-meter">
            <MeterBank side="capture" labels={[label]} indices={[channel]} />
          </div>
          {name && params ? (
            <ChannelFader name={name} label={label} params={params} partner={partnerGainOf(config, "capture", channel)} />
          ) : null}
        </div>
        <div className="ch-gain-row">
          <button
            type="button"
            className="ch-mute"
            aria-pressed={muted}
            title={inputMuteTitle(muted, label)}
            onClick={() => applyStructural(setInputMute(config, channel, !muted))}
          >
            M
          </button>
          {name && params ? (
            <span className="ch-db">{formatSignedDb(gainDb(params))}</span>
          ) : (
            <button type="button" className="ghost-button ch-add-gain" onClick={() => applyStructural(addInputGain(config, channel).config)}>
              {t("Aggiungi guadagno")}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}

function Strip({
  strip,
  selection,
  labels,
  gainParams,
  onSelect,
}: {
  strip: StripModel;
  selection: Selection | null;
  labels: string[];
  gainParams: GainParameters | null;
  onSelect: (s: Selection) => void;
}) {
  const config = useStudio((s) => s.config);
  const addGain = () => {
    if (config) applyStructural(addOwnGain(config, strip.channel).config);
  };
  return (
    <section className="ch-strip" data-main={strip.isMain} aria-label={strip.title}>
      <header className="ch-head">
        <h2 title={strip.title}>{strip.title}</h2>
        {!strip.isMain && <StereoControl side="playback" channel={strip.channel} labels={labels} />}
        <span className="ch-source" title={`${t("Sorgente dal mixer")}: ${strip.isMain ? t("tutte le uscite") : (strip.source ?? "—")}`}>
          {strip.isMain ? t("tutte le uscite") : (strip.source ?? "—")}
        </span>
      </header>
      {strip.hasMain && (
        <span className="ch-chip" title={t("I filtri del Main agiscono anche su questa uscita")}>
          + Main
        </span>
      )}
      <div className="ch-blocks">
        {strip.blocks.length === 0 && <span className="ch-empty">{t("nessun filtro")}</span>}
        {strip.blocks.map((b) => (
          <BlockButton
            key={b.id}
            block={b}
            labels={labels}
            selected={selection?.channel === strip.channel && selection.id === b.id}
            onClick={() => onSelect({ channel: strip.channel, id: b.id })}
          />
        ))}
      </div>
      {!strip.isMain && (
        <footer className="ch-foot">
          <div className="ch-levels">
            <div className="ch-meter">
              <MeterBank side="playback" labels={[strip.title]} indices={[strip.channel]} />
            </div>
            {strip.ownGain && gainParams ? (
              <ChannelFader
                name={strip.ownGain}
                label={strip.title}
                params={gainParams}
                partner={config ? partnerGainOf(config, "playback", strip.channel) : null}
              />
            ) : null}
          </div>
          <div className="ch-gain-row">
            {config && (() => {
              // stesso stato del Mixer e del Grafo: muta se lo è nel mixer o sul Gain del canale
              const mute = outputMute(config, strip.channel);
              return (
                <button
                  type="button"
                  className="ch-mute"
                  aria-pressed={mute.muted}
                  data-where={muteWhere(mute) ?? undefined}
                  title={muteTitle(mute, strip.title)}
                  onClick={() => applyStructural(setOutputMute(config, strip.channel, !mute.muted))}
                >
                  M
                </button>
              );
            })()}
            {strip.ownGain && gainParams ? (
              <span className="ch-db">{formatSignedDb(gainDb(gainParams))}</span>
            ) : (
              <button type="button" className="ghost-button ch-add-gain" onClick={addGain} disabled={!config}>
                {t("Aggiungi guadagno")}
              </button>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Pannello di modifica
// ---------------------------------------------------------------------------

function EditorPanel({ strip, block, labels }: { strip: StripModel; block: BlockModel; labels: string[] }) {
  const config = useStudio((s) => s.config);
  const fir = useEq((s) => s.fir);
  const first = block.items[0];
  const filter = first.filter;
  const step = config?.pipeline?.[first.stepIndex];
  // bypass dello step solo se contiene questo filtro e nient'altro
  const canBypass = block.kind !== "eq" && step?.type === "Filter" && step.names.length === 1;
  const where = strip.isMain ? "Main" : strip.title;

  return (
    <section className="ch-panel" aria-label={t("Modifica blocco")}>
      <header className="ch-panel-head">
        <h3>
          {where} · {block.kind === "eq" ? "EQ" : block.kind === "fir" ? "FIR" : block.label}
        </h3>
        {block.shared && (
          <span className="ch-panel-note">
            {t("Condiviso con {list}: la modifica vale anche lì.", { list: block.sharedWith.map((c) => labels[c] ?? `Out ${c + 1}`).join(", ") })}
          </span>
        )}
        {canBypass && config && step && (
          <button
            type="button"
            className="ghost-button"
            aria-pressed={block.bypassed}
            onClick={() => applyStructural(setStepBypass(config, first.stepIndex, !block.bypassed))}
          >
            {block.bypassed ? t("Riattiva") : t("Bypass")}
          </button>
        )}
      </header>

      {block.kind === "gain" && filter?.type === "Gain" && (
        <GainEditor name={first.name} parameters={filter.parameters as GainParameters} />
      )}
      {block.kind === "delay" && filter?.type === "Delay" && (
        <DelayEditor name={first.name} parameters={filter.parameters as DelayParameters} />
      )}

      {block.kind === "fir" && filter?.type === "Conv" && (
        <dl className="ch-facts">
          <dt>{t("File")}</dt>
          <dd>{(filter.parameters as ConvParameters).filename ?? "—"}</dd>
          <dt>{t("Canale del file")}</dt>
          <dd>{(filter.parameters as ConvParameters).channel ?? 0}</dd>
          <dt>{t("Frequenza")}</dt>
          <dd>{firInfo(fir[firKey(filter.parameters as ConvParameters)])}</dd>
          {!canBypass && (
            <>
              <dt>{t("Bypass")}</dt>
              <dd>{t("Non disponibile: lo step contiene più filtri (usa la Pipeline).")}</dd>
            </>
          )}
        </dl>
      )}

      {block.kind === "other" && (
        <>
          <p className="ch-panel-note">
            {first.name} · {filter?.type ?? t("filtro mancante")}
          </p>
          <button type="button" className="ch-open" onClick={() => setView("pipeline")}>
            {t("Apri nella Pipeline")}
          </button>
        </>
      )}
    </section>
  );
}

/** La finestra "EQ del blocco" per un blocco EQ di una striscia: i suoi filtri, le uscite toccate. */
function blockEqTarget(config: CamillaConfig, strip: StripModel, block: BlockModel, labels: readonly string[]): GroupEqTarget {
  const steps = block.items.map((i) => i.stepIndex);
  // i filtri si ritrovano solo negli step con questi canali: mai in quelli di altri canali (issue #17)
  const keys = [...new Set(steps.flatMap((i) => (config.pipeline?.[i]?.type === "Filter" ? [channelKey(config.pipeline[i] as FilterStep)] : [])))];
  const outputs = [strip.isMain ? "Main" : strip.title, ...block.sharedWith.map((c) => labels[c] ?? `Out ${c + 1}`)];
  return {
    start: Math.min(...steps),
    end: Math.max(...steps),
    category: "eq",
    names: [...new Set(block.items.map((i) => i.name))],
    where: outputs.join(", "),
    channel: strip.channel,
    keys,
    // i filtri nuovi vanno di preferenza nello step del solo canale della striscia
    prefer: strip.isMain ? null : String(strip.channel),
  };
}

function firInfo(state: ReturnType<typeof useEq.getState>["fir"][string] | undefined): string {
  if (!state || state.status === "loading") return t("in lettura…");
  if (state.status === "ok") return `${state.curve.samplerate} Hz`;
  return state.message;
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

export function ChannelsView() {
  const config = useStudio((s) => s.config);
  const fir = useEq((s) => s.fir);
  const playback = useChannelLabels("playback");
  const capture = useChannelLabels("capture");
  const [selection, setSelection] = useState<Selection | null>(null);
  const locked = useEditLock((s) => s.locked);
  // importa EQ da REW (issue #16): sulle uscite del file o su quelle scelte
  const [importing, setImporting] = useState(false);
  // un blocco EQ si apre nella sua finestra, come nella Pipeline (issue #17)
  const [eqTarget, setEqTarget] = useState<GroupEqTarget | null>(null);

  const strips = useMemo(() => {
    if (!config) return [];
    const outputs = outputChannelCount(config);
    const main = computeViewChain(config, MAIN_CHANNEL, GRID, { fir });
    const chains = Array.from({ length: outputs }, (_, c) => computeChannelChain(config, c, GRID, { fir }));
    return buildStrips(config, main, chains, { capture, playback });
  }, [config, fir, capture, playback]);

  const selectedStrip = selection ? strips.find((s) => s.channel === selection.channel) : undefined;
  const selectedBlock = selectedStrip?.blocks.find((b) => b.id === selection?.id);

  useEffect(() => {
    if (config && selectedBlock?.kind === "fir") ensureFirCurves(config);
  }, [config, selectedBlock?.kind]);

  if (!config) {
    return <p className="ch-nodata">{t("Nessuna configurazione: collegati a CamillaDSP per vedere i canali.")}</p>;
  }

  return (
    <div className="channels-view">
      <div className="ch-toolbar">
        <Help>{t("Un canale per uscita: clicca un blocco per modificarlo.")}</Help>
        {!locked && (
          <button type="button" className="ghost-button" onClick={() => setImporting(true)} title={t("Importa i filtri EQ salvati da REW")}>
            {t("Importa EQ")}
          </button>
        )}
        <LabelEditor side="playback" />
      </div>
      <div className="ch-console">
        {Array.from({ length: inputChannelCount(config) }, (_, c) => (
          <InputStrip key={`in${c}`} channel={c} label={capture[c] ?? `In ${c + 1}`} last={c === inputChannelCount(config) - 1} labels={capture} />
        ))}
        {strips.map((strip) => {
          const f = strip.ownGain ? config.filters?.[strip.ownGain] : undefined;
          return (
            <Strip
              key={strip.channel}
              strip={strip}
              selection={selection}
              labels={playback}
              gainParams={f?.type === "Gain" ? (f.parameters as GainParameters) : null}
              onSelect={(sel) => {
                const block = strip.blocks.find((b) => b.id === sel.id);
                if (block?.kind !== "eq") {
                  setSelection(sel);
                  return;
                }
                setSelection(null);
                setEqTarget(blockEqTarget(config, strip, block, playback));
              }}
            />
          );
        })}
      </div>
      {selectedStrip && selectedBlock && <EditorPanel strip={selectedStrip} block={selectedBlock} labels={playback} />}
      {eqTarget && <GroupEqDialog target={eqTarget} locked={locked} onLocked={notifyLocked} onClose={() => setEqTarget(null)} />}
      {importing && <ImportEqDialog locked={locked} onLocked={notifyLocked} onClose={() => setImporting(false)} />}
    </div>
  );
}
