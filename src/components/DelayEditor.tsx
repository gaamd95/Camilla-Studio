import { NumberField } from "./NumberField.tsx";
import type { FilterParameters } from "../eq/nodes.ts";
import { commitParameters } from "../state/eq.ts";
import type { DelayParameters } from "../types/camilla.ts";
import "../views/pipeline.css";

const asParams = (p: object) => p as unknown as FilterParameters;

/** Editor di un filtro Delay (condiviso tra Pipeline e Canali). */
export function DelayEditor({ name, parameters }: { name: string; parameters: DelayParameters }) {
  const send = (patch: Partial<DelayParameters>) => commitParameters(name, asParams({ ...parameters, ...patch }));
  return (
    <div className="pl-editor">
      <NumberField label="Ritardo" value={parameters.delay} min={0} step={0.01} onCommit={(delay) => send({ delay })} />
      <label className="eq-field">
        <span>Unità</span>
        <select
          className="eq-input"
          value={parameters.unit ?? "ms"}
          onChange={(e) => send({ unit: e.currentTarget.value as DelayParameters["unit"] })}
        >
          <option value="ms">ms</option>
          <option value="mm">mm</option>
          <option value="samples">campioni</option>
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
