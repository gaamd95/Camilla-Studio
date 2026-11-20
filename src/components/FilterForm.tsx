import { useEffect, useState } from "react";
import { setFilterParameters } from "../eq/edit.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import { defaultsForSubtype, fieldsFor, subtypeChoices } from "../filters/catalog.ts";
import type { AltFieldDef, FieldDef, FormField, Params } from "../filters/catalog.ts";
import { setProcessorParameters } from "../pipeline/edit.ts";
import { applyStructural, beginGesture, commitParameters, endGesture, previewParameters } from "../state/eq.ts";
import { useStudio } from "../state/store.ts";
import type { DelayParameters, GainParameters } from "../types/camilla.ts";
import { DelayEditor } from "./DelayEditor.tsx";
import { GainEditor } from "./GainEditor.tsx";
import { NumberField } from "./NumberField.tsx";
import { t } from "../i18n/index.ts";

/** I tipi che CamillaDSP aggiorna al volo senza ricostruire la pipeline. */
const LIVE_TYPES = new Set(["Biquad", "BiquadCombo", "Gain", "Delay"]);

export interface FilterFormProps {
  name: string;
  kind: "filter" | "processor";
  type: string;
  parameters: Params;
}

function useApply(name: string, kind: "filter" | "processor", type: string) {
  return (parameters: Params) => {
    if (kind === "filter" && LIVE_TYPES.has(type)) {
      commitParameters(name, parameters as FilterParameters);
      return;
    }
    const config = useStudio.getState().config;
    if (!config) return;
    applyStructural(
      kind === "filter"
        ? setFilterParameters(config, name, parameters as FilterParameters)
        : setProcessorParameters(config, name, parameters),
    );
  };
}

const parseNumbers = (text: string): number[] | null => {
  const parts = text
    .split(/[\s,;]+/)
    .filter((t) => t !== "")
    .map((t) => Number(t.replace(",", ".")));
  return parts.every((n) => Number.isFinite(n)) ? parts : null;
};

function TextField({ label, value, hint, onCommit }: { label: string; value: string; hint?: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="eq-field fm-wide" title={hint ? t(hint) : undefined}>
      <span>{label}</span>
      <input
        className="eq-input"
        value={draft ?? value}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") setDraft(null);
        }}
      />
      {hint && <small className="fm-hint">{t(hint)}</small>}
    </label>
  );
}

function Optional({
  field,
  active,
  onToggle,
  children,
}: {
  field: FieldDef;
  active: boolean;
  onToggle: (on: boolean) => void;
  children: React.ReactNode;
}) {
  if (!field.optional) return <>{children}</>;
  return (
    <div className="fm-optional">
      <label className="pl-check" title={t("Se disattivato vale il predefinito di CamillaDSP")}>
        <input type="checkbox" checked={active} onChange={(e) => onToggle(e.currentTarget.checked)} />
        <span>{t(field.label)}</span>
      </label>
      {active && children}
    </div>
  );
}

/** Rotella su un campo: anteprima dal vivo (solo per i tipi aggiornati al volo) e chiusura. */
interface Live {
  live?: (patch: Params) => void;
  liveEnd?: () => void;
}

function FieldRow({ field, parameters, set, live, liveEnd }: { field: FieldDef; parameters: Params; set: (patch: Params) => void } & Live) {
  const raw = parameters[field.key];
  const present = raw !== undefined && raw !== null;
  const toggle = (on: boolean) => set({ [field.key]: on ? (field.fallback ?? (field.kind === "bool" ? true : 0)) : null });
  switch (field.kind) {
    case "number":
    case "integer":
      return (
        <Optional field={field} active={present} onToggle={toggle}>
          <NumberField
            label={field.optional ? "" : t(field.label)}
            value={typeof raw === "number" ? raw : 0}
            min={field.min}
            max={field.max}
            step={field.step}
            unit={field.unit}
            onCommit={(v) => set({ [field.key]: field.kind === "integer" ? Math.round(v) : v })}
            onLive={live ? (v) => live({ [field.key]: field.kind === "integer" ? Math.round(v) : v }) : undefined}
            onLiveEnd={liveEnd}
          />
        </Optional>
      );
    case "select":
      return (
        <Optional field={field} active={present} onToggle={(on) => set({ [field.key]: on ? field.options![0].value : null })}>
          <label className="eq-field">
            {!field.optional && <span>{t(field.label)}</span>}
            <select className="eq-input" value={String(raw ?? field.options![0].value)} onChange={(e) => set({ [field.key]: e.currentTarget.value })}>
              {field.options!.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.label)}
                </option>
              ))}
            </select>
          </label>
        </Optional>
      );
    case "bool":
      return (
        <label className="pl-check">
          <input type="checkbox" checked={raw === true} onChange={(e) => set({ [field.key]: e.currentTarget.checked })} />
          <span>{t(field.label)}</span>
        </label>
      );
    case "text":
      return <TextField label={t(field.label)} value={typeof raw === "string" ? raw : ""} hint={field.hint} onCommit={(v) => set({ [field.key]: v })} />;
    case "numbers": {
      const text = Array.isArray(raw) ? raw.join(", ") : "";
      return (
        <Optional field={field} active={present} onToggle={toggle}>
          <TextField
            label={field.optional ? "" : t(field.label)}
            value={text}
            hint={field.hint}
            onCommit={(v) => {
              const parsed = parseNumbers(v);
              if (parsed) set({ [field.key]: parsed });
            }}
          />
        </Optional>
      );
    }
  }
}

