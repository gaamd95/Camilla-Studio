import { t, withLang } from "../i18n/index.ts";
/** Client REST della sezione "Sistema" (/api/system). I tipi ricalcano server/services. */

export interface VolumeSyncStatus {
  available: boolean;
  /** Origine del volume di sistema: Windows, Linux (PipeWire/PulseAudio tramite pactl) o macOS (CoreAudio). */
  backend: "windows" | "pulse" | "coreaudio" | null;
  enabled: boolean;
  db_min: number;
  db_max: number;
  target: string;
  mute_until_synced: boolean;
  bidirectional: boolean;
  /** off = nessun mute automatico; timeout/muted-waiting = il suono è in mute di sicurezza. */
  safety: "off" | "muted-waiting" | "synced" | "timeout" | "manual";
  /** Il suono può essere rimasto in mute di sicurezza: "Togli mute" funziona anche a sync spenta. */
  muted_by_safety: boolean;
  reader: "stopped" | "running" | "restarting";
  windows: { scalar: number; percent: number; muted: boolean; device: string | null } | null;
  db: number | null;
  camilla_connected: boolean;
  last_sent: { db: number | null; muted: boolean | null; at: number } | null;
  error: string | null;
}

/** Nome del sistema da cui arriva il volume (è un nome proprio: non si traduce). */
export function volumeSystemName(backend: VolumeSyncStatus["backend"] | undefined): string {
  return backend === "pulse" ? "Linux" : backend === "coreaudio" ? "macOS" : "Windows";
}

/** Motivo per cui il CamillaDSP gestito si è chiuso, riconosciuto dal suo log (server/services/startupError.ts). */
export type StartupErrorKind = "device" | "device_format" | "coeff_file" | "config_missing" | "config_invalid" | "port_in_use" | "unknown";

export interface StartupError {
  kind: StartupErrorKind;
  /** Riga originale del log. */
  detail: string;
  side?: "capture" | "playback";
  device?: string;
  /** Dispositivi che CamillaDSP dice di avere trovato (es. i driver ASIO installati). */
  available?: string[];
  file?: string;
  at?: number;
}

export type CamillaProcessState = "managed" | "attached" | "waiting" | "stopped";

export interface CamillaProcessStatus {
  manage: boolean;
  state: CamillaProcessState;
  pid: number | null;
  started_at: number | null;
  uptime_s: number | null;
  restarts: number;
  last_exit: { code: number | null; signal: string | null; at: number } | null;
  retry_at: number | null;
  exe: string;
  args: string[];
  /** Argomenti con cui camilladsp viene davvero avviato (senza la config se vale lo statefile). */
  launch_args: string[];
  /** Config che verrà caricata al prossimo avvio (solo con manage: true). */
  next_config: {
    path: string | null;
    source: "statefile" | "args" | null;
    warning: "state_config_missing" | "no_config" | null;
    statefile_config: string | null;
  } | null;
  /** Perché CamillaDSP si è chiuso (null se è partito bene o se è avviato da fuori). */
  startup_error: StartupError | null;
  error: string | null;
}

export interface UpdateStatus {
  enabled: boolean;
  /** Spento da STUDIO_NO_UPDATE_CHECK=1. */
  forced_off: boolean;
  current: string;
  latest: string | null;
  available: boolean;
  url: string | null;
  published_at: string | null;
  checked_at: number | null;
  checking: boolean;
  error: string | null;
}

export type SelfUpdateStep = "fetch" | "checkout" | "deps" | "build" | "restart";

/** "Aggiorna ora" (server/services/selfUpdate.ts). */
export interface SelfUpdateStatus {
  supported: boolean;
  reason: string | null;
  state: "idle" | "running" | "restarting" | "failed";
  step: SelfUpdateStep | null;
  target: string | null;
  error: string | null;
  log: string[];
}

export interface SystemStatus {
  platform: string;
  studio: {
    pid: number;
    version: string;
    uptime_s: number;
    can_shutdown: boolean;
    bind_address: string;
    /** Studio ascolta oltre il PC locale e non ha autenticazione. */
    lan_exposed: boolean;
    edit_locked?: boolean;
  };
  volume_sync: VolumeSyncStatus;
  camilladsp: CamillaProcessStatus;
  logs: Array<{ id: string; label: string; exists: boolean }>;
  autostart: {
    /** windows: collegamento in Esecuzione automatica; systemd: servizio utente; launchd: LaunchAgent. */
    kind: "windows" | "systemd" | "launchd" | null;
    supported: boolean;
    installed: boolean;
    install_script: string;
    uninstall_script: string;
    launcher: string;
  };
  update: UpdateStatus;
  /** Assente con un server di Studio più vecchio. */
  self_update?: SelfUpdateStatus;
}

