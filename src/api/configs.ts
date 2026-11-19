import { t, withLang } from "../i18n/index.ts";
/** Client REST dei file di config, dei backup e dei coefficienti (/api/configs, /api/backups, /api/coeffs). */
import type { CamillaConfig } from "../types/camilla.ts";

export interface ConfigInfo {
  name: string;
  size: number;
  mtime: number;
  title: string | null;
  description: string | null;
  valid: boolean;
  active: boolean;
  /** File senza estensione con una config di CamillaDSP (salvata da CamillaGUI). */
  extensionless?: boolean;
}

export interface ConfigList {
  config_dir: string;
  statefile_config_path: string | null;
  configs: ConfigInfo[];
}

export interface ConfigFile {
  name: string;
  yaml: string;
  config: CamillaConfig | null;
  parse_error: string | null;
}

export interface BackupInfo {
  file: string;
  name: string;
  at: number;
  size: number;
}

export interface CoeffInfo {
  name: string;
  size: number;
  mtime: number;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, url: string, body?: unknown, raw?: BodyInit): Promise<T> {
  const response = await fetch(url, withLang({
    method,
    headers:
      body !== undefined
        ? { "content-type": "application/json" }
        : raw !== undefined
          ? { "content-type": "application/octet-stream" }
          : undefined,
    body: body !== undefined ? JSON.stringify(body) : raw,
  }));
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // risposta senza JSON
  }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error;
    throw new ApiError(message ?? t("Richiesta non riuscita ({code})", { code: response.status }), response.status);
  }
  return data as T;
}

const enc = encodeURIComponent;

export const configsApi = {
  list: (active?: string | null) =>
    call<ConfigList>("GET", active ? `/api/configs?active=${enc(active)}` : "/api/configs"),
  get: (name: string) => call<ConfigFile>("GET", `/api/configs/${enc(name)}`),
  save: (name: string, config: CamillaConfig, overwrite: boolean) =>
    call<ConfigInfo>("PUT", `/api/configs/${enc(name)}`, { config, overwrite }),
  duplicate: (name: string, to: string) => call<ConfigInfo>("POST", `/api/configs/${enc(name)}/duplicate`, { to }),
  rename: (name: string, to: string, active?: string | null) =>
    call<ConfigInfo>("POST", `/api/configs/${enc(name)}/rename`, { to, active: active ?? undefined }),
  /** Config senza estensione: la rinomina in <nome>.yml (e aggiorna statefile e CamillaDSP se era attiva). */
  renameYml: (name: string) =>
    call<{ config: ConfigInfo; statefile_updated: boolean; camilla_updated: boolean }>(
      "POST",
      `/api/configs/${enc(name)}/rename-yml`,
      {},
    ),
  remove: (name: string, active?: string | null) =>
    call<{ ok: boolean }>("DELETE", active ? `/api/configs/${enc(name)}?active=${enc(active)}` : `/api/configs/${enc(name)}`),
  downloadUrl: (name: string) => `/api/configs/${enc(name)}/download`,
  backups: () => call<{ backups: BackupInfo[] }>("GET", "/api/backups"),
  restore: (file: string) => call<ConfigInfo>("POST", `/api/backups/${enc(file)}/restore`, {}),
  coeffs: () => call<{ coeff_dir: string; files: CoeffInfo[] }>("GET", "/api/coeffs"),
  uploadCoeff: (file: File, overwrite: boolean) =>
    call<CoeffInfo>("POST", `/api/coeffs?name=${enc(file.name)}${overwrite ? "&overwrite=1" : ""}`, undefined, file),
  removeCoeff: (name: string) => call<{ ok: boolean }>("DELETE", `/api/coeffs/${enc(name)}`),
};

/** Posizioni dei nodi della Pipeline, salvate dal server in data/layout/. */
export const layoutApi = {
  get: async (config: string): Promise<Record<string, { x: number; y: number }> | null> => {
    const body = await call<{ nodes: Record<string, { x: number; y: number }> | null }>(
      "GET",
      `/api/layout/${encodeURIComponent(config)}`,
    );
    return body.nodes;
  },
  getState: async (config: string): Promise<{ nodes: Record<string, { x: number; y: number }> | null }> => {
    const body = await call<{ nodes: Record<string, { x: number; y: number }> | null }>(
      "GET",
      `/api/layout/${encodeURIComponent(config)}`,
    );
    return { nodes: body.nodes };
  },
  save: (config: string, nodes: Record<string, { x: number; y: number }>) =>
    call<{ ok: boolean }>("PUT", `/api/layout/${encodeURIComponent(config)}`, { nodes }),
  /** Filtri separati dai blocchi raggruppati della Pipeline (assente = nessuno). */
  getSeparated: async (config: string): Promise<string[]> => {
    const body = await call<{ separated?: string[] }>("GET", `/api/layout/${encodeURIComponent(config)}`);
    return Array.isArray(body.separated) ? body.separated : [];
  },
  saveSeparated: (config: string, separated: readonly string[]) =>
    call<{ ok: boolean }>("PUT", `/api/layout/${encodeURIComponent(config)}/groups`, { separated }),
};
