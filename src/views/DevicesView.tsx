import { useEffect, useMemo, useState } from "react";
import {
  FALLBACK_TYPES,
  GENERAL_FIELDS,
  RATE_FIELDS,
  RESAMPLER_NONE,
  SAMPLE_FORMATS,
  RESAMPLER_TYPES,
  changeDeviceType,
  changeResamplerType,
  changeSincProfile,
  errorCount,
  fieldsForDevice,
  getPath,
  hasDeviceList,
  parseDeviceList,
  parseFieldInput,
  parseSupportedTypes,
  resamplerFields,
  setPath,
  sincProfileOf,
  supportsLabels,
  typeLabel,
  validateDraft,
} from "../devices/model.ts";
import type { DeviceSide, FieldDef, Section } from "../devices/model.ts";
import { fromDraft } from "../devices/model.ts";
import { fitPipelineToDevices, summarizeFit } from "../pipeline/edit.ts";
import { locale, t } from "../i18n/index.ts";
import { camilla } from "../state/client.ts";
import { askConfirm } from "../state/dialogs.ts";
import { applyDraft, discardDraft, editDraft, effectiveDraft, isDirty, useDevicesDraft } from "../state/devicesDraft.ts";
import { applyStructural, useEq } from "../state/eq.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig } from "../types/camilla.ts";
import { systemApi } from "../api/system.ts";
import { DevicesOffline } from "./DevicesOffline.tsx";
import "./devices.css";

type Choice = { value: string; label: string };

// ---------- Campi ----------

interface FieldProps {
  field: FieldDef;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
  /** Voci per i campi `device`. */
  devices?: Choice[];
}

const DEFAULT_LABEL = "Predefinito";

function TextInput({ field, value, onChange }: Pick<FieldProps, "field" | "value" | "onChange">) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setText(null), [value]);
  const shown = text ?? (value === null || value === undefined ? "" : String(value));
  const commit = () => {
    if (text === null) return;
    const parsed = parseFieldInput(field, text);
    if (!parsed.ok) {
      setProblem(parsed.error);
      return;
    }
    setProblem(null);
    setText(null);
    if (parsed.value !== (value ?? null)) onChange(parsed.value);
  };
  return (
    <>
      <input
        className="eq-input dev-input"
        inputMode={field.kind === "text" ? "text" : "decimal"}
        value={shown}
        placeholder={field.defaultText ? t(field.defaultText) : ""}
        aria-invalid={problem !== null}
        onChange={(e) => {
          setText(e.currentTarget.value);
          setProblem(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            setText(null);
            setProblem(null);
          }
        }}
      />
      {problem && <span className="dev-error">{problem}</span>}
    </>
  );
}

