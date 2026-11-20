import { create } from "zustand";
import { t, withLang } from "../i18n/index.ts";
import { LiveUpdater } from "../api/liveUpdate.ts";
import { validateBiquad } from "../eq/biquad.ts";
import type { BiquadParameters } from "../eq/biquad.ts";
import { validateBiquadCombo } from "../eq/biquadcombo.ts";
import type { BiquadComboParameters } from "../eq/biquadcombo.ts";
import { firKey } from "../eq/chain.ts";
import type { FirCurve, FirState } from "../eq/chain.ts";
import { planUpdate, sameConfig, setFilterParameters } from "../eq/edit.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import type { CamillaConfig, ConvParameters } from "../types/camilla.ts";
import { camilla } from "./client.ts";
import { LOCKED_TEXT, isEditLocked } from "./lock.ts";
import { useStudio } from "./store.ts";

/**
 * Stato dell'editor EQ. La config di lavoro sta in `useStudio.config` ed è
 * sempre quella applicata a CamillaDSP (ogni modifica parte subito); qui ci
 * sono la cronologia per annulla/ripristina, gli avvisi e le curve dei FIR.
 */

const HISTORY_LIMIT = 100;
const VERIFY_DELAY_MS = 300;

export type LabelSide = "capture" | "playback";

export interface EqState {
  past: CamillaConfig[];
  future: CamillaConfig[];
  /** La config di CamillaDSP è cambiata senza passare da qui. */
  externalChange: boolean;
  error: string | null;
  fir: Record<string, FirState>;
  /**
   * Etichette dei canali modificate ma non ancora salvate: restano una bozza
   * in memoria finché non c'è il salvataggio della config (M4).
   */
  labelDraft: Record<LabelSide, Array<string | null> | null>;
}

export const useEq = create<EqState>(() => ({
  past: [],
  future: [],
  externalChange: false,
  error: null,
  fir: {},
  labelDraft: { capture: null, playback: null },
}));

const currentConfig = () => useStudio.getState().config;

function describeError(error: unknown): string {
  const value = (error as { value?: unknown } | null)?.value;
  if (value !== null && typeof value === "object") {
    const [kind, detail] = Object.entries(value as Record<string, unknown>)[0] ?? [];
    if (kind) return t("CamillaDSP ha rifiutato la modifica ({kind}): {detail}", { kind, detail: String(detail) });
  }
  return error instanceof Error ? error.message : String(error);
}

let verifyTimer: ReturnType<typeof setTimeout> | null = null;

/** Rilegge la config dopo un'applicazione: CamillaDSP resta la fonte di verità. */
function scheduleVerify(): void {
  if (verifyTimer !== null) clearTimeout(verifyTimer);
  verifyTimer = setTimeout(() => {
    verifyTimer = null;
    if (camilla.connectionStatus !== "open") return;
    camilla.getConfig().then(
      (config) => adoptRemoteConfig(config, true),
      () => undefined,
    );
  }, VERIFY_DELAY_MS);
}

export const live = new LiveUpdater(camilla, {
  getConfig: currentConfig,
  onError: (error) => useEq.setState({ error: describeError(error) }),
  onIdle: scheduleVerify,
});

/** Trascinamento (o serie di colpi di rotella) in corso: una sola voce di cronologia. */
let gesture: { before: CamillaConfig } | null = null;

export function isEditing(): boolean {
  return gesture !== null || live.busy;
}

/**
 * Accoglie la config letta da CamillaDSP.
 * `own` = riletta subito dopo una nostra modifica: si adotta in silenzio.
 * Altrimenti, se è diversa da quella di lavoro, qualcun altro l'ha cambiata:
 * si adotta, si svuota la cronologia e si avvisa.
 */
export function adoptRemoteConfig(remote: CamillaConfig, own: boolean): void {
  if (isEditing()) return;
  const current = currentConfig();
  if (current && sameConfig(current, remote)) return;
  useStudio.setState({ config: remote });
  if (current && !own) {
    useEq.setState({ past: [], future: [], externalChange: true });
  }
}

/** Dopo "Carica in CamillaDSP": la config di lavoro riparte da quella appena caricata. */
export function replaceWorkingConfig(config: CamillaConfig): void {
  useStudio.setState({ config });
  useEq.setState({ past: [], future: [], externalChange: false, error: null, labelDraft: { capture: null, playback: null } });
}

export function clearLabelDraft(): void {
  useEq.setState({ labelDraft: { capture: null, playback: null } });
}

