import { useLayoutEffect, useRef, useState } from "react";
import { wirePaths } from "../pipeline/flowWires.ts";

/**
 * Cavo che collega in ordine i fratelli marcati `data-wire` (terminali e moduli), disegnato in
 * un SVG sotto i moduli. Si ricalcola quando cambiano dimensioni o contenuto; `hidden` lo
 * nasconde (per esempio durante il trascinamento di un modulo).
 */
export function PipelineFlowWires({ hidden, version }: { hidden: boolean; version: unknown }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const origin = el.getBoundingClientRect();
        const items = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.wire !== undefined);
        const boxes = items.map((c) => {
          const r = c.getBoundingClientRect();
          return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top };
        });
        const column = getComputedStyle(el).flexDirection.startsWith("column");
        setPaths(wirePaths(boxes, column));
        setSize({ w: el.scrollWidth, h: el.scrollHeight });
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [version]);

  return (
    <svg
      ref={svgRef}
      className="pl-wires"
      width={size.w}
      height={size.h}
      aria-hidden="true"
      style={hidden || paths.length === 0 ? { visibility: "hidden" } : undefined}
    >
      <defs>
        <marker id="pl-wire-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 0 0 L 8 4 L 0 8 z" className="pl-wire-head" />
        </marker>
      </defs>
      {paths.map((d, i) => (
        <path key={i} d={d} className="pl-wire" markerEnd="url(#pl-wire-arrow)" />
      ))}
    </svg>
  );
}