function Field({ field, value, error, onChange, devices }: FieldProps) {
  const empty = value === null || value === undefined || value === "";
  let control: React.ReactNode;
  if (field.kind === "boolean") {
    const current = value === true ? "true" : value === false ? "false" : "";
    control = (
      <select
        className="eq-input dev-input"
        value={current}
        onChange={(e) => onChange(e.currentTarget.value === "" ? null : e.currentTarget.value === "true")}
      >
        <option value="">{`${t(DEFAULT_LABEL)}${field.defaultText ? ` (${t(field.defaultText)})` : ""}`}</option>
        <option value="true">{t("Sì")}</option>
        <option value="false">{t("No")}</option>
      </select>
    );
  } else if (field.kind === "select" || field.kind === "format") {
    const options: Choice[] =
      field.kind === "format"
        ? SAMPLE_FORMATS.map((f) => ({ value: f, label: f }))
        : [...(field.options ?? [])];
    const known = options.some((o) => o.value === value);
    control = (
      <select
        className="eq-input dev-input"
        value={empty ? "" : String(value)}
        onChange={(e) => onChange(e.currentTarget.value === "" ? null : e.currentTarget.value)}
      >
        {(!field.required || empty) && (
          <option value="">{`${t(DEFAULT_LABEL)}${field.defaultText ? ` (${t(field.defaultText)})` : ""}`}</option>
        )}
        {!empty && !known && <option value={String(value)}>{String(value)}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {t(o.label)}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === "device") {
    const list = devices ?? [];
    const known = list.some((d) => d.value === value);
    control = (
      <div className="dev-device">
        <select
          className="eq-input dev-input"
          value={empty ? "" : known ? String(value) : "__custom"}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (v === "__custom") return;
            onChange(v === "" ? null : v);
          }}
          aria-label={t("{campo}: dispositivi trovati", { campo: t(field.label) })}
        >
          <option value="">{`${t(DEFAULT_LABEL)}${field.defaultText ? ` (${t(field.defaultText)})` : ""}`}</option>
          {list.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
          {!empty && !known && <option value="__custom">{t("Nome scritto a mano")}</option>}
        </select>
        <TextInput field={{ ...field, kind: "text", defaultText: t("oppure scrivi il nome") }} value={value} onChange={onChange} />
      </div>
    );
  } else {
    control = (
      <div className="dev-with-unit">
        <TextInput field={field} value={value} onChange={onChange} />
        {field.unit && <small className="dev-unit">{t(field.unit)}</small>}
      </div>
    );
  }
  return (
    <div className="dev-field" data-invalid={error ? "true" : undefined} data-default={empty ? "true" : undefined}>
      <span className="dev-label">
        {t(field.label)}
        {field.required && <i title={t("obbligatorio")}> *</i>}
      </span>
      {control}
      {error && <span className="dev-error">{error}</span>}
      <small className="dev-help">
        {t(field.help)}
        {empty && !field.required && field.kind !== "boolean" && field.kind !== "select" && field.kind !== "format" && (
          <em> {t("Vuoto = predefinito di CamillaDSP")}{field.defaultText ? ` (${t(field.defaultText)})` : ""}.</em>
        )}
      </small>
    </div>
  );
}

// ---------- Etichette ----------

function LabelsEditor({
  channels,
  labels,
  onChange,
  error,
}: {
  channels: number;
  labels: unknown;
  onChange: (labels: Array<string | null> | null) => void;
  error?: string;
}) {
  const current = Array.isArray(labels) ? (labels as Array<string | null>) : [];
  const count = Number.isInteger(channels) && channels > 0 ? Math.min(channels, 64) : 0;
  if (count === 0) return null;
  return (
    <div className="dev-field dev-wide">
      <span className="dev-label">{t("Etichette dei canali")}</span>
      <div className="dev-labels">
        {Array.from({ length: count }, (_, i) => (
          <LabelInput
            key={i}
            index={i}
            value={current[i] ?? ""}
            onCommit={(text) => {
              const next = Array.from({ length: count }, (_, j) => (j === i ? (text.trim() === "" ? null : text.trim()) : (current[j] ?? null)));
              onChange(next.every((l) => l === null) ? null : next);
            }}
          />
        ))}
      </div>
      {error && <span className="dev-error">{error}</span>}
      <small className="dev-help">{t("Nomi mostrati al posto di «Canale N». Vuoto = nessuna etichetta.")}</small>
    </div>
  );
}

function LabelInput({ index, value, onCommit }: { index: number; value: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText(null), [value]);
  return (
    <label className="dev-label-cell">
      <span>{index + 1}</span>
      <input
        className="eq-input"
        value={text ?? value}
        placeholder={t("Canale {n}", { n: index + 1 })}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={() => {
          if (text !== null && text !== value) onCommit(text);
          setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") setText(null);
        }}
      />
    </label>
  );
}

// ---------- Schede ----------

function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="panel dev-card">
      <header className="panel-head">
        <h2>{title}</h2>
        {sub && <span className="panel-sub">{sub}</span>}
      </header>
      {children}
    </section>
  );
}

