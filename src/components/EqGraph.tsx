import { useEffect, useRef } from "react";
import { chainHasFir, combineChain } from "../eq/chain.ts";
import type { ChannelChain } from "../eq/chain.ts";
import { MIN_DB, RAD_TO_DEG, linToDb, logFreqGrid } from "../eq/freq.ts";
import type { ComplexResponse } from "../eq/freq.ts";
import { formatFreq, formatWidth } from "../eq/nodes.ts";
import {
  PLOT_F_MIN,
  PLOT_POINTS,
  buildNodeViews,
  computeViewChain,
  focusViews,
  dbTicks,
  displayFMax,
  freqTicks,
  nodeDb,
  xOfFreq,
  yOfDb,
  yOfPhase,
} from "../eq/plot.ts";
import type { DbRange, NodeView, PlotScale } from "../eq/plot.ts";
import { useEq } from "../state/eq.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig } from "../types/camilla.ts";
import { t } from "../i18n/index.ts";

/** Quello che è stato disegnato l'ultima volta: serve a chi gestisce il puntatore. */
export interface GraphScene {
  scale: PlotScale;
  views: NodeView[];
  config: CamillaConfig;
}

/** Stato del puntatore, scritto da chi gestisce l'interazione e letto dal disegno. */
export interface GraphUi {
  hovered: string | null;
  dragging: string | null;
}

export interface GraphApi {
  canvas: HTMLCanvasElement;
  scene: () => GraphScene | null;
  ui: GraphUi;
  requestDraw: () => void;
  /** Eseguita all'inizio di ogni fotogramma (per applicare l'ultima posizione del puntatore). */
  setBeforeDraw: (task: (() => void) | null) => void;
}

export interface EqGraphProps {
  channel: number;
  range: DbRange;
  showFir: boolean;
  showSingles: boolean;
  showPhase: boolean;
  showDelay: boolean;
  selected: string | null;
  /** Collega la gestione del puntatore; restituisce la funzione di pulizia. */
  attach?: (api: GraphApi) => () => void;
  /** Suggerimento mostrato quando il canale non ha nodi. */
  emptyHint?: string;
  /**
   * Solo questi filtri (blocco raggruppato della Pipeline): nodi e curve singole
   * limitati a loro, e la curva totale è la loro risposta combinata.
   */
  only?: ReadonlySet<string> | null;
}

const COLOR = {
  backgroundTop: "#0a0810",
  backgroundBottom: "#0e0b16",
  gridMinor: "rgba(255,255,255,0.035)",
  gridMajor: "rgba(255,255,255,0.09)",
  zero: "rgba(255,255,255,0.28)",
  axisText: "#6f6787",
  total: "#f2f4f8",
  totalFill: "rgba(119,0,255,0.26)",
  withFir: "#ff9433",
  phase: "#b388ff",
  tooltipBg: "rgba(13,10,20,0.94)",
  tooltipEdge: "#2e2642",
  tooltipText: "#eeebf5",
};
const FONT = '11px "Cascadia Mono", "JetBrains Mono", Consolas, ui-monospace, monospace';
const NODE_RADIUS = 9;

function magnitudeDb(r: ComplexResponse): Float64Array {
  const out = new Float64Array(r.re.length);
  for (let i = 0; i < out.length; i++) out[i] = linToDb(Math.hypot(r.re[i], r.im[i]));
  return out;
}

