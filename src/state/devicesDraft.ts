import { t } from "../i18n/index.ts";
import { create } from "zustand";
import {
  describeCamillaError,
  errorCount,
  fromDraft,
  sameDevices,
  toDraft,
  validateDraft,
} from "../devices/model.ts";
import type { DevicesDraft } from "../devices/model.ts";
import type { CamillaConfig } from "../types/camilla.ts";
import { fitPipelineToDevices } from "../pipeline/edit.ts";

/**
 * Bozza della sezione `devices`. Le modifiche restano qui, in memoria, finché
 * l'utente non preme "Applica dispositivi": questo modulo non parla mai con
 * CamillaDSP da solo (validazione e invio arrivano come dipendenze).
 */

interface DraftState {
  /** null = nessuna modifica: vale la config di lavoro. */
  draft: DevicesDraft | null;
  /** Errore dell'ultima validazione/applicazione. */
  error: string | null;
  busy: boolean;
}

export const useDevicesDraft = create<DraftState>(() => ({ draft: null, error: null, busy: false }));

/** Bozza in vigore: quella modificata, altrimenti i dispositivi della config. */
export function effectiveDraft(config: CamillaConfig | null, draft: DevicesDraft | null): DevicesDraft | null {
  return draft ?? (config ? toDraft(config) : null);
}

export function isDirty(config: CamillaConfig | null, draft: DevicesDraft | null): boolean {
  return !!config && !!draft && !sameDevices(draft, config.devices);
}

/** Registra una modifica: riceve la bozza corrente e restituisce la nuova. */
export function editDraft(config: CamillaConfig | null, change: (current: DevicesDraft) => DevicesDraft): void {
  const current = effectiveDraft(config, useDevicesDraft.getState().draft);
  if (!current) return;
  const next = change(structuredClone(current));
  // tornare ai valori della config equivale ad annullare
  useDevicesDraft.setState({ draft: config && sameDevices(next, config.devices) ? null : next, error: null });
}

export function discardDraft(): void {
  useDevicesDraft.setState({ draft: null, error: null });
}

export interface ApplyDeps {
  /** ValidateConfigJson: lancia con l'errore di CamillaDSP se la config non va. */
  validate: (config: CamillaConfig) => Promise<unknown>;
  /** Un unico applyStructural con la config completa. */
  apply: (config: CamillaConfig) => void;
}

export type ApplyResult = { ok: true } | { ok: false; error: string };

/**
 * "Applica dispositivi" (dopo la conferma): controlli locali, ValidateConfigJson
 * e, solo se tutto è a posto, un unico invio.
 */
export async function applyDraft(config: CamillaConfig | null, deps: ApplyDeps): Promise<ApplyResult> {
  const draft = useDevicesDraft.getState().draft;
  if (!config || !draft || !isDirty(config, draft)) return { ok: false, error: t("Nessuna modifica da applicare") };
  const problems = validateDraft(draft);
  if (errorCount(problems) > 0) {
    const error = t("Correggi prima i campi segnalati ({n})", { n: errorCount(problems) });
    useDevicesDraft.setState({ error });
    return { ok: false, error };
  }
  // con un numero di canali diverso il mixer va adattato, altrimenti CamillaDSP rifiuta la config
  const next = fitPipelineToDevices(fromDraft(config, draft));
  useDevicesDraft.setState({ busy: true, error: null });
  try {
    await deps.validate(next);
  } catch (error) {
    const message = t("CamillaDSP rifiuta questi dispositivi: {err}", { err: describeCamillaError(error) });
    useDevicesDraft.setState({ busy: false, error: message });
    return { ok: false, error: message };
  }
  deps.apply(next);
  useDevicesDraft.setState({ draft: null, busy: false, error: null });
  return { ok: true };
}