function useDeviceLists(side: DeviceSide, type: string, connected: boolean) {
  const [list, setList] = useState<Choice[]>([]);
  useEffect(() => {
    let cancelled = false;
    setList([]);
    if (!connected || !hasDeviceList(type)) return;
    const command = side === "capture" ? "GetAvailableCaptureDevices" : "GetAvailablePlaybackDevices";
    camilla.request<unknown>({ [command]: type }).then(
      (value) => {
        const parsed = parseDeviceList(value);
        if (!cancelled) setList(parsed);
        // lo si ricorda nel server: serve a proporre i nomi quando CamillaDSP sarà spento
        if (parsed.length > 0) void systemApi.cacheDevices(side, type, parsed).catch(() => undefined);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [side, type, connected]);
  return list;
}

function DeviceCard({
  side,
  device,
  config,
  errors,
  types,
  connected,
}: {
  side: DeviceSide;
  device: Section;
  config: CamillaConfig | null;
  errors: Record<string, string>;
  types: string[];
  connected: boolean;
}) {
  const type = String(device.type ?? "");
  const devices = useDeviceLists(side, type, connected);
  const fields = fieldsForDevice(side, device);
  const edit = (change: (d: Section) => Section) =>
    editDraft(config, (draft) => ({ ...draft, [side]: change(draft[side] as Section) }) as typeof draft);
  const typeOptions = types.includes(type) || type === "" ? types : [type, ...types];
  const title = side === "capture" ? t("Cattura") : t("Riproduzione");
  return (
    <Card title={title} sub={side === "capture" ? t("da dove entra l'audio") : t("dove esce l'audio")}>
      <div className="dev-grid">
        <div className="dev-field">
          <span className="dev-label">{t("Tipo")}</span>
          <select
            className="eq-input dev-input"
            value={type}
            onChange={(e) => {
              const next = e.currentTarget.value;
              if (next !== type) edit((d) => changeDeviceType(side, d, next));
            }}
          >
            {typeOptions.map((tp) => (
              <option key={tp} value={tp}>
                {t(typeLabel(tp))}
              </option>
            ))}
          </select>
          <small className="dev-help">{t("Sistema audio o sorgente usati da questo lato. L'elenco viene da CamillaDSP.")}</small>
        </div>
        {fields.map((field) => (
          <Field
            key={`${type}.${field.key}`}
            field={field}
            value={getPath(device, field.key)}
            error={errors[`${side}.${field.key}`]}
            devices={field.kind === "device" ? devices : undefined}
            onChange={(value) => edit((d) => setPath(d, field.key, value))}
          />
        ))}
        {supportsLabels(type, side) && typeof device.channels === "number" && (
          <LabelsEditor
            channels={device.channels}
            labels={device.labels}
            error={errors[`${side}.labels`]}
            onChange={(labels) => edit((d) => ({ ...d, labels }))}
          />
        )}
      </div>
    </Card>
  );
}

function Live({ label, value, unit, digits = 0 }: { label: string; value: number | null; unit?: string; digits?: number }) {
  return (
    <div className="dev-live">
      <span>{label}</span>
      <b>
        {value === null ? "—" : value.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })}
        {value !== null && unit ? ` ${t(unit)}` : ""}
      </b>
    </div>
  );
}

// ---------- Pagina ----------

/** Quanto deve durare la connessione prima di lasciare la pagina offline (ms). */
const STABLE_CONNECTION_MS = 1500;

/**
 * true solo se la connessione è aperta da almeno `ms`; false subito appena cade.
 * Un CamillaDSP che non parte apre il websocket per un attimo prima di chiudersi: senza
 * questo la pagina offline verrebbe ricreata a ogni tentativo, perdendo cursore e testo scritto.
 */
function useStableConnected(connected: boolean, ms = STABLE_CONNECTION_MS): boolean {
  const [stable, setStable] = useState(connected);
  useEffect(() => {
    if (!connected) {
      setStable(false);
      return;
    }
    const timer = window.setTimeout(() => setStable(true), ms);
    return () => window.clearTimeout(timer);
  }, [connected, ms]);
  return connected && stable;
}

export function DevicesView() {
  const config = useStudio((s) => s.config);
  const connected = useStudio((s) => s.connection === "open");
  const stableConnected = useStableConnected(connected);
  const captureRate = useStudio((s) => s.captureRate);
  const rateAdjust = useStudio((s) => s.rateAdjust);
  const bufferLevel = useStudio((s) => s.bufferLevel);
  const stored = useDevicesDraft((s) => s.draft);
  const error = useDevicesDraft((s) => s.error);
  const busy = useDevicesDraft((s) => s.busy);
  const applyError = useEq((s) => s.error);
  const [types, setTypes] = useState<Record<DeviceSide, string[]>>(FALLBACK_TYPES);
  const [typesLive, setTypesLive] = useState(false);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    camilla.request<unknown>("GetSupportedDeviceTypes").then(
      (value) => {
        const parsed = parseSupportedTypes(value);
        if (!cancelled && parsed) {
          setTypes(parsed);
          setTypesLive(true);
        }
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [connected]);

  const draft = effectiveDraft(config, stored);
  const dirty = isDirty(config, stored);
  const errors = useMemo(() => (draft ? validateDraft(draft) : {}), [draft]);

  if (!stableConnected) return <DevicesOffline />;

  if (!config || !draft) {
    return (
      <div className="devices-view">
        <p className="panel-note">{connected ? t("Lettura della configurazione…") : t("Non connesso a CamillaDSP: i dispositivi non sono disponibili.")}</p>
      </div>
    );
  }

  const section = draft as unknown as Section;
  const setGeneral = (key: string, value: unknown) => editDraft(config, (d) => setPath(d as unknown as Section, key, value) as unknown as typeof d);
  const resampler = (draft.resampler ?? null) as Section | null;
  const resamplerType = typeof resampler?.type === "string" ? resampler.type : RESAMPLER_NONE;
  const sinc = resamplerType === "AsyncSinc";

  const apply = async () => {
    await applyDraft(config, {
      validate: (next) => camilla.request({ ValidateConfigJson: JSON.stringify(next) }),
      apply: applyStructural,
    });
  };

  const ask = async () => {
    if (errorCount(errors) > 0 || !dirty) return;
    // cosa cambia anche nella pipeline (mixer adattati, passi o collegamenti tolti)
    const changes: string[] = [];
    if (config && stored) {
      const summary = summarizeFit(config, fitPipelineToDevices(fromDraft(config, stored)));
      for (const m of summary.mixers) {
        changes.push(
          m.from
            ? t("Mixer «{name}»: {fin}→{fout} diventa {tin}→{tout}.", { name: m.name, fin: m.from.in, fout: m.from.out, tin: m.to.in, tout: m.to.out })
            : t("Nuovo mixer «{name}» {tin}→{tout}.", { name: m.name, tin: m.to.in, tout: m.to.out }),
        );
      }
      if (summary.linksRemoved > 0) changes.push(t("Tolti {n} collegamenti del mixer su canali che non esistono più.", { n: summary.linksRemoved }));
      if (summary.stepsChanged > 0) changes.push(t("Tolti o ridotti {n} passi della pipeline su canali che non esistono più.", { n: summary.stepsChanged }));
    }
    const ok = await askConfirm({
      title: t("Applicare i dispositivi?"),
      body: [t("L'audio si interromperà per qualche secondo mentre CamillaDSP riapre i dispositivi."), ...changes].join("\n"),
      confirmLabel: t("Applica dispositivi"),
      danger: true,
    });
    if (ok) await apply();
  };

  return (
    <div className="devices-view">
      <div className="dev-bar" data-dirty={dirty ? "true" : undefined}>
        <div className="dev-bar-text">
          {dirty ? (
            <span className="dev-pill" role="status">
              {t("Modifiche ai dispositivi non applicate")}
            </span>
          ) : (
            <span className="dev-clean">{t("Nessuna modifica in sospeso")}</span>
          )}
          <small>
            {t("Le modifiche restano una bozza finché non premi «Applica dispositivi». Per tenerle dopo un riavvio salva la config dalla pagina Config.")}
          </small>
        </div>
        <div className="dev-bar-actions">
          <button type="button" className="ghost-button" disabled={!dirty || busy} onClick={discardDraft}>
            {t("Annulla modifiche")}
          </button>
          <button
            type="button"
            className="ghost-button dev-apply"
            disabled={!dirty || busy || !connected || errorCount(errors) > 0}
            onClick={() => void ask()}
            title={errorCount(errors) > 0 ? t("Correggi prima i campi segnalati") : undefined}
          >
            {busy ? t("Verifica…") : t("Applica dispositivi")}
          </button>
        </div>
      </div>
      {(error || applyError) && (
        <p className="dev-banner" role="alert">
          {error ?? applyError}
        </p>
      )}
      {!typesLive && connected && <p className="panel-note">{t("Elenco dei tipi non letto da CamillaDSP: uso quello predefinito.")}</p>}

      <div className="dev-columns">
        <Card title={t("Generali")} sub={t("elaborazione e volume")}>
          <div className="dev-grid">
            {GENERAL_FIELDS.map((f) => (
              <Field key={f.key} field={f} value={getPath(section, f.key)} error={errors[f.key]} onChange={(v) => setGeneral(f.key, v)} />
            ))}
          </div>
        </Card>

        <DeviceCard side="capture" device={draft.capture as Section} config={config} errors={errors} types={types.capture} connected={connected} />
        <DeviceCard side="playback" device={draft.playback as Section} config={config} errors={errors} types={types.playback} connected={connected} />

        <Card title={t("Resampler e rate adjust")} sub={t("conversione di frequenza e sincronizzazione")}>
          <div className="dev-lives" aria-label={t("Valori dal vivo")}>
            <Live label={t("Frequenza di cattura misurata")} value={captureRate} unit="Hz" />
            <Live label={t("Rate adjust")} value={rateAdjust} digits={5} />
            <Live label={t("Livello del buffer")} value={bufferLevel} unit="campioni" />
          </div>
          <div className="dev-grid">
            <div className="dev-field" data-invalid={errors["resampler.type"] ? "true" : undefined}>
              <span className="dev-label">{t("Resampler")}</span>
              <select
                className="eq-input dev-input"
                value={resamplerType}
                onChange={(e) =>
                  editDraft(config, (d) => ({ ...d, resampler: changeResamplerType(e.currentTarget.value) as typeof d.resampler }))
                }
              >
                {RESAMPLER_TYPES.map((rt) => (
                  <option key={rt.value} value={rt.value}>
                    {t(rt.label)}
                  </option>
                ))}
              </select>
              {errors["resampler.type"] && <span className="dev-error">{errors["resampler.type"]}</span>}
              <small className="dev-help">{t("Serve se cattura e riproduzione hanno frequenze diverse o con la regolazione della velocità.")}</small>
            </div>
            {resampler &&
              resamplerFields(resampler).map((f) => (
                <Field
                  key={`${resamplerType}.${f.key}`}
                  field={f}
                  value={f.key === "profile" && sinc ? sincProfileOf(resampler) : getPath(resampler, f.key)}
                  error={errors[`resampler.${f.key}`]}
                  onChange={(v) =>
                    editDraft(config, (d) => ({
                      ...d,
                      resampler: (f.key === "profile" && sinc && typeof v === "string"
                        ? changeSincProfile((d.resampler ?? {}) as Section, v)
                        : setPath((d.resampler ?? {}) as Section, f.key, v)) as typeof d.resampler,
                    }))
                  }
                />
              ))}
            {RATE_FIELDS.map((f) => (
              <Field key={f.key} field={f} value={getPath(section, f.key)} error={errors[f.key]} onChange={(v) => setGeneral(f.key, v)} />
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
