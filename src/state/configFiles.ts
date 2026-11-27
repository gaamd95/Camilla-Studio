import { useEffect, useMemo } from "react";
import { locale, t } from "../i18n/index.ts";
import { create } from "zustand";
import { ApiError, configsApi } from "../api/configs.ts";
import type { BackupInfo, CoeffInfo, ConfigInfo } from "../api/configs.ts";
import { canonical } from "../eq/edit.ts";
import type { CamillaConfig } from "../types/camilla.ts";
import { stereoMarker } from "../channels/stereo.ts";
import { userText, withUserText } from "../config/descriptionMarkers.ts";
import { camilla } from "./client.ts";
import { switchPrompt } from "./switchPrompt.ts";
import { askChoice, askConfirm, askText, showMessage } from "./dialogs.ts";
import { clearLabelDraft, replaceWorkingConfig, useEq } from "./eq.ts";
import type { LabelSide } from "./eq.ts";
import { discardDraft } from "./devicesDraft.ts";
import { LOCKED_TEXT, isEditLocked } from "./lock.ts";
import { useStudio } from "./store.ts";

/**
 * File di config: elenco, backup, coefficienti e confronto tra la config di
 * lavoro (quella viva in CamillaDSP) e l'ultimo contenuto salvato o caricato.
 */

export interface Meta {
  title: string | null;
  description: string | null;
}

export interface ConfigFilesState {
  /** Contenuto dell'ultimo file salvato o caricato, nella forma di CamillaDSP. */
  baseline: CamillaConfig | null;
  baselineName: string | null;
  /** Titolo e descrizione modificati ma non ancora salvati. */
  metaDraft: Meta | null;
  configDir: string | null;
  configs: ConfigInfo[];
  backups: BackupInfo[];
  coeffs: CoeffInfo[];
  busy: boolean;
  error: string | null;
}

export const useConfigFiles = create<ConfigFilesState>(() => ({
  baseline: null,
  baselineName: null,
  metaDraft: null,
  configDir: null,
  configs: [],
  backups: [],
  coeffs: [],
  busy: false,
  error: null,
}));

const set = useConfigFiles.setState;
const SIDES: LabelSide[] = ["capture", "playback"];
const LONG_PREFIX = String.fromCharCode(92, 92, 63, 92); // \\?\

// ---------------------------------------------------------------------------
// Confronto
// ---------------------------------------------------------------------------

const baseName = (p: string) => (p.startsWith(LONG_PREFIX) ? p.slice(4) : p).split(/[\\/]/).pop() ?? p;

/** Nome del file della config attiva in CamillaDSP. */
export function activeConfigName(configPath: string | null): string | null {
  return configPath ? baseName(configPath) : null;
}

const normPath = (p: string) =>
  (p.startsWith(LONG_PREFIX) ? p.slice(4) : p).replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * true se il file attivo sta direttamente dentro config_dir (confronto sul percorso completo,
 * non sul solo nome). I percorsi relativi sono relativi a config_dir. Senza config_dir noto: true.
 */