function hexToRgba(hex: string, alpha: number): string {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${alpha})`;
}

interface Frame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  scale: PlotScale;
  xs: Float64Array;
}

function traceCurve(f: Frame, db: Float64Array): void {
  const { ctx, scale, xs } = f;
  const lo = scale.top - 40;
  const hi = scale.top + scale.height + 40;
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) {
    const y = Math.min(hi, Math.max(lo, yOfDb(scale, db[i] <= MIN_DB ? -1e4 : db[i])));
    if (i === 0) ctx.moveTo(xs[i], y);
    else ctx.lineTo(xs[i], y);
  }
}

function drawGrid(f: Frame, showPhase: boolean): void {
  const { ctx, scale, width, height } = f;
  const background = ctx.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, COLOR.backgroundTop);
  background.addColorStop(1, COLOR.backgroundBottom);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const bottom = scale.top + scale.height;
  const right = scale.left + scale.width;
  ctx.font = FONT;
  ctx.lineWidth = 1;

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  let lastLabelX = -Infinity;
  for (const tick of freqTicks(scale.fMin, scale.fMax)) {
    const x = Math.round(xOfFreq(scale, tick.f)) + 0.5;
    ctx.strokeStyle = tick.major ? COLOR.gridMajor : COLOR.gridMinor;
    ctx.beginPath();
    ctx.moveTo(x, scale.top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    if (tick.label && x - lastLabelX > 30) {
      ctx.fillStyle = COLOR.axisText;
      ctx.fillText(tick.label, x, bottom + 7);
      lastLabelX = x;
    }
  }

  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const db of dbTicks(scale.dbMin, scale.dbMax)) {
    const y = Math.round(yOfDb(scale, db)) + 0.5;
    ctx.strokeStyle = db === 0 ? COLOR.zero : COLOR.gridMajor;
    ctx.beginPath();
    ctx.moveTo(scale.left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = db === 0 ? "#aab3c0" : COLOR.axisText;
    ctx.fillText(db > 0 ? `+${db}` : String(db), scale.left - 8, y);
  }

  if (showPhase) {
    ctx.textAlign = "left";
    ctx.fillStyle = hexToRgba(COLOR.phase, 0.75);
    for (const deg of [-180, -90, 0, 90, 180]) {
      ctx.fillText(`${deg}°`, right + 8, yOfPhase(scale, deg));
    }
  }

  ctx.strokeStyle = "#000";
  ctx.strokeRect(scale.left + 0.5, scale.top + 0.5, scale.width - 1, scale.height - 1);
}

function drawPhase(f: Frame, total: ComplexResponse): void {
  const { ctx, scale, xs } = f;
  ctx.strokeStyle = COLOR.phase;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  let previous = NaN;
  for (let i = 0; i < xs.length; i++) {
    const magnitude = Math.hypot(total.re[i], total.im[i]);
    if (!(magnitude > 1e-12)) {
      previous = NaN;
      continue;
    }
    const deg = Math.atan2(total.im[i], total.re[i]) * RAD_TO_DEG;
    const y = yOfPhase(scale, deg);
    // un salto di oltre 180° è un riavvolgimento: la linea si interrompe
    if (Number.isNaN(previous) || Math.abs(deg - previous) > 180) ctx.moveTo(xs[i], y);
    else ctx.lineTo(xs[i], y);
    previous = deg;
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawNode(f: Frame, view: NodeView, selected: boolean, active: boolean): void {
  const { ctx, scale } = f;
  const x = xOfFreq(scale, view.node.freq);
  const y = yOfDb(scale, nodeDb(view.node, scale));
  const r = selected || active ? NODE_RADIUS + 2 : NODE_RADIUS;
  ctx.save();
  if (view.locked) ctx.globalAlpha = 0.5;
  if (selected || active) {
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(view.color, active ? 0.3 : 0.18);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (view.bypassed) {
    ctx.fillStyle = "#12151a";
    ctx.fill();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = hexToRgba(view.color, 0.8);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.fillStyle = view.color;
    ctx.shadowColor = hexToRgba(view.color, 0.55);
    ctx.shadowBlur = selected || active ? 14 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "#0b0d10";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.font = `bold ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = view.bypassed ? view.color : "#0b0d10";
  ctx.fillText(String(view.index + 1), x, y + 0.5);
  ctx.restore();
}

