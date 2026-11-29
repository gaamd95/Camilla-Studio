// Camilla Studio - finestra "Importa EQ" (issue #16): filtri generati da REW in un'entità o in un blocco.

import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import { findEntity, importEq, nameBase, parseRewEq } from "../eq/rew.ts";
import type { ImportResult, ImportTarget, RewImport } from "../eq/rew.ts";
import { outputChannelCount } from "../eq/chain.ts";
import { formatFreq, formatWidth, nodeFromFilter, subtypeLabel } from "../eq/nodes.ts";
import { formatSignedDb } from "../channels/model.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { Filter } from "../types/camilla.ts";
import { MiniCurve } from "./MiniCurve.tsx";
import { ChannelPicker } from "./PageDialog.tsx";
import { t } from "../i18n/index.ts";
import "../views/pipeline.css";

export interface ImportBlock {
  /** Insiemi di canali degli step del blocco (pipeline/block.ts). */
  keys: string[];
  prefer: string | null;
  names: string[];
  /** Testo per l'intestazione, es. "Front L · EQ". */
  where: string;
}

export function ImportEqDialog({
  block,
  channels,
  locked,
  onLocked,
  onClose,
  onDone,
}: {
  /** Import dentro un blocco esistente (finestra "EQ del blocco"): niente scelta delle uscite. */
  block?: ImportBlock;
  /** Uscite proposte (da 0) se il file non le indica. */
  channels?: number[];
  locked?: boolean;
  onLocked?: () => void;
  onClose: () => void;
  onDone?: (result: ImportResult) => void;
}) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [outputs, setOutputs] = useState<number[]>(channels ?? []);
  const [name, setName] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [keepOff, setKeepOff] = useState(true);
  const [preamp, setPreamp] = useState(false);
  const [drag, setDrag] = useState(false);
  // le uscite scelte a mano non si perdono se poi cambia il testo
  const [touched, setTouched] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    root.current?.focus();
    // nessun tasto arriva all'editor EQ dietro (Canc, Ctrl+Z, ...): Esc chiude solo questa finestra;
    // i tasti dentro la finestra si fermano sulla finestra stessa (onKeyDown qui sotto)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (!root.current?.contains(e.target as Node)) e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const data: RewImport | null = useMemo(() => (text.trim() === "" ? null : parseRewEq(text)), [text]);
  // le uscite del file, se ci sono, la prima volta che si legge
  useEffect(() => {
    if (!block && !touched && data?.channels && data.channels.length > 0) setOutputs(data.channels);
  }, [block, data, touched]);

  // anteprima: la curva dei soli filtri importati
  const preview = useMemo(() => {
    if (!data || !config) return null;
    const filters: Record<string, Filter> = {};
    const names: string[] = [];
    data.filters.forEach((f, i) => {
      if (f.off) return;
      const n = `__rew_${i}`;
      filters[n] = { type: f.type, description: null, parameters: f.parameters } as unknown as Filter;
      names.push(n);
    });
    return { config: { ...config, filters }, names };
  }, [data, config]);

  if (!config) return null;
  const count = outputChannelCount(config);
  const label = (i: number) => labels[i] ?? `Out ${i + 1}`;
  const defaultName = outputs.length > 0 ? `REW ${outputs.map(label).join("+")}` : "REW";
  const entityName = name ?? defaultName;
  const existing = !block && outputs.length > 0 ? findEntity(config, outputs, entityName) : -1;

  const base = nameBase(block ? block.where.split(/[·,]/)[0] : entityName);
  const target: ImportTarget | null = block
    ? { kind: "block", keys: block.keys, names: block.names, prefer: block.prefer }
    : outputs.length > 0
      ? { kind: "entity", channels: outputs, name: entityName }
      : null;
  const kept = data ? data.filters.filter((f) => keepOff || !f.off) : [];
  const offCount = data?.filters.filter((f) => f.off).length ?? 0;
  const ready = !!target && !!data && (kept.length > 0 || (preamp && !!data.preampDb));

  const load = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setText(await file.text());
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDrag(false);
    void load(e.dataTransfer.files?.[0]);
  };

  const apply = () => {
    if (locked) {
      onLocked?.();
      return;
    }
    if (!target || !data) return;
    const result = importEq(config, data, target, { replace: replace && (!!block || existing >= 0), keepOff, preamp, base });
    if (!result) return;
    applyStructural(result.config);
    onDone?.(result);
    onClose();
  };

  return (
    <div className="pl-backdrop rew-backdrop" data-ui onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={root}
        tabIndex={-1}
        className="pl-dialog panel rew-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("Importa EQ")}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <h2>
          {t("Importa EQ")}
          {block && <span className="rew-where"> · {block.where}</span>}
        </h2>
        <p>{t("Il file di filtri salvato da REW (YAML di CamillaDSP o testo \"filter settings\"): sceglilo, trascinalo qui o incolla il testo.")}</p>

        <div className="rew-drop" data-over={drag} onDragOver={(e) => (e.preventDefault(), setDrag(true))} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
          <label className="ghost-button rew-file">
            {t("Scegli file…")}
            <input type="file" accept=".yml,.yaml,.txt,text/plain" onChange={(e) => void load(e.currentTarget.files?.[0])} hidden />
          </label>
          <span className="rew-file-name">{fileName ?? t("oppure trascina qui il file")}</span>
        </div>
        <textarea
          className="rew-text"
          rows={fileName ? 3 : 6}
          spellCheck={false}
          placeholder={"filters:\n  filter_1:\n    type: Biquad\n…\n\nFilter 1: ON PK Fc 100 Hz Gain -3.0 dB Q 2.00"}
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setFileName(null);
          }}
          aria-label={t("Testo del file di REW")}
        />

        {data && (
          <>
            <div className="rew-summary">
              {preview && preview.names.length > 0 && <MiniCurve config={preview.config} names={preview.names} width={220} height={56} />}
              <div>
                <strong>{t("{n} filtri", { n: String(data.filters.length) })}</strong>
                <span>
                  {data.format === "yaml" ? t("YAML di CamillaDSP") : t("Testo di REW")}
                  {data.channels && data.channels.length > 0 ? ` · ${t("nel file: {list}", { list: data.channels.map(label).join(", ") })}` : ""}
                </span>
              </div>
            </div>
            {data.filters.length > 0 && (
              <ol className="rew-list">
                {data.filters.map((f, i) => {
                  const node = nodeFromFilter(f.source, { type: f.type, description: null, parameters: f.parameters } as unknown as Filter);
                  return (
                    <li key={i} data-off={f.off}>
                      <span>{node ? subtypeLabel(node.subtype) : String(f.parameters.type)}</span>
                      <span>{node ? formatFreq(node.freq) : ""}</span>
                      <span>{node?.gain != null ? formatSignedDb(node.gain) : ""}</span>
                      <span>{node ? formatWidth(node) : ""}</span>
                      {f.off && <em>OFF</em>}
                    </li>
                  );
                })}
              </ol>
            )}
            {data.skipped.length > 0 && (
              <div className="rew-skipped" role="note">
                <strong>{t("Non importati ({n}):", { n: String(data.skipped.length) })}</strong>
                <ul>
                  {data.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {!block && (
              <fieldset className="rew-target">
                <legend>{t("Uscite")}</legend>
                <ChannelPicker count={count} labels={label} value={outputs} onChange={(v) => {
                    setTouched(true);
                    setOutputs(v ?? []);
                  }} allowAll={false} />
                <label className="eq-field">
                  <span>{t("Nome dell'entità")}</span>
                  <input className="eq-input pl-dialog-input" value={entityName} onChange={(e) => setName(e.currentTarget.value)} />
                </label>
                <p>{existing >= 0 ? t("Esiste già un'entità con questo nome su queste uscite: i filtri vanno lì.") : t("Si crea una nuova entità in fondo alla pipeline.")}</p>
              </fieldset>
            )}

            <div className="rew-options">
              {(block || existing >= 0) && (
                <>
                  <label className="pl-check">
                    <input type="radio" name="rew-mode" checked={!replace} onChange={() => setReplace(false)} />
                    {t("Aggiungi ai filtri che ci sono")}
                  </label>
                  <label className="pl-check">
                    <input type="radio" name="rew-mode" checked={replace} onChange={() => setReplace(true)} />
                    {t("Sostituisci i filtri EQ che ci sono")}
                  </label>
                </>
              )}
              {offCount > 0 && (
                <label className="pl-check">
                  <input type="checkbox" checked={keepOff} onChange={(e) => setKeepOff(e.currentTarget.checked)} />
                  {t("Importa in bypass i {n} filtri spenti in REW", { n: String(offCount) })}
                </label>
              )}
              {data.preampDb !== null && data.preampDb !== 0 && (
                <label className="pl-check">
                  <input type="checkbox" checked={preamp} onChange={(e) => setPreamp(e.currentTarget.checked)} />
                  {t("Importa il preamp ({db}) come guadagno", { db: formatSignedDb(data.preampDb) })}
                </label>
              )}
            </div>
          </>
        )}

        <div className="pl-dialog-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            {t("Annulla")}
          </button>
          <button type="button" className="ghost-button dev-apply" disabled={!ready} onClick={apply}>
            {t("Importa")}
          </button>
        </div>
      </div>
    </div>
  );
}