function AltRow({ field, parameters, replace, live, liveEnd }: { field: AltFieldDef; parameters: Params; replace: (next: Params) => void } & Live) {
  const current = field.choices.find((c) => typeof parameters[c.key] === "number") ?? field.choices[0];
  const value = typeof parameters[current.key] === "number" ? (parameters[current.key] as number) : current.fallback;
  const without = (): Params => {
    const next = { ...parameters };
    for (const c of field.choices) delete next[c.key];
    return next;
  };
  return (
    <>
      {field.choices.length > 1 && (
        <label className="eq-field">
          <span>{t("Larghezza come")}</span>
          <select
            className="eq-input"
            value={current.key}
            onChange={(e) => {
              const c = field.choices.find((k) => k.key === e.currentTarget.value)!;
              replace({ ...without(), [c.key]: c.fallback });
            }}
          >
            {field.choices.map((c) => (
              <option key={c.key} value={c.key}>
                {t(c.label)}
              </option>
            ))}
          </select>
        </label>
      )}
      <NumberField
        label={field.choices.length > 1 ? t(current.label) : "Q"}
        value={value}
        min={current.min}
        max={current.max}
        step={current.step}
        unit={current.unit}
        onCommit={(v) => replace({ ...without(), [current.key]: v })}
        onLive={live ? (v) => live({ [current.key]: v }) : undefined}
        onLiveEnd={liveEnd}
      />
    </>
  );
}

/** Form generico di un filtro o processor, guidato dal catalogo dei tipi. Le modifiche partono subito. */
export function FilterForm({ name, kind, type, parameters }: FilterFormProps) {
  const apply = useApply(name, kind, type);

  if (kind === "filter" && type === "Gain") return <GainEditor name={name} parameters={parameters as unknown as GainParameters} />;
  if (kind === "filter" && type === "Delay") return <DelayEditor name={name} parameters={parameters as unknown as DelayParameters} />;

  const choices = kind === "filter" ? subtypeChoices(type) : null;
  const fields: FormField[] = fieldsFor(type, parameters);
  const set = (patch: Params) => apply({ ...parameters, ...patch });
  // rotella: i tipi aggiornati al volo da CamillaDSP si sentono a ogni scatto (un solo Annulla alla
  // fine); gli altri si applicano quando la rotella si ferma (vedi NumberField)
  const isLive = kind === "filter" && LIVE_TYPES.has(type);
  const fresh = (): Params => (useStudio.getState().config?.filters?.[name]?.parameters as unknown as Params | undefined) ?? parameters;
  const live = isLive
    ? (patch: Params) => {
        beginGesture();
        previewParameters(name, { ...fresh(), ...patch } as FilterParameters);
      }
    : undefined;
  const liveEnd = isLive ? endGesture : undefined;

  return (
    <div className="pl-editor fm-form">
      {choices && (
        <label className="eq-field">
          <span>{t("Tipo")}</span>
          <select
            className="eq-input"
            value={String(parameters.type ?? "")}
            onChange={(e) => apply(defaultsForSubtype(type, e.currentTarget.value, parameters))}
          >
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields.map((field, i) =>
        "kind" in field && field.kind === "alt" ? (
          <AltRow key={`alt${i}`} field={field} parameters={parameters} replace={apply} live={live} liveEnd={liveEnd} />
        ) : (
          <FieldRow key={(field as FieldDef).key} field={field as FieldDef} parameters={parameters} set={set} live={live} liveEnd={liveEnd} />
        ),
      )}
      {fields.length === 0 && !choices && <p className="fm-hint">{t("Questo blocco non ha parametri.")}</p>}
    </div>
  );
}