export function isInConfigDir(configPath: string | null, configDir: string | null): boolean {
  if (!configPath) return false;
  if (!configDir) return true;
  const clean = normPath(configPath);
  if (!/^([a-z]:)?\//.test(clean)) return !clean.includes("/");
  return clean.slice(0, clean.lastIndexOf("/")) === normPath(configDir);
}

/**
 * Forma per il confronto: senza titolo, descrizione ed etichette (che hanno la
 * loro bozza) e con i file dei FIR ridotti al solo nome (nel file sono relativi).
 */
export function comparable(config: CamillaConfig): string {
  const copy = structuredClone(config) as unknown as Record<string, any>;
  delete copy.title;
  delete copy.description;
  for (const side of SIDES) delete copy.devices?.[side]?.labels;
  for (const filter of Object.values<any>(copy.filters ?? {})) {
    const file = filter?.parameters?.filename;
    if (filter?.type === "Conv" && typeof file === "string") filter.parameters.filename = baseName(file).toLowerCase();
  }
  return canonical(copy);
}

const text = (v: string | null | undefined) => (v ?? "").trim();

/** Titolo e descrizione da mostrare: le righe di Studio (coppie stereo, step divisi) non fanno parte del testo. */
export function metaOf(config: CamillaConfig | null): Meta {
  return { title: config?.title ?? null, description: userText(config?.description) };
}

/** Titolo e descrizione in vigore: la bozza, se c'è. */
export function effectiveMeta(config: CamillaConfig | null, draft: Meta | null): Meta {
  return draft ?? metaOf(config);
}

export function isUnsaved(
  working: CamillaConfig | null,
  baseline: CamillaConfig | null,
  labelDraftActive: boolean,
  metaDraft: Meta | null,
): boolean {
  if (!working || !baseline) return false;
  if (labelDraftActive) return true;
  const meta = effectiveMeta(working, metaDraft);
  const saved = metaOf(baseline);
  if (text(meta.title) !== text(saved.title) || text(meta.description) !== text(saved.description)) return true;
  if (stereoMarker(working) !== stereoMarker(baseline)) return true;
  return comparable(working) !== comparable(baseline);
}

export function useUnsaved(): boolean {
  const working = useStudio((s) => s.config);
  const baseline = useConfigFiles((s) => s.baseline);
  const metaDraft = useConfigFiles((s) => s.metaDraft);
  const labelDraft = useEq((s) => s.labelDraft);
  return useMemo(
    () => isUnsaved(working, baseline, labelDraft.capture !== null || labelDraft.playback !== null, metaDraft),
    [working, baseline, metaDraft, labelDraft],
  );
}

export function setMetaDraft(patch: Partial<Meta>): void {
  const current = effectiveMeta(useStudio.getState().config, useConfigFiles.getState().metaDraft);
  set({ metaDraft: { ...current, ...patch } });
}

// ---------------------------------------------------------------------------
// Errori
// ---------------------------------------------------------------------------

/** Blocco modifiche globale: le operazioni sui file non partono e si mostra l'avviso. */
function fileLocked(): boolean {
  if (!isEditLocked()) return false;
  set({ error: t(LOCKED_TEXT) });
  return true;
}

export function describeError(error: unknown): string {
  const value = (error as { value?: unknown } | null)?.value;
  if (value !== null && typeof value === "object") {
    const [kind, detail] = Object.entries(value as Record<string, unknown>)[0] ?? [];
    if (kind) return `${kind}: ${String(detail)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Elenchi
// ---------------------------------------------------------------------------

export async function refreshLists(): Promise<void> {
  const active = useStudio.getState().configPath;
  try {
    const [list, backups, coeffs] = await Promise.all([configsApi.list(active), configsApi.backups(), configsApi.coeffs()]);
    set({ configs: list.configs, configDir: list.config_dir, backups: backups.backups, coeffs: coeffs.files });
  } catch (err) {
    set({ error: (err as Error).message });
  }
}

/** Esegue un'azione che tocca i file, poi rilegge gli elenchi. Mostra l'errore in pagina. */
export async function runAction<T>(action: () => Promise<T>): Promise<T | undefined> {
  set({ busy: true, error: null });
  try {
    return await action();
  } catch (err) {
    set({ error: describeError(err) });
    return undefined;
  } finally {
    set({ busy: false });
    await refreshLists();
  }
}

// ---------------------------------------------------------------------------
// Baseline
// ---------------------------------------------------------------------------

/** Il file riletto come lo restituirebbe CamillaDSP (con i valori predefiniti espliciti). */
async function asCamillaSees(file: CamillaConfig, live: CamillaConfig | null): Promise<CamillaConfig> {
  const copy = structuredClone(file) as unknown as Record<string, any>;
  for (const [name, filter] of Object.entries<any>(copy.filters ?? {})) {
    const liveFile = (live?.filters?.[name]?.parameters as { filename?: string } | undefined)?.filename;
    const own = filter?.parameters?.filename;
    // i percorsi relativi del file, per la convalida via websocket, si risolvono come nella config viva
    if (filter?.type === "Conv" && typeof own === "string" && typeof liveFile === "string" && baseName(liveFile) === baseName(own)) {
      filter.parameters.filename = liveFile;
    }
  }
  try {
    const result = await camilla.request<string>({ ValidateConfigJson: JSON.stringify(copy) });
    return JSON.parse(result) as CamillaConfig;
  } catch {
    return copy as unknown as CamillaConfig;
  }
}

export async function loadBaseline(name: string): Promise<void> {
  try {
    const file = await configsApi.get(name);
    if (!file.config) throw new Error(file.parse_error ?? t("file non leggibile"));
    const baseline = await asCamillaSees(file.config, useStudio.getState().config);
    set({ baseline, baselineName: name, metaDraft: null });
  } catch {
    set({ baseline: null, baselineName: null });
  }
}

/** Tiene il confronto allineato al file della config attiva. Va usato una volta, in App. */
export function useBaselineSync(): void {
  const connection = useStudio((s) => s.connection);
  const configPath = useStudio((s) => s.configPath);
  useEffect(() => {
    if (connection !== "open" || !configPath) return;
    // una config fuori da config_dir non ha un file di confronto in cartella
    if (!isInConfigDir(configPath, useConfigFiles.getState().configDir)) return;
    const name = activeConfigName(configPath)!;
    const { baselineName, baseline } = useConfigFiles.getState();
    if (baselineName === name && baseline) return;
    void loadBaseline(name);
  }, [connection, configPath]);
}

// ---------------------------------------------------------------------------
// Salvataggio
// ---------------------------------------------------------------------------

/** La config di lavoro con le bozze (etichette, titolo, descrizione) applicate. */
export function workingForSave(): CamillaConfig | null {
  const { config, labels, labelOverride } = useStudio.getState();
  if (!config) return null;
  const draft = useEq.getState().labelDraft;
  const meta = effectiveMeta(config, useConfigFiles.getState().metaDraft);
  const copy = structuredClone(config) as unknown as Record<string, any>;
  for (const side of SIDES) {
    const chosen = draft[side] ?? labelOverride[side] ?? labels?.[side] ?? config.devices[side].labels ?? null;
    const empty = !chosen || chosen.every((l) => !l);
    if (side === "capture") {
      copy.devices.capture.labels = empty ? null : chosen;
      continue;
    }
    // CamillaDSP 4: i dispositivi di riproduzione non hanno `labels`; i nomi delle
    // uscite sono le etichette dell'ultimo mixer della pipeline.
    delete copy.devices.playback.labels;
    const lastMixer = [...(copy.pipeline ?? [])].reverse().find((s: any) => s.type === "Mixer")?.name;
    const mixer = lastMixer ? copy.mixers?.[lastMixer] : undefined;
    if (mixer) mixer.labels = empty ? null : chosen!.slice(0, mixer.channels?.out ?? chosen!.length);
  }
  copy.title = text(meta.title) === "" ? null : text(meta.title);
  // testo dell'utente più le righe di Studio della config di lavoro
  copy.description = withUserText(config.description, meta.description);
  return copy as unknown as CamillaConfig;
}

async function writeConfig(name: string, overwrite: boolean): Promise<boolean> {
  if (fileLocked()) return false;
  const config = workingForSave();
  if (!config) {
    await showMessage(t("Salvataggio non possibile"), t("Nessuna configurazione letta da CamillaDSP: controlla la connessione."));
    return false;
  }
  try {
    // la convalida è di CamillaDSP stesso: niente file scritto se la config non regge
    await camilla.request({ ValidateConfigJson: JSON.stringify(config) });
  } catch (err) {
    await showMessage(t("Configurazione non valida"), `${t("CamillaDSP la rifiuta, il file non è stato scritto.")} ${describeError(err)}`);
    return false;
  }
  try {
    await configsApi.save(name, config, overwrite);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && !overwrite) {
      const ok = await askConfirm({
        title: t("Sovrascrivere il file?"),
        body: t("\"{name}\" esiste già. Ne verrà salvata prima una copia di backup.", { name }),
        confirmLabel: t("Sovrascrivi"),
        danger: true,
      });
      return ok ? writeConfig(name, true) : false;
    }
    await showMessage(t("Salvataggio non riuscito"), describeError(err));
    return false;
  }
  // etichette scritte nel file: CamillaDSP le leggerà al prossimo caricamento
  const override = { ...useStudio.getState().labelOverride };
  for (const side of SIDES) {
    const saved = (config.devices[side].labels as Array<string | null> | null) ?? null;
    const current = useStudio.getState().labels?.[side] ?? null;
    if (JSON.stringify(saved) !== JSON.stringify(current)) override[side] = saved ?? [];
  }
  const wsLabels = useStudio.getState().labels;
  useStudio.setState({
    labelOverride: override,
    labels: wsLabels
      ? { capture: override.capture ?? wsLabels.capture, playback: override.playback ?? wsLabels.playback }
      : wsLabels,
  });
  clearLabelDraft();
  set({ baseline: config, baselineName: name, metaDraft: null });
  await refreshLists();
  return true;
}

/** "Salva": sulla config attiva, con conferma. Senza config attiva in cartella diventa "Salva con nome". */
export async function saveToActive(): Promise<void> {
  if (fileLocked()) return;
  const configPath = useStudio.getState().configPath;
  const name = activeConfigName(configPath);
  if (!name) return saveAs();
  if (!isInConfigDir(configPath, useConfigFiles.getState().configDir)) {
    await showMessage(
      t("Salvataggio sulla config attiva non possibile"),
      t("La config attiva ({path}) è fuori dalla cartella delle config di Studio: \"Salva\" non la sovrascrive. Usa \"Salva con nome\" per salvare una copia nella cartella delle config.", { path: String(configPath) }),
    );
    return;
  }
  const ok = await askConfirm({
    title: t("Salvare le modifiche?"),
    body: t("La configurazione di lavoro sovrascrive \"{name}\". Prima viene fatta una copia di backup.", { name }),
    confirmLabel: t("Salva"),
  });
  if (ok) await writeConfig(name, true);
}

export function withYml(name: string): string {
  return /\.ya?ml$/i.test(name) ? name : `${name}.yml`;
}

export async function saveAs(): Promise<void> {
  if (fileLocked()) return;
  const typed = await askText({
    title: t("Salva con nome"),
    body: t("Nome del nuovo file di config (nella cartella delle config)."),
    input: { label: t("Nome file"), value: "", placeholder: "nuova-config.yml" },
    confirmLabel: t("Salva"),
  });
  if (typed) await writeConfig(withYml(typed), false);
}

// ---------------------------------------------------------------------------
// Carica in CamillaDSP
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Cambio config dalla barra di stato: conferma (con scelta di salvare prima se serve), poi carica. */
export async function switchConfig(name: string, unsaved: boolean): Promise<void> {
  if (fileLocked()) return;
  const text = switchPrompt(name, unsaved);
  if (!unsaved) {
    if (await askConfirm({ ...text, confirmLabel: t("Carica"), danger: true })) await applyLoad(name);
    return;
  }
  const choice = await askChoice({ ...text, confirmLabel: t("Salva prima"), altLabel: t("Carica senza salvare") });
  if (choice === null) return;
  if (choice === "ok") {
    const configPath = useStudio.getState().configPath;
    const active = activeConfigName(configPath);
    if (!active || !isInConfigDir(configPath, useConfigFiles.getState().configDir)) {
      await showMessage(t("Salvataggio non possibile"), t("La config attiva è fuori dalla cartella delle config: usa \"Salva con nome\"."));
      return;
    }
    if (!(await writeConfig(active, true))) return;
  }
  await applyLoad(name);
}

export async function loadIntoCamilla(name: string, unsaved: boolean): Promise<void> {
  if (fileLocked()) return;
  if (!useConfigFiles.getState().configDir) return;
  const ok = await askConfirm({
    title: t("Caricare \"{name}\" in CamillaDSP?", { name }),
    body:
      t("CamillaDSP ricarica la configurazione: l'audio può interrompersi o fare un rumore per un istante. Abbassa il volume prima di continuare.") +
      (unsaved ? " " + t("Le modifiche non salvate della config di lavoro andranno perse.") : ""),
    confirmLabel: t("Carica"),
    danger: true,
  });
  if (ok) await applyLoad(name);
}

async function applyLoad(name: string): Promise<void> {
  const { configDir } = useConfigFiles.getState();
  const previous = useStudio.getState().configPath;
  if (!configDir) return;
  const sep = previous?.includes("\\") ? "\\" : "/";
  const fullPath = configDir.replace(/[\\/]+/g, sep).replace(/[\\/]+$/, "") + sep + name;
  await runAction(async () => {
    await camilla.request({ SetConfigFilePath: fullPath });
    try {
      await camilla.request("Reload");
    } catch (err) {
      if (previous) await camilla.request({ SetConfigFilePath: previous }).catch(() => undefined);
      throw new Error(`${t("CamillaDSP non ha caricato \"{name}\":", { name })} ${describeError(err)}`);
    }
    await sleep(800);
    const [path, config, labels] = await Promise.all([
      camilla.getConfigFilePath(),
      camilla.getConfig(),
      camilla.getChannelLabels(),
    ]);
    useStudio.setState({ configPath: path, labels, labelOverride: { capture: null, playback: null } });
    replaceWorkingConfig(config);
    set({ metaDraft: null });
    await loadBaseline(name);
  });
}

// ---------------------------------------------------------------------------
// Altre azioni sui file
// ---------------------------------------------------------------------------

export async function duplicate(name: string): Promise<void> {
  if (fileLocked()) return;
  const to = await askText({
    title: t("Duplica"),
    input: { label: t("Nome della copia"), value: name.replace(/\.ya?ml$/i, "") + t(" copia.yml") },
    confirmLabel: t("Duplica"),
  });
  if (to) await runAction(() => configsApi.duplicate(name, withYml(to)));
}

export async function rename(name: string): Promise<void> {
  if (fileLocked()) return;
  const to = await askText({
    title: t("Rinomina"),
    input: { label: t("Nuovo nome"), value: name },
    confirmLabel: t("Rinomina"),
  });
  if (to && withYml(to) !== name) {
    await runAction(() => configsApi.rename(name, withYml(to), useStudio.getState().configPath));
  }
}

/** Config salvata senza estensione (CamillaGUI): la rinomina in <nome>.yml; se era attiva, segue anche CamillaDSP. */
export async function renameToYml(name: string): Promise<void> {
  if (fileLocked()) return;
  const ok = await askConfirm({
    title: t("Rinominare \"{name}\" in \"{name}.yml\"?", { name }),
    body: t("CamillaDSP legge la config anche senza estensione, ma Studio può salvarla e modificarla solo come .yml. Se è la config attiva, lo statefile viene aggiornato al nuovo nome."),
    confirmLabel: t("Rinomina in .yml"),
  });
  if (!ok) return;
  const result = await runAction(() => configsApi.renameYml(name));
  if (result?.camilla_updated && useStudio.getState().connection === "open") {
    const path = await camilla.getConfigFilePath().catch(() => null);
    if (path) useStudio.setState({ configPath: path });
  }
}

export async function remove(name: string): Promise<void> {
  if (fileLocked()) return;
  const ok = await askConfirm({
    title: t("Eliminare \"{name}\"?", { name }),
    body: t("Il file viene tolto dalla cartella delle config; ne resta una copia nei backup, da cui si può ripristinare."),
    confirmLabel: t("Elimina"),
    danger: true,
  });
  if (ok) await runAction(() => configsApi.remove(name, useStudio.getState().configPath));
}

export async function restore(backup: BackupInfo): Promise<void> {
  if (fileLocked()) return;
  const ok = await askConfirm({
    title: t("Ripristinare il backup?"),
    body: t("\"{name}\" torna come era il {data}. La versione attuale del file viene prima salvata nei backup.", { name: backup.name, data: new Date(backup.at).toLocaleString(locale()) }),
    confirmLabel: t("Ripristina"),
    danger: true,
  });
  if (!ok) return;
  await runAction(async () => {
    await configsApi.restore(backup.file);
    // se è la config di cui si tiene il confronto, il confronto segue il file
    if (backup.name === useConfigFiles.getState().baselineName) await loadBaseline(backup.name);
  });
}

export async function uploadCoeff(file: File): Promise<void> {
  if (fileLocked()) return;
  await runAction(async () => {
    try {
      await configsApi.uploadCoeff(file, false);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) throw err;
      const ok = await askConfirm({
        title: t("Sostituire il file?"),
        body: t("\"{name}\" esiste già nella cartella dei coefficienti. Il file attuale non viene salvato nei backup.", { name: file.name }),
        confirmLabel: t("Sostituisci"),
        danger: true,
      });
      if (ok) await configsApi.uploadCoeff(file, true);
    }
  });
}

export async function removeCoeff(name: string): Promise<void> {
  if (fileLocked()) return;
  const used = Object.values(useStudio.getState().config?.filters ?? {}).some(
    (f) =>
      f.type === "Conv" &&
      baseName(String((f.parameters as { filename?: string }).filename ?? "")).toLowerCase() === name.toLowerCase(),
  );
  const ok = await askConfirm({
    title: t("Eliminare \"{name}\"?", { name }),
    body: used
      ? t("Attenzione: questo file è usato da un filtro della config di lavoro. Il file viene eliminato definitivamente (non c'è backup).")
      : t("Il file viene eliminato definitivamente (non c'è backup)."),
    confirmLabel: t("Elimina"),
    danger: true,
  });
  if (ok) await runAction(() => configsApi.removeCoeff(name));
}

// ---------------------------------------------------------------------------
// Scarta le modifiche
// ---------------------------------------------------------------------------

export interface DiscardDeps {
  request: (command: string | Record<string, unknown>) => Promise<unknown>;
}

/**
 * Riporta CamillaDSP alla config salvata: reinvia la baseline (SetConfigJson) oppure, se manca,
 * chiede Reload del file. Poi azzera bozze e cronologia e rilegge la config viva.
 * Restituisce un messaggio d'errore, oppure null se è andato tutto bene.
 */
export async function discardChanges(deps: DiscardDeps = { request: (c) => camilla.request(c) }): Promise<string | null> {
  if (isEditLocked()) return t(LOCKED_TEXT);
  const { baseline } = useConfigFiles.getState();
  try {
    if (baseline) await deps.request({ SetConfigJson: JSON.stringify(baseline) });
    else await deps.request("Reload");
    const live = JSON.parse((await deps.request("GetConfigJson")) as string) as CamillaConfig;
    set({ metaDraft: null, error: null });
    discardDraft();
    replaceWorkingConfig(live); // azzera anche cronologia e bozza delle etichette
    return null;
  } catch (err) {
    return describeError(err);
  }
}

/** Pulsante "Scarta": conferma in pagina, poi ripristina. */
export async function discardWithConfirm(): Promise<void> {
  if (fileLocked()) return;
  const name = useConfigFiles.getState().baselineName ?? t("config attiva");
  const ok = await askConfirm({
    title: t("Scartare le modifiche?"),
    body: t("Scartare le modifiche e tornare alla config salvata ({name})? L'audio può avere un breve stacco.", { name }),
    confirmLabel: t("Scarta"),
    danger: true,
  });
  if (!ok) return;
  const error = await discardChanges();
  if (error) set({ error });
}