export function dismissExternalChange(): void {
  useEq.setState({ externalChange: false });
}

export function clearError(): void {
  useEq.setState({ error: null });
}

function pushHistory(before: CamillaConfig): void {
  const past = [...useEq.getState().past, before];
  if (past.length > HISTORY_LIMIT) past.shift();
  useEq.setState({ past, future: [] });
}

/** Controllo locale con le stesse regole di CamillaDSP, per non inviare parametri che rifiuterebbe. */
function validate(config: CamillaConfig, name: string, parameters: FilterParameters): string | null {
  const filter = config.filters?.[name];
  const samplerate = config.devices.samplerate;
  if (filter?.type === "Biquad") return validateBiquad(samplerate, parameters as unknown as BiquadParameters);
  if (filter?.type === "BiquadCombo") {
    return validateBiquadCombo(samplerate, parameters as unknown as BiquadComboParameters);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Modifica dei parametri (al volo)
// ---------------------------------------------------------------------------

/** Inizio di un trascinamento: da qui a `endGesture` la cronologia riceve una voce sola. */
/** Blocco modifiche globale: nessuna modifica alla config, solo l'avviso. */
function editBlocked(): boolean {
  if (!isEditLocked()) return false;
  if (useEq.getState().error !== t(LOCKED_TEXT)) useEq.setState({ error: t(LOCKED_TEXT) });
  return true;
}

export function beginGesture(): void {
  if (editBlocked()) return;
  const config = currentConfig();
  if (!gesture && config) gesture = { before: config };
}

/** Nuovi parametri durante un trascinamento: aggiorna il grafico e li manda (coalescenti). */
export function previewParameters(name: string, parameters: FilterParameters): boolean {
  if (editBlocked()) return false;
  const config = currentConfig();
  if (!config?.filters?.[name]) return false;
  const problem = validate(config, name, parameters);
  if (problem !== null) {
    useEq.setState({ error: `${name}: ${problem}` });
    return false;
  }
  useStudio.setState({ config: setFilterParameters(config, name, parameters) });
  if (useEq.getState().error) useEq.setState({ error: null });
  live.setParameters(name, parameters);
  return true;
}

export function endGesture(): void {
  if (!gesture) return;
  const { before } = gesture;
  gesture = null;
  const config = currentConfig();
  if (config && !sameConfig(before, config)) pushHistory(before);
  // se la coda era già vuota quando il gesto è finito, la verifica va chiesta qui
  if (!live.busy) scheduleVerify();
}

/** Modifica singola (campo numerico, voce di menu): una voce di cronologia. */
export function commitParameters(name: string, parameters: FilterParameters): void {
  const own = gesture === null;
  if (own) beginGesture();
  previewParameters(name, parameters);
  if (own) endGesture();
}

// ---------------------------------------------------------------------------
// Cambi strutturali, annulla e ripristina
// ---------------------------------------------------------------------------

function sendFullConfig(config: CamillaConfig): void {
  live.applyConfig(config).then(scheduleVerify, (error: unknown) => {
    useEq.setState({ error: describeError(error) });
    scheduleVerify();
  });
}

/** Invii "dal vivo" di config intere (guadagni del mixer con la rotella): uno alla volta, solo l'ultimo. */
const structuralLive: { busy: boolean; next: CamillaConfig | null } = { busy: false, next: null };
function sendLatest(config: CamillaConfig): void {
  if (structuralLive.busy) {
    structuralLive.next = config;
    return;
  }
  structuralLive.busy = true;
  live
    .applyConfig(config)
    .catch((error: unknown) => useEq.setState({ error: describeError(error) }))
    .finally(() => {
      structuralLive.busy = false;
      const next = structuralLive.next;
      structuralLive.next = null;
      if (next) sendLatest(next);
      else scheduleVerify();
    });
}

/**
 * Cambio di config da far sentire subito durante un gesto (rotella su un guadagno del mixer): la
 * config va a CamillaDSP senza accodarsi (conta solo l'ultima) e `endGesture` lascia una sola voce
 * di cronologia.
 */
export function previewStructural(next: CamillaConfig): void {
  if (editBlocked()) return;
  const current = currentConfig();
  if (!current || next === current) return;
  if (!gesture) gesture = { before: current };
  useStudio.setState({ config: next });
  if (useEq.getState().error) useEq.setState({ error: null });
  sendLatest(next);
}

/** Porta config di lavoro e CamillaDSP su `target` con il minor disturbo possibile. */
function transition(target: CamillaConfig): void {
  const current = currentConfig();
  if (!current) return;
  const plan = planUpdate(current, target);
  useStudio.setState({ config: target });
  if (plan.kind === "params") {
    for (const name of plan.filters) {
      live.setParameters(name, target.filters![name].parameters as Record<string, unknown>);
    }
  } else if (plan.kind === "full") {
    sendFullConfig(target);
  }
}

/** Aggiunta, eliminazione, bypass, cambio Biquad↔Combo: un solo invio. */
export function applyStructural(next: CamillaConfig): void {
  if (editBlocked()) return;
  const current = currentConfig();
  if (!current || gesture || next === current) return;
  pushHistory(current);
  useEq.setState({ error: null });
  transition(next);
}

export function undo(): void {
  if (editBlocked()) return;
  const { past, future } = useEq.getState();
  const current = currentConfig();
  if (gesture || !current || past.length === 0) return;
  const target = past[past.length - 1];
  useEq.setState({ past: past.slice(0, -1), future: [...future, current], error: null });
  transition(target);
}

export function redo(): void {
  if (editBlocked()) return;
  const { past, future } = useEq.getState();
  const current = currentConfig();
  if (gesture || !current || future.length === 0) return;
  const target = future[future.length - 1];
  useEq.setState({ past: [...past, current], future: future.slice(0, -1), error: null });
  transition(target);
}

// ---------------------------------------------------------------------------
// Curve dei FIR
// ---------------------------------------------------------------------------

function setFir(key: string, state: FirState): void {
  useEq.setState((s) => ({ fir: { ...s.fir, [key]: state } }));
}

async function loadFir(key: string, parameters: ConvParameters, config: CamillaConfig): Promise<void> {
  const filename = (parameters.filename ?? "")
    .replaceAll("$samplerate$", String(config.devices.samplerate))
    .replaceAll("$channels$", String(config.devices.playback.channels));
  const query = new URLSearchParams({ filename, channel: String(parameters.channel ?? 0) });
  try {
    const response = await fetch(`/api/fir?${query}`, withLang());
    const body = (await response.json()) as Partial<FirCurve> & { warning?: string; error?: string };
    if (response.ok) {
      setFir(key, { status: "ok", curve: body as FirCurve });
    } else if (response.status === 404 || response.status === 403) {
      setFir(key, { status: "missing", message: body.warning ?? t("file dei coefficienti non trovato") });
    } else {
      setFir(key, { status: "error", message: body.error ?? t("errore {code}", { code: response.status }) });
    }
  } catch {
    setFir(key, { status: "error", message: t("curva del FIR non disponibile (server non raggiungibile)") });
  }
}

/** Chiede al server le curve dei Conv `Wav` della config che non sono ancora state caricate. */
export function ensureFirCurves(config: CamillaConfig, retryFailed = false): void {
  const known = useEq.getState().fir;
  for (const filter of Object.values(config.filters ?? {})) {
    if (filter.type !== "Conv" || filter.parameters.type !== "Wav" || !filter.parameters.filename) continue;
    const key = firKey(filter.parameters);
    const state = known[key];
    if (state && !(retryFailed && state.status !== "ok" && state.status !== "loading")) continue;
    setFir(key, { status: "loading" });
    void loadFir(key, filter.parameters, config);
  }
}

// ---------------------------------------------------------------------------
// Etichette dei canali (bozza)
// ---------------------------------------------------------------------------

/** Etichette in vigore: la bozza se c'è, altrimenti quelle di CamillaDSP. */
export function effectiveLabels(
  side: LabelSide,
  draft: EqState["labelDraft"],
  fromWs: ReadonlyArray<string | null> | null | undefined,
  fromConfig: ReadonlyArray<string | null> | null | undefined,
): ReadonlyArray<string | null> | null {
  return draft[side] ?? fromWs ?? fromConfig ?? null;
}

export function setLabelDraft(side: LabelSide, labels: Array<string | null>): void {
  const cleaned = labels.map((l) => (l && l.trim() !== "" ? l.trim() : null));
  const empty = cleaned.every((l) => l === null);
  const config = currentConfig();
  const original = useStudio.getState().labels?.[side] ?? config?.devices[side].labels ?? null;
  const unchanged =
    (empty && (original === null || original.every((l) => l === null))) ||
    (original !== null && original.length === cleaned.length && original.every((l, i) => l === cleaned[i]));
  useEq.setState((s) => ({ labelDraft: { ...s.labelDraft, [side]: unchanged ? null : cleaned } }));
}