function drawTooltip(f: Frame, view: NodeView): void {
  const { ctx, scale, width } = f;
  const { node } = view;
  const parts = [node.name, formatFreq(node.freq)];
  if (node.gain !== null) parts.push(`${node.gain >= 0 ? "+" : ""}${node.gain.toFixed(1)} dB`);
  const w = formatWidth(node);
  if (w) parts.push(w);
  const text = parts.join("  ·  ");
  ctx.font = FONT;
  const boxWidth = ctx.measureText(text).width + 18;
  const x = xOfFreq(scale, node.freq);
  const y = yOfDb(scale, nodeDb(node, scale));
  const left = Math.min(width - boxWidth - 4, Math.max(4, x - boxWidth / 2));
  const top = y - NODE_RADIUS - 34 < 2 ? y + NODE_RADIUS + 12 : y - NODE_RADIUS - 34;
  ctx.fillStyle = COLOR.tooltipBg;
  ctx.strokeStyle = hexToRgba(view.color, 0.7);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left + 0.5, top + 0.5, boxWidth, 22, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLOR.tooltipText;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + 9, top + 12);
}

interface DrawInput extends Omit<EqGraphProps, "attach"> {
  config: CamillaConfig;
  chain: ChannelChain;
  freqs: Float64Array;
  views: NodeView[];
  ui: GraphUi;
}

