import { NumberField } from "./NumberField.tsx";
import type { FilterParameters } from "../eq/nodes.ts";
import { beginGesture, commitParameters, endGesture, previewParameters } from "../state/eq.ts";
import type { DelayParameters } from "../types/camilla.ts";
import "../views/pipeline.css";
import { t } from "../i18n/index.ts";

const asParams = (p: object) => p as unknown as FilterParameters;

/** Editor di un filtro Delay (condiviso tra Pipeline e Canali). */
export function DelayEditor({ name, parameters }: { name: string; parameters: DelayParameters }) {
  const send = (patch: Partial<DelayParameters>) => commitParameters(name, asParams({ ...parameters, ...patch }));
  return (
    <div className="pl-editor">
      <NumberField label={t("Ritardo")} value={parameters.delay} min={0} step={0.01} onCommit={(delay) => send({ delay })}
        onLive={(delay) => {
          beginGesture();
          previewParameters(name, asParams({ ...parameters, delay }));
        }}
        onLiveEnd={endGesture}
      />
      <label className="eq-field">
        <span>{t("Unità")}</span>
        <select
          className="eq-input"
          value={parameters.unit ?? "ms"}
          onChange={(e) => send({ unit: e.currentTarget.value as DelayParameters["unit"] })}
        >
          <option value="ms">ms</option>
          <option value="mm">mm</option>
          <option value="samples">{t("campioni")}</option>
          <option value="us">µs</option>
        </select>
      </label>
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.subsample === true}
          onChange={(e) => send({ subsample: e.currentTarget.checked })}
        />
        Subsample
      </label>
    </div>
  );
}
