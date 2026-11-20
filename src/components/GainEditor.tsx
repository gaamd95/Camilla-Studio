import { NumberField } from "./NumberField.tsx";
import type { FilterParameters } from "../eq/nodes.ts";
import { beginGesture, commitParameters, endGesture, previewParameters } from "../state/eq.ts";
import type { GainParameters } from "../types/camilla.ts";
import "../views/pipeline.css";
import { t } from "../i18n/index.ts";

const asParams = (p: object) => p as unknown as FilterParameters;

/** Editor di un filtro Gain (condiviso tra Pipeline e Canali). */
export function GainEditor({ name, parameters }: { name: string; parameters: GainParameters }) {
  const scale = parameters.scale ?? "dB";
  const send = (patch: Partial<GainParameters>) => commitParameters(name, asParams({ ...parameters, ...patch }));
  const slide = (value: number) => {
    beginGesture();
    previewParameters(name, asParams({ ...parameters, gain: value }));
  };
  return (
    <div className="pl-editor">
      <label className="eq-field pl-slider">
        <span>{t("Guadagno")} {scale === "dB" ? "(dB)" : t("(lineare)")}</span>
        {scale === "dB" ? (
          <input
            type="range"
            min={-60}
            max={20}
            step={0.1}
            value={Math.min(20, Math.max(-60, parameters.gain))}
            onChange={(e) => slide(Number(e.currentTarget.value))}
            onPointerUp={endGesture}
            onKeyUp={endGesture}
            onBlur={endGesture}
          />
        ) : null}
      </label>
      <NumberField
        label={t("Valore")}
        value={parameters.gain}
        step={scale === "dB" ? 0.1 : 0.01}
        unit={scale === "dB" ? "dB" : ""}
        onCommit={(gain) => send({ gain })}
        onLive={slide}
        onLiveEnd={endGesture}
      />
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.inverted === true}
          onChange={(e) => send({ inverted: e.currentTarget.checked })}
        />
        {t("Inverti fase")}
      </label>
      <label className="pl-check">
        <input
          type="checkbox"
          checked={parameters.mute === true}
          onChange={(e) => send({ mute: e.currentTarget.checked })}
        />
        Mute
      </label>
      <label className="eq-field">
        <span>{t("Scala")}</span>
        <select
          className="eq-input"
          value={scale}
          onChange={(e) => send({ scale: e.currentTarget.value as "dB" | "linear" })}
        >
          <option value="dB">dB</option>
          <option value="linear">{t("lineare")}</option>
        </select>
      </label>
    </div>
  );
}