function draw(canvas: HTMLCanvasElement, input: DrawInput): PlotScale | null {
  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  if (cssWidth < 40 || cssHeight < 40) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const left = 44;
  const right = input.showPhase ? 46 : 16;
  const scale: PlotScale = {
    left,
    top: 14,
    width: cssWidth - left - right,
    height: cssHeight - 14 - 28,
    fMin: input.freqs[0],
    fMax: input.freqs[input.freqs.length - 1],
    dbMin: input.range.min,
    dbMax: input.range.max,
  };
  const n = input.freqs.length;
  const xs = new Float64Array(n);
  for (let i = 0; i < n; i++) xs[i] = xOfFreq(scale, input.freqs[i]);
  const f: Frame = { ctx, width: cssWidth, height: cssHeight, scale, xs };

  drawGrid(f, input.showPhase);

  const { chain, views, ui } = input;
  const zeroY = yOfDb(scale, 0);
  const byId = new Map(chain.items.map((item) => [item.id, item]));

  ctx.save();
  ctx.beginPath();
  ctx.rect(scale.left, scale.top, scale.width, scale.height);
  ctx.clip();

  // curve dei singoli filtri, riempite verso lo 0 dB
  if (input.showSingles) {
    for (const view of views) {
      const item = view.itemId ? byId.get(view.itemId) : undefined;
      if (!item?.response) continue;
      const emphasised = view.node.name === input.selected || view.node.name === ui.dragging;
      const dim = view.bypassed ? 0.35 : 1;
      traceCurve(f, magnitudeDb(item.response));
      ctx.strokeStyle = hexToRgba(view.color, (emphasised ? 0.95 : 0.6) * dim);
      ctx.lineWidth = emphasised ? 1.6 : 1.1;
      if (view.bypassed) ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineTo(xs[n - 1], zeroY);
      ctx.lineTo(xs[0], zeroY);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(view.color, (emphasised ? 0.2 : 0.09) * dim);
      ctx.fill();
    }
  }

  const hasFir = chainHasFir(chain);
  // la vista EQ mostra la forma: guadagni piatti (filtri Gain, mixer) esclusi
  const total = combineChain(chain, n, { fir: false, delay: input.showDelay, gains: false });
  const withFir = input.showFir && hasFir ? combineChain(chain, n, { fir: true, delay: input.showDelay, gains: false }) : null;

  if (withFir) {
    traceCurve(f, magnitudeDb(withFir));
    ctx.strokeStyle = COLOR.withFir;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  // Risposta totale come nel marchio: massa viola sotto la curva, linea bianca sopra.
  const totalDb = magnitudeDb(total);
  traceCurve(f, totalDb);
  ctx.lineTo(xs[n - 1], zeroY);
  ctx.lineTo(xs[0], zeroY);
  ctx.closePath();
  ctx.fillStyle = COLOR.totalFill;
  ctx.fill();

  traceCurve(f, totalDb);
  ctx.strokeStyle = COLOR.total;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  if (input.showPhase) drawPhase(f, withFir ?? total);
  ctx.restore();

  // nodi: prima gli altri, poi quello attivo, così resta sopra
  const top = ui.dragging ?? ui.hovered ?? input.selected;
  for (const view of views) {
    if (view.node.name !== top) drawNode(f, view, view.node.name === input.selected, false);
  }
  const topView = views.find((v) => v.node.name === top);
  if (topView) {
    const active = topView.node.name === ui.dragging || topView.node.name === ui.hovered;
    drawNode(f, topView, topView.node.name === input.selected, active);
    if (active) drawTooltip(f, topView);
  }

  if (views.length === 0 && input.emptyHint) {
    ctx.font = FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = COLOR.axisText;
    ctx.fillText(input.emptyHint, scale.left + scale.width / 2, scale.top + scale.height - 10);
  }
  return scale;
}

/**
 * Grafico della risposta di un canale di uscita: curve dei singoli filtri,
 * totale, totale con i FIR e (a richiesta) fase. Ridisegna in
 * requestAnimationFrame solo quando qualcosa cambia.
 */
export function EqGraph(props: EqGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const requestRef = useRef<() => void>(() => undefined);
  const { attach } = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    let disposed = false;
    let scene: GraphScene | null = null;
    let beforeDraw: (() => void) | null = null;
    let grid: { samplerate: number; freqs: Float64Array } | null = null;
    const ui: GraphUi = { hovered: null, dragging: null };

    const render = () => {
      frame = 0;
      if (disposed) return;
      beforeDraw?.();
      const config = useStudio.getState().config;
      if (!config) return;
      const samplerate = config.devices.samplerate;
      if (!grid || grid.samplerate !== samplerate) {
        grid = { samplerate, freqs: logFreqGrid(PLOT_F_MIN, displayFMax(samplerate), PLOT_POINTS) };
      }
      const p = propsRef.current;
      const full = computeViewChain(config, p.channel, grid.freqs, { fir: useEq.getState().fir });
      const only = p.only;
      const chain = only ? { ...full, items: full.items.filter((item) => only.has(item.name)) } : full;
      const views = only ? focusViews(buildNodeViews(config, full), only) : buildNodeViews(config, full);
      const scale = draw(canvas, { ...p, config, chain, freqs: grid.freqs, views, ui });
      scene = scale ? { scale, views, config } : null;
    };
    const requestDraw = () => {
      if (!frame && !disposed) frame = requestAnimationFrame(render);
    };
    requestRef.current = requestDraw;

    const unsubscribeConfig = useStudio.subscribe((state, previous) => {
      if (state.config !== previous.config) requestDraw();
    });
    const unsubscribeFir = useEq.subscribe((state, previous) => {
      if (state.fir !== previous.fir) requestDraw();
    });
    const observer = new ResizeObserver(requestDraw);
    observer.observe(canvas);
    const detach = attach?.({
      canvas,
      scene: () => scene,
      ui,
      requestDraw,
      setBeforeDraw: (task) => {
        beforeDraw = task;
      },
    });
    requestDraw();

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      unsubscribeConfig();
      unsubscribeFir();
      observer.disconnect();
      detach?.();
    };
  }, [attach]);

  // un cambio di opzioni (canale, scala, curve mostrate, selezione) richiede un nuovo disegno
  useEffect(() => {
    requestRef.current();
  });

  return (
    <div className="eq-graph">
      <canvas ref={canvasRef} data-own-press data-no-zoom aria-label={t("Risposta in frequenza del canale selezionato")} />
    </div>
  );
}
