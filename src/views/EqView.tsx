import { useEffect, useMemo, useState } from "react";
import { EqGraph } from "../components/EqGraph.tsx";
import { chainHasFir, computeChannelChain, gainFactor, outputChannelCount } from "../eq/chain.ts";
import type { ChainItem } from "../eq/chain.ts";
import { linToDb } from "../eq/freq.ts";
import { formatFreq, formatWidth, subtypeLabel } from "../eq/nodes.ts";
import { DB_RANGES, buildNodeViews } from "../eq/plot.ts";
import type { NodeView } from "../eq/plot.ts";
import { ensureFirCurves, useEq } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { DelayParameters, GainParameters } from "../types/camilla.ts";

const PROBE = [1000];

function formatGainDb(db: number): string {
  if (db <= -300) return "muto";
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded} dB`;
}

/** Testo breve per un elemento della catena che non è un nodo. */
function describeItem(item: ChainItem): string {
  switch (item.kind) {
    case "mixer": {
      const level = item.response ? linToDb(Math.abs(item.response.re[0])) : 0;
      const inverted = item.response !== null && item.response.re[0] < 0;
      return `${formatGainDb(level)}${inverted ? " · invertito" : ""}`;
    }
    case "gain": {
      const p = item.filter?.parameters as GainParameters;
      const factor = gainFactor(p);
      return `${formatGainDb(linToDb(Math.abs(factor)))}${factor < 0 ? " · invertito" : ""}`;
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
    <ol className="eq-chain" aria-label="Catena di elaborazione del canale">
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

function NodeTable({ views, labels }: { views: NodeView[]; labels: string[] }) {
  if (views.length === 0) {
    return <p className="panel-note">Su questo canale non ci sono filtri parametrici.</p>;
  }
  return (
    <div className="eq-rows">
      {views.map((view) => (
        <div key={view.node.name} className="eq-row" data-bypassed={view.bypassed}>
          <span className="eq-dot" style={{ background: view.color }}>
            {view.index + 1}
          </span>
          <span className="eq-row-name">
            <b>{view.node.name}</b>
            {view.shared && (
              <small title="Modificarlo cambia anche gli altri canali che lo usano">
                condiviso · {outputsLabel(view.usedByOutputs, labels)}
              </small>
            )}
          </span>
          <span className="eq-row-type">{subtypeLabel(view.node.subtype)}</span>
          <span className="eq-row-value">{formatFreq(view.node.freq)}</span>
          <span className="eq-row-value">
            {view.node.gain === null ? "—" : `${view.node.gain >= 0 ? "+" : ""}${view.node.gain} dB`}
          </span>
          <span className="eq-row-value">{formatWidth(view.node) || "—"}</span>
        </div>
      ))}
    </div>
  );
}

export function EqView() {
  const connection = useStudio((s) => s.connection);
  const config = useStudio((s) => s.config);
  const fir = useEq((s) => s.fir);
  const labels = useChannelLabels("playback");

  const [channel, setChannel] = useState(0);
  const [rangeId, setRangeId] = useState("30");
  const [showFir, setShowFir] = useState(true);
  const [showSingles, setShowSingles] = useState(true);
  const [showPhase, setShowPhase] = useState(false);
  const [showDelay, setShowDelay] = useState(false);

  const outputs = config ? outputChannelCount(config) : 0;
  const shownChannel = Math.min(channel, Math.max(0, outputs - 1));
  const range = DB_RANGES.find((r) => r.id === rangeId) ?? DB_RANGES[1];

  useEffect(() => {
    if (config) ensureFirCurves(config);
  }, [config]);

  const chain = useMemo(
    () => (config ? computeChannelChain(config, shownChannel, PROBE, { fir }) : null),
    [config, shownChannel, fir],
  );
  const views = useMemo(() => (config && chain ? buildNodeViews(config, chain) : []), [config, chain]);

  if (!config || !chain) {
    return (
      <div className="empty">
        <div className="empty-title">
          {connection === "closed" ? "CamillaDSP non raggiungibile" : "Connessione a CamillaDSP…"}
        </div>
        <p>Il grafico compare appena viene letta la configurazione.</p>
      </div>
    );
  }

  const hasFir = chainHasFir(chain);
  const firLoading = chain.items.some(
    (item) => item.kind === "fir" && !item.response && item.note === "curva del FIR in caricamento",
  );

  return (
    <div className="eq-view">
      <section className="panel eq-panel">
        <header className="eq-toolbar">
          <div className="chips" role="tablist" aria-label="Canale di uscita">
            {labels.map((label, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                className="chip"
                aria-selected={i === shownChannel}
                onClick={() => setChannel(i)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="eq-toolbar-spacer" />
          <label className="toggle">
            <input type="checkbox" checked={showSingles} onChange={(e) => setShowSingles(e.currentTarget.checked)} />
            Curve singole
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
            Fase
          </label>
          {showPhase && (
            <label className="toggle" title="Aggiunge alla fase il ritardo dei filtri Delay">
              <input type="checkbox" checked={showDelay} onChange={(e) => setShowDelay(e.currentTarget.checked)} />
              Ritardi
            </label>
          )}
          <select
            className="select"
            aria-label="Scala verticale"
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

        <EqGraph
          channel={shownChannel}
          range={range}
          showFir={showFir}
          showSingles={showSingles}
          showPhase={showPhase}
          showDelay={showDelay}
          selected={null}
        />

        <div className="eq-legend">
          <span className="legend-item" data-line="total">
            EQ, guadagni e mixer
          </span>
          {hasFir && showFir && (
            <span className="legend-item" data-line="fir">
              Totale con i FIR
            </span>
          )}
          {showPhase && (
            <span className="legend-item" data-line="phase">
              Fase{showDelay ? "" : " (senza ritardi)"}
            </span>
          )}
          <span className="legend-note">
            {config.devices.samplerate / 1000} kHz
            {chain.sourceChannel !== null && ` · da In ${chain.sourceChannel + 1}`}
          </span>
        </div>

        <ChainStrip items={chain.items} views={views} />

        {chain.warnings.length > 0 && (
          <ul className="eq-warnings">
            {chain.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel eq-panel">
        <header className="panel-head">
          <h2>Filtri</h2>
          <span className="panel-sub">{labels[shownChannel]}</span>
        </header>
        <NodeTable views={views} labels={labels} />
      </section>
    </div>
  );
}
