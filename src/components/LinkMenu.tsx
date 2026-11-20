// Camilla Studio - menu "Collega a" di un filtro (tabella dei filtri EQ): lo aggiunge a un'entità
// esistente o a una nuova, senza passare dalla Pipeline.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createEntity } from "../filters/batch.ts";
import { t } from "../i18n/index.ts";
import { MAIN_CHANNEL } from "../eq/plot.ts";
import { stepName } from "../pipeline/entities.ts";
import { addFilterToStep } from "../pipeline/edit.ts";
import { askText } from "../state/dialogs.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { FilterStep } from "../types/camilla.ts";

export interface LinkMenuProps {
  /** Filtro da collegare. */
  name: string;
  /** Punto dello schermo in cui aprire il menu. */
  x: number;
  y: number;
  /** Canale mostrato nella pagina EQ: la nuova entità nasce lì (Main = tutti i canali). */
  channel: number;
  onClose: () => void;
}

export function LinkMenu({ name, x, y, channel, onClose }: LinkMenuProps) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const ref = useRef<HTMLDivElement>(null);
  // posizione dentro lo schermo, misurata dopo il primo disegno (le voci hanno due righe)
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAt({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  if (!config) return null;
  const outLabel = (c: number) => labels[c] ?? `Out ${c + 1}`;
  const steps = (config.pipeline ?? []).flatMap((s, i) => (s.type === "Filter" ? [{ i, step: s as FilterStep }] : []));
  const newEntity = async () => {
    onClose();
    const where = channel === MAIN_CHANNEL ? t("tutti i canali") : outLabel(channel);
    const value = await askText({
      title: t("Nuova entità con {name}", { name }),
      body: t("Nasce su {where}, in fondo alla pipeline; poi la sposti e cambi i canali dalla Pipeline.", { where }),
      input: { label: t("Nome"), value: channel === MAIN_CHANNEL ? "" : outLabel(channel), placeholder: t("es. Front L") },
      confirmLabel: t("Crea"),
    });
    const cfg = useStudio.getState().config;
    if (value === null || !cfg) return;
    applyStructural(createEntity(cfg, [name], channel === MAIN_CHANNEL ? null : [channel], value));
  };
  return (
    <div ref={ref} className="link-menu" role="menu" aria-label={t("Collega {name} a", { name })} style={{ left: at.left, top: at.top }}>
      <div className="link-menu-title">{t("Collega «{name}» a", { name })}</div>
      {steps.map(({ i, step }) => {
        const has = step.names.includes(name);
        const channels = step.channels == null ? t("tutti") : step.channels.map(outLabel).join(", ");
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={has}
            title={has ? t("Il filtro è già in questa entità") : undefined}
            onClick={() => {
              applyStructural(addFilterToStep(config, i, name));
              onClose();
            }}
          >
            <b>{stepName(step) || t("Entità senza nome")}</b>
            <small>
              {i + 1} · {channels}
              {has ? ` · ${t("già collegato")}` : ""}
            </small>
          </button>
        );
      })}
      <button type="button" role="menuitem" className="link-menu-new" onClick={() => void newEntity()}>
        <b>{t("Nuova entità…")}</b>
      </button>
    </div>
  );
}
