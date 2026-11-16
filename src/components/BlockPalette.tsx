import { useEffect, useMemo, useRef, useState } from "react";
import { PALETTE } from "../filters/catalog.ts";
import type { GlyphName, PaletteEntry } from "../filters/catalog.ts";
import { t } from "../i18n/index.ts";

const P: Record<GlyphName, React.ReactNode> = {
  gain: <path d="M4 16 12 6l8 10M4 20h16" />,
  delay: (
    <>
      <circle cx="12" cy="13" r="7" />
      <path d="M12 9v4l3 2M9 3h6" />
    </>
  ),
  volume: <path d="M4 10v4h4l5 4V6L8 10H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />,
  loudness: <path d="M3 14c2-6 4-6 6 0s4 6 6 0 4-6 6 0M3 20h18" />,
  peaking: <path d="M2 16h5c2 0 3-10 5-10s3 10 5 10h5" />,
  lowshelf: <path d="M2 7h8c3 0 4 10 7 10h5" />,
  highshelf: <path d="M2 17h5c3 0 4-10 7-10h8" />,
  notch: <path d="M2 8h7l3 11 3-11h7" />,
  highpass: <path d="M3 19c6 0 6-12 18-12" />,
  lowpass: <path d="M3 7c12 0 12 12 18 12" />,
  allpass: <path d="M3 12h18M3 8c4 0 4 8 8 8s4-8 10-8" />,
  bandpass: <path d="M2 19c5 0 5-13 10-13s5 13 10 13" />,
  crossover: <path d="M3 6c8 0 10 12 18 12M3 18c8 0 10-12 18-12" />,
  fir: <path d="M3 12h3l2-7 3 14 3-10 2 3h5" />,
  dither: <path d="M4 16l3-3 3 4 3-9 3 7 4-2" />,
  diffeq: <path d="M6 5v14M18 5v14M6 12h12M10 8l-3 4 3 4" />,
  limiter: <path d="M3 18 9 10h6l6-4M3 6h18" strokeDasharray="3 2" />,
  compressor: <path d="M3 20 12 11h9M3 7h6" />,
  gate: <path d="M3 17h5l1-10h6l1 10h5" />,
  race: <path d="M4 7h10l6 10M4 17h10l6-10" />,
  mixer: (
    <>
      <path d="M3 6h5l8 12h5M3 18h5l8-12h5" />
    </>
  ),
  eq: <path d="M2 14c3 0 4-7 7-7s4 10 7 10 3-5 6-5" />,
  generic: <rect x="5" y="5" width="14" height="14" rx="3" />,
};

export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {P[name]}
    </svg>
  );
}

export interface BlockPaletteProps {
  /** Posizione (in pixel, rispetto al contenitore) a cui aprire il menu. */
  x: number;
  y: number;
  onPick: (entry: PaletteEntry) => void;
  onClose: () => void;
}

/** Menu con tutti i tipi di blocco, raggruppati e con ricerca. */
export function BlockPalette({ x, y, onPick, onClose }: BlockPaletteProps) {
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
    };
  }, [onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, PaletteEntry[]>();
    for (const e of PALETTE) {
      if (q && !`${t(e.label)} ${t(e.group)} ${t(e.hint)}`.toLowerCase().includes(q)) continue;
      map.set(e.group, [...(map.get(e.group) ?? []), e]);
    }
    return [...map];
  }, [query]);

  return (
    <div ref={ref} className="bp-menu" data-ui style={{ left: x, top: y }} role="menu" aria-label={t("Aggiungi blocco")}>
      <input className="eq-input bp-search" placeholder={t("Cerca un blocco…")} value={query} autoFocus onChange={(e) => setQuery(e.currentTarget.value)} />
      <div className="bp-list">
        {groups.length === 0 && <p className="bp-empty">{t("Nessun blocco trovato")}</p>}
        {groups.map(([group, entries]) => (
          <section key={group}>
            <h4>{t(group)}</h4>
            {entries.map((e) => (
              <button key={e.id} type="button" role="menuitem" className="bp-item" title={t(e.hint)} onClick={() => onPick(e)}>
                <Glyph name={e.icon} />
                <span>{t(e.label)}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
