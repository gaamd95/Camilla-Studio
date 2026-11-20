// Camilla Studio - finestra di un'entità dal grafo (issue #10): nome, canali, bypass, elimina.
// Lavora sulla config (lo step Filter dell'entità); il grafo si ricostruisce da solo.

import { useState } from "react";
import { ChannelPicker, Dialog } from "../components/PageDialog.tsx";
import { channelCounts } from "../eq/chain.ts";
import { t } from "../i18n/index.ts";
import { setStepName, stepName } from "../pipeline/entities.ts";
import { deleteStep, setStepBypass, setStepChannels } from "../pipeline/edit.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import type { CamillaConfig, FilterStep } from "../types/camilla.ts";

export interface EntityDialogProps {
  config: CamillaConfig;
  /** Indice dello step Filter dell'entità nella config. */
  step: number;
  onClose: () => void;
}

/** Applica nome, canali e bypass in una sola modifica (un solo Annulla). */
export function applyEntityEdits(
  config: CamillaConfig,
  step: number,
  edits: { name: string; channels: number[] | null; bypassed: boolean },
): CamillaConfig {
  let next = setStepName(config, step, edits.name);
  next = setStepChannels(next, step, edits.channels);
  return setStepBypass(next, step, edits.bypassed);
}

export function EntityDialog({ config, step, onClose }: EntityDialogProps) {
  const fs = config.pipeline?.[step] as FilterStep | undefined;
  const playback = useChannelLabels("playback");
  const capture = useChannelLabels("capture");
  const [name, setName] = useState(stepName(fs));
  const [channels, setChannels] = useState<number[] | null>(fs?.channels == null ? null : [...fs.channels]);
  const [bypassed, setBypassed] = useState(fs?.bypassed === true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (fs?.type !== "Filter") return null;
  const count = channelCounts(config)[step] ?? config.devices.playback.channels;
  const labels = (i: number) =>
    (count === config.devices.playback.channels ? playback[i] : count === config.devices.capture.channels ? capture[i] : null) ?? `Ch ${i + 1}`;
  const empty = channels !== null && channels.length === 0;
  return (
    <Dialog title={t("Entità {n}", { n: step + 1 })} onClose={onClose}>
      <p className="pl-sub">{fs.names.join(", ")}</p>
      <label className="eq-field">
        <span>{t("Nome")}</span>
        <input className="eq-input pl-dialog-input" value={name} placeholder={t("es. Front L")} onChange={(e) => setName(e.currentTarget.value)} />
      </label>
      <div className="eq-field">
        <span>{t("Canali")}</span>
        <ChannelPicker count={count} labels={labels} value={channels} onChange={setChannels} />
      </div>
      <label className="pl-check">
        <input type="checkbox" checked={bypassed} onChange={(e) => setBypassed(e.currentTarget.checked)} />
        {t("Bypass (l'entità non elabora il suono)")}
      </label>
      {confirmDelete ? (
        <p className="pl-shared">
          {t("L'entità viene tolta dalla pipeline; i suoi filtri restano definiti (li trovi in Filtri).")}{" "}
          <button
            type="button"
            className="ghost-button danger"
            onClick={() => {
              applyStructural(deleteStep(config, step));
              onClose();
            }}
          >
            {t("Sì, elimina l'entità")}
          </button>
        </p>
      ) : null}
      <div className="pl-dialog-actions">
        {!confirmDelete && (
          <button type="button" className="ghost-button danger" onClick={() => setConfirmDelete(true)}>
            {t("Elimina entità")}
          </button>
        )}
        <span className="pl-spacer" />
        <button type="button" className="ghost-button" onClick={onClose}>
          {t("Annulla")}
        </button>
        <button
          type="button"
          className="ghost-button dev-apply"
          disabled={empty}
          onClick={() => {
            applyStructural(applyEntityEdits(config, step, { name, channels, bypassed }));
            onClose();
          }}
        >
          {t("Applica")}
        </button>
      </div>
    </Dialog>
  );
}
