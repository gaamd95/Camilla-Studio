// Camilla Studio - menu "Collega a" di un filtro (tabella dei filtri EQ): lo aggiunge a un'entità
// esistente o a una nuova, senza passare dalla Pipeline.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createEntity, unlinkFromOutput } from "../filters/batch.ts";
import { t } from "../i18n/index.ts";
import { MAIN_CHANNEL } from "../eq/plot.ts";
import { stepName } from "../pipeline/entities.ts";
import { addFilterToStep, removeFilterFromStep, renameFilter } from "../pipeline/edit.ts";
import { parseStudioName } from "../eq/edit.ts";
import { askText } from "../state/dialogs.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, FilterStep } from "../types/camilla.ts";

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

/**
 * Un filtro creato dall'EQ (`eq_<canali>_<n>`) ha nel nome lo step di Studio a cui appartiene: per
 * collegarlo altrove o scollegarlo diventa un filtro normale (`peq_<canali>_<n>`), altrimenti
 * Studio lo crederebbe in bypass o lo rimetterebbe nel suo step.
 */
export function releaseStudio(config: CamillaConfig, name: string): { config: CamillaConfig; name: string } {
  if (!parseStudioName(name)) return { config, name };
  const base = `p${name}`;
  let next = base;
  for (let k = 2; config.filters?.[next] || config.processors?.[next]; k++) next = `${base}_${k}`;
  const renamed = renameFilter(config, name, next);
  return renamed ? { config: renamed, name: next } : { config, name };
}

/** Menu a comparsa: resta dentro lo schermo, si chiude con un clic fuori o con Esc. */
export function usePopover(x: number, y: number, onClose: () => void) {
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
  return { ref, at };
}

export function LinkMenu({ name, x, y, channel, onClose }: LinkMenuProps) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const { ref, at } = usePopover(x, y, onClose);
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
    const rel = releaseStudio(cfg, name);
    applyStructural(createEntity(rel.config, [rel.name], channel === MAIN_CHANNEL ? null : [channel], value));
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
              const rel = releaseStudio(config, name);
              applyStructural(addFilterToStep(rel.config, i, rel.name));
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

/** Scollega da tutti i canali: il filtro esce da ogni step che lo usa, ma resta definito. */
export function unlinkEverywhere(original: CamillaConfig, studioName: string): void {
  const { config, name } = releaseStudio(original, studioName);
  const steps = (config.pipeline ?? []).flatMap((s, i) => (s.type === "Filter" && s.names.includes(name) ? [i] : []));
  const next = steps.reverse().reduce((cfg, i) => removeFilterFromStep(cfg, i, name), config);
  if (next !== original) applyStructural(next);
}

export interface UnlinkMenuProps {
  name: string;
  x: number;
  y: number;
  /** Canale mostrato nella pagina EQ: "solo da qui" vale per lui. */
  channel: number;
  /** Uscite su cui agisce il filtro. */
  outputs: readonly number[];
  onClose: () => void;
}

/** Filtro su più uscite: scollegarlo solo dal canale mostrato o da tutti. */
export function UnlinkMenu({ name, x, y, channel, outputs, onClose }: UnlinkMenuProps) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const { ref, at } = usePopover(x, y, onClose);
  if (!config) return null;
  const outLabel = (c: number) => labels[c] ?? `Out ${c + 1}`;
  const rel = releaseStudio(config, name);
  const here = channel === MAIN_CHANNEL ? null : unlinkFromOutput(rel.config, rel.name, channel);
  return (
    <div ref={ref} className="link-menu" role="menu" aria-label={t("Scollega {name}", { name })} style={{ left: at.left, top: at.top }}>
      <div className="link-menu-title">{t("Scollega «{name}»", { name })}</div>
      <button
        type="button"
        role="menuitem"
        disabled={here === null}
        title={here === null ? t("Da qui non si può: scegli il canale nelle schede in alto, oppure scollega da tutti") : undefined}
        onClick={() => {
          if (here) applyStructural(here);
          onClose();
        }}
      >
        <b>{channel === MAIN_CHANNEL ? t("Solo da un canale") : t("Solo da {ch}", { ch: outLabel(channel) })}</b>
        <small>{t("Sugli altri canali resta com'è")}</small>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          unlinkEverywhere(config, name);
          onClose();
        }}
      >
        <b>{t("Da tutti i canali")}</b>
        <small>
          {outputs.map(outLabel).join(", ")} · {t("resta definito, lo trovi in Filtri")}
        </small>
      </button>
    </div>
  );
}
