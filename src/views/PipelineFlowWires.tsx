import { useLayoutEffect, useRef, useState } from "react";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Raggio delle curve del cavo, in px. */
const R = 8;

/**
 * Percorso del cavo tra due moduli consecutivi della vista elenco.
 * - stessa riga: da destra di `a` a sinistra di `b`, all'altezza dei loro centri;
 * - riga successiva: esce a destra di `a`, scende nello spazio tra le righe, torna a sinistra
 *   e entra in `b` da sinistra (zig-zag), così l'ordine si legge come un testo;
 * - colonna (schermi stretti): scende dal bordo inferiore di `a` a quello superiore di `b`.
 * `gapY` è la quota (y) dello spazio tra le due righe, usata solo per il caso "riga successiva".
 */
export function wirePath(a: Box, b: Box, column: boolean, gapY: number): string {
  const ay = (a.top + a.bottom) / 2;
  const by = (b.top + b.bottom) / 2;
  if (column) {
    const x = a.left + 20;
    return `M ${x} ${a.bottom} L ${x} ${b.top}`;
  }
  const sameRow = b.left >= a.right - 1 && b.top < a.bottom && b.bottom > a.top;
  if (sameRow) {
    const mx = (a.right + b.left) / 2;
    if (Math.abs(ay - by) < 1) return `M ${a.right} ${ay} L ${b.left} ${by}`;
    // centri a quote diverse: piccolo gradino a metà strada
    return `M ${a.right} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${b.left} ${by}`;
  }
  const outX = a.right + 10;
  const inX = b.left - 10;
  const down1 = gapY > ay ? 1 : -1;
  const down2 = by > gapY ? 1 : -1;
  const left = inX < outX ? -1 : 1;
  return [
    `M ${a.right} ${ay}`,
    `L ${outX - R} ${ay}`,
    `Q ${outX} ${ay} ${outX} ${ay + down1 * R}`,
    `L ${outX} ${gapY - down1 * R}`,
    `Q ${outX} ${gapY} ${outX + left * R} ${gapY}`,
    `L ${inX - left * R} ${gapY}`,
    `Q ${inX} ${gapY} ${inX} ${gapY + down2 * R}`,
    `L ${inX} ${by - down2 * R}`,
    `Q ${inX} ${by} ${inX + R} ${by}`,
    `L ${b.left} ${by}`,
  ].join(" ");
}

/** Raggruppa i moduli in righe (stesse quote verticali sovrapposte) e calcola i cavi. */
export function wirePaths(boxes: Box[], column: boolean): string[] {
  const rowOf: number[] = [];
  const rows: Array<{ top: number; bottom: number }> = [];
  boxes.forEach((b, i) => {
    const prev = rows[rows.length - 1];
    const sameRow = i > 0 && prev && b.top < prev.bottom && b.left >= boxes[i - 1].right - 1;
    if (sameRow && !column) {
      prev.top = Math.min(prev.top, b.top);
      prev.bottom = Math.max(prev.bottom, b.bottom);
    } else {
      rows.push({ top: b.top, bottom: b.bottom });
    }
    rowOf.push(rows.length - 1);
  });
  const out: string[] = [];
  for (let i = 1; i < boxes.length; i++) {
    const ra = rows[rowOf[i - 1]];
    const rb = rows[rowOf[i]];
    const gapY = rb === ra ? 0 : (ra.bottom + rb.top) / 2;
    out.push(wirePath(boxes[i - 1], boxes[i], column, gapY));
  }
  return out;
}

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