export interface DeviceSummary {
  type: string | null;
  device: string | null;
  channels: number | null;
  format: string | null;
}

export interface CachedDeviceList {
  devices: Array<{ value: string; label: string }>;
  at: number;
}

/** GET /api/system/camilladsp/devices: dispositivi della config attiva, da cambiare a CamillaDSP spento. */
export interface OfflineDevicesInfo {
  manage: boolean;
  connected: boolean;
  config: { path: string; name: string; extensionless: boolean } | null;
  reason: "no_config" | "missing" | "outside_config_dir" | "unreadable" | null;
  capture: DeviceSummary | null;
  playback: DeviceSummary | null;
  types: string[];
  cache: Record<"capture" | "playback", Record<string, CachedDeviceList>>;
  startup_error: StartupError | null;
}

export interface OfflineDevicePatch {
  type: string;
  device: string | null;
}

export interface LogTail {
  id: string;
  label: string;
  exists: boolean;
  size: number;
  truncated: boolean;
  text: string;
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, withLang({
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // risposta senza JSON
  }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error;
    throw new Error(message ?? t("Richiesta non riuscita ({code})", { code: response.status }));
  }
  return data as T;
}

export const systemApi = {
  /** watch: tiene accesa la lettura del volume di sistema anche a sincronizzazione spenta. */
  status: (watch = false) => request<SystemStatus>(watch ? "/api/system?watch=1" : "/api/system"),
  setVolumeSync: (patch: {
    enabled?: boolean;
    db_min?: number;
    db_max?: number;
    mute_until_synced?: boolean;
    bidirectional?: boolean;
  }) => request<SystemStatus>("/api/system/volume-sync", patch),
  /** Toglie a mano il mute di sicurezza (volume di sistema non sincronizzato). */
  unmute: () => request<SystemStatus>("/api/system/volume-sync/unmute", {}),
  camilla: (action: "start" | "stop" | "restart") =>
    request<SystemStatus>(`/api/system/camilladsp/${action}`, {}),
  /** Controllo aggiornamenti: interruttore e/o controllo immediato. */
  updateCheck: (body: { enabled?: boolean; check_now?: boolean }) =>
    request<SystemStatus>("/api/system/update-check", body),
  updateInstall: () => request<SystemStatus>("/api/system/update-install", {}),
  /** Dispositivi della config attiva (anche a CamillaDSP spento). */
  offlineDevices: () => request<OfflineDevicesInfo>("/api/system/camilladsp/devices"),
  /** Scrive i dispositivi nella config attiva e riavvia il CamillaDSP gestito. */
  saveOfflineDevices: (body: { capture?: OfflineDevicePatch; playback?: OfflineDevicePatch }) =>
    request<OfflineDevicesInfo & { saved: { name: string; backup: string | null }; restarted: boolean }>(
      "/api/system/camilladsp/devices",
      body,
    ),
  /** Ricorda un elenco di dispositivi letto da CamillaDSP, per quando sarà spento. */
  cacheDevices: (side: "capture" | "playback", type: string, devices: Array<{ value: string; label: string }>) =>
    request<{ ok: boolean }>("/api/system/device-cache", { side, type, devices }),
  log: (id: string, lines = 400) =>
    request<LogTail>(`/api/system/logs/${encodeURIComponent(id)}?lines=${lines}`),
  shutdown: (stopCamilla: boolean) =>
    request<{ ok: boolean; camilladsp_stopped: boolean }>("/api/system/shutdown", {
      stop_camilladsp: stopCamilla,
    }),
};

export type RemoteMode = "local" | "lan" | "allowlist";

export interface RemoteAccessStatus {
  mode: RemoteMode;
  allowed_ips: string[];
  pin_set: boolean;
  bind_address: string;
  port: number;
  exposed: boolean;
  lan_urls: string[];
  client_ip: string;
  client_is_local: boolean;
}

export const remoteApi = {
  get: () => request<RemoteAccessStatus>("/api/system/remote-access"),
  /** pin: undefined = invariato, null = toglie il PIN. */
  set: (body: { mode: RemoteMode; allowed_ips: string[]; pin?: string | null }) =>
    request<RemoteAccessStatus>("/api/system/remote-access", body),
  authStatus: () => request<{ pin_required: boolean; authenticated: boolean }>("/api/auth/status"),
  login: (pin: string) => request<{ ok: boolean }>("/api/auth/login", { pin }),
};
