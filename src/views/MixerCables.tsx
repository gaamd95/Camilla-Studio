import { useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { nodeColor } from "../eq/plot.ts";
import { cablePath } from "../graph/model.ts";
import { CABLE_OPTS, activeCables, cableLayout, hitOutput } from "../mixer/cables.ts";
import type { Hover, Pt } from "../mixer/cables.ts";
import { isDestMuted } from "../pipeline/edit.ts";
import type { Mixer } from "../types/camilla.ts";
import { dec, t } from "../i18n/index.ts";

export interface MixerCablesProps {
  mixer: Mixer;
  inLabel: (i: number) => string;
  outLabel: (i: number) => string;
  selKey: string | null;
  preview: { key: string; db: number } | null;
  onSelect: (dest: number, channel: number) => void;
  onConnect: (dest: number, channel: number) => void;
  onDisconnect: (dest: number, channel: number) => void;
  onReset: (dest: number, channel: number) => void;
  onToggleDestMute: (dest: number, mute: boolean) => void;
  /** Stato del mute di un'uscita (per il mixer d'uscita include il Gain del canale); di default quello della riga. */
  destMuted?: (dest: number) => boolean;
}

/** Valore leggibile: "−3,0 dB". */
function readableDb(db: number): string {
  if (!Number.isFinite(db)) return db > 0 ? "+∞" : "−∞";
  const r = Math.round(db * 10) / 10;
  const s = dec(Math.abs(r).toFixed(1));
  return r > 0 ? `+${s}` : r < 0 ? `−${s}` : s;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function MixerCables(p: MixerCablesProps) {
  const { mixer, inLabel, outLabel, selKey, preview } = p;
  const o = CABLE_OPTS;
  const layout = useMemo(() => cableLayout(mixer), [mixer]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [drag, setDrag] = useState<{ channel: number; at: Pt; over: number } | null>(null);
  const connected = useMemo(() => new Set(layout.cables.map((c) => c.key)), [layout]);
  const active = useMemo(() => new Set(activeCables(layout.cables, hover).map((c) => c.key)), [layout, hover]);

  const toLocal = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  };

  const startDrag = (e: ReactPointerEvent<SVGElement>, channel: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const at = toLocal(e);
    setDrag({ channel, at, over: hitOutput(layout, at) });
  };
  const moveDrag = (e: ReactPointerEvent<SVGElement>) => {
    if (!drag) return;
    const at = toLocal(e);
    setDrag({ ...drag, at, over: hitOutput(layout, at) });
  };
  const endDrag = (e: ReactPointerEvent<SVGElement>) => {
    if (!drag) return;
    const dest = hitOutput(layout, toLocal(e));
    const channel = drag.channel;
    setDrag(null);
    if (e.type === "pointerup" && dest >= 0 && !connected.has(`${dest}:${channel}`)) p.onConnect(dest, channel);
  };

  return (
    <svg
      ref={svgRef}
      className="mx-cables"
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      style={{ aspectRatio: `${layout.width} / ${layout.height}` }}
      role="group"
      aria-label={t("Cavi del mixer")}
    >
      <g>
        {layout.cables.map((c) => {
          const key = c.key;
          const sel = selKey === key;
          const d = cablePath(c.from, c.to);
          const events = {
            onPointerDown: (e: ReactPointerEvent<SVGElement>) => {
              if (e.button === 0) p.onSelect(c.dest, c.channel);
            },
            onContextMenu: (e: React.MouseEvent) => {
              e.preventDefault();
              p.onDisconnect(c.dest, c.channel);
            },
          };
          return (
            <g key={key} data-active={active.has(key)} data-sel={sel} data-muted={c.muted}>
              <path d={d} className="mx-cable" stroke={nodeColor(c.channel)} data-muted={c.muted} />
              <path d={d} className="mx-cable-hit" {...events} />
            </g>
          );
        })}
      </g>

      {drag && (
        <path
          className="mx-cable mx-cable-drag"
          stroke={nodeColor(drag.channel)}
          d={cablePath(
            { x: layout.inputs[drag.channel]!.x + o.nodeW, y: layout.inputs[drag.channel]!.y + o.nodeH / 2 },
            drag.over >= 0
              ? { x: layout.outputs[drag.over]!.x, y: layout.outputs[drag.over]!.y + o.nodeH / 2 }
              : drag.at,
          )}
        />
      )}

      {layout.inputs.map((n, i) => (
        <g
          key={`i${i}`}
          className="mx-node"
          data-dim={hover !== null && !(hover.side === "in" && hover.index === i)}
          onPointerEnter={() => setHover({ side: "in", index: i })}
          onPointerLeave={() => setHover(null)}
        >
          <rect x={n.x} y={n.y} width={o.nodeW} height={o.nodeH} rx={8} className="mx-node-box" />
          <rect x={n.x} y={n.y} width={5} height={o.nodeH} rx={2} fill={nodeColor(i)} />
          <text x={n.x + 16} y={n.y + o.nodeH / 2} className="mx-node-text">
            {clip(inLabel(i), 14)}
          </text>
          <title>{inLabel(i)}</title>
          <circle
            cx={n.x + o.nodeW}
            cy={n.y + o.nodeH / 2}
            r={9}
            className="mx-port"
            fill={nodeColor(i)}
            onPointerDown={(e) => startDrag(e, i)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <title>{t("Trascina su un'uscita per collegare {name}", { name: inLabel(i) })}</title>
          </circle>
        </g>
      ))}

      {layout.outputs.map((n, i) => {
        const muted = p.destMuted ? p.destMuted(i) : isDestMuted(mixer, i);
        return (
          <g
            key={`o${i}`}
            className="mx-node"
            data-dim={hover !== null && !(hover.side === "out" && hover.index === i)}
            data-over={drag?.over === i}
            onPointerEnter={() => setHover({ side: "out", index: i })}
            onPointerLeave={() => setHover(null)}
          >
            <rect x={n.x} y={n.y} width={o.nodeW} height={o.nodeH} rx={8} className="mx-node-box" />
            <text x={n.x + 20} y={n.y + o.nodeH / 2} className="mx-node-text" data-muted={muted}>
              {clip(outLabel(i), 10)}
            </text>
            <title>{outLabel(i)}</title>
            <circle cx={n.x} cy={n.y + o.nodeH / 2} r={9} className="mx-port mx-port-out" />
            <g
              className="mx-mute"
              data-on={muted}
              transform={`translate(${n.x + o.nodeW - 28}, ${n.y + o.nodeH / 2})`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => p.onToggleDestMute(i, !muted)}
            >
              <rect x={-22} y={-10} width={44} height={20} rx={4} />
              <text>{t("Mute").toUpperCase()}</text>
              <title>{muted ? t("Riattiva l'uscita {name}", { name: outLabel(i) }) : t("Silenzia l'uscita {name}", { name: outLabel(i) })}</title>
            </g>
          </g>
        );
      })}

      <g>
        {layout.cables.map((c) => {
          const key = c.key;
          const db = preview?.key === key ? preview.db : c.db;
          const sel = selKey === key;
          return (
            <g
              key={key}
              className="mx-badge"
              data-cell
              data-dest={c.dest}
              data-channel={c.channel}
              data-active={active.has(key)}
              data-sel={sel}
              data-muted={c.muted}
              transform={`translate(${c.badge.x}, ${c.badge.y})`}
              onPointerDown={(e) => {
                if (e.button === 0) p.onSelect(c.dest, c.channel);
              }}
              onDoubleClick={() => p.onReset(c.dest, c.channel)}
              onContextMenu={(e) => {
                e.preventDefault();
                p.onDisconnect(c.dest, c.channel);
              }}
            >
              <rect x={-o.badgeW / 2} y={-o.badgeH / 2} width={o.badgeW} height={o.badgeH} rx={6} stroke={nodeColor(c.channel)} />
              <text className="mx-badge-text" x={c.inverted || c.muted ? -6 : 0} y={1}>
                {readableDb(db)} dB
              </text>
              {(c.inverted || c.muted) && (
                <text className="mx-badge-flag" x={o.badgeW / 2 - 12} y={1}>
                  {c.inverted ? "Ø" : ""}
                  {c.muted ? "M" : ""}
                </text>
              )}
              <title>
                {`${inLabel(c.channel)} → ${outLabel(c.dest)}: ${t("rotella = ±0,5 dB, doppio clic = 0 dB, tasto destro = scollega")}`}
              </title>
            </g>
          );
        })}
      </g>
    </svg>
  );
}
