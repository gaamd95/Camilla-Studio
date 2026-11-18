// Camilla Studio - dispositivi da cambiare a CamillaDSP spento.
//
// Se CamillaDSP non parte perché la config usa un dispositivo che non c'è (driver ASIO di un altro
// PC, scheda scollegata…), la pagina Dispositivi non può chiedergli nulla. Qui si modifica il file
// della config attiva (config_path dello statefile) e poi si riavvia il CamillaDSP gestito.

import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { LoadedSettings } from "../settings.ts";
import { msg } from "../i18n.ts";
import type { CamillaProcess } from "./camillaProcess.ts";
import { ConfigFiles, FileError, OFFLINE_DEVICE_TYPES, isExtensionlessName, stripLongPrefix } from "./configFiles.ts";
import type { DeviceSummary, OfflineDevicesPatch } from "./configFiles.ts";
import { readStatefileConfigPath } from "./statefile.ts";
import type { CachedDeviceList, StateStore } from "./stateStore.ts";
import type { StartupError } from "./startupError.ts";

type Side = "capture" | "playback";

/** Perché il modulo non si può usare: nessuna config, file mancante, fuori da config_dir, illeggibile. */
export type OfflineReason = "no_config" | "missing" | "outside_config_dir" | "unreadable";

export interface OfflineDevicesInfo {
  manage: boolean;
  /** CamillaDSP risponde: i dispositivi si cambiano dalla pagina Dispositivi normale. */
  connected: boolean;
  config: { path: string; name: string; extensionless: boolean } | null;
  reason: OfflineReason | null;
  capture: DeviceSummary | null;
  playback: DeviceSummary | null;
  /** Tipi che si possono scegliere a CamillaDSP spento. */
  types: string[];
  /** Ultimi elenchi di dispositivi letti da CamillaDSP, per lato e tipo. */
  cache: Record<Side, Record<string, CachedDeviceList>>;
  startup_error: StartupError | null;
}

export interface OfflineDevicesOptions {
  loaded: LoadedSettings;
  camillaProcess: CamillaProcess;
  configFiles: ConfigFiles;
  state: StateStore;
  sameOriginOnly: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

const MAX_CACHED_DEVICES = 200;
const MAX_TEXT = 300;
const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

export function registerOfflineDevices(app: FastifyInstance, o: OfflineDevicesOptions): void {
  const s = o.loaded.settings;

  /** Config attiva: quella che CamillaDSP caricherà al prossimo avvio (config_path dello statefile). */
  const activeConfig = async (): Promise<{ path: string | null; full: string | null; reason: OfflineReason | null }> => {
    const status = await o.camillaProcess.status();
    let p: string | null;
    let base: string;
    if (status.next_config) {
      p = status.next_config.path;
      // camilladsp gira con la cartella dell'eseguibile come cartella corrente
      base = path.dirname(s.camilladsp.exe);
    } else {
      p = readStatefileConfigPath(s.statefile_path) ?? null;
      base = s.config_dir;
    }
    if (!p) return { path: null, full: null, reason: "no_config" };
    const full = path.resolve(base, stripLongPrefix(p));
    if (!same(path.dirname(full), path.resolve(s.config_dir))) return { path: p, full, reason: "outside_config_dir" };
    return { path: p, full, reason: null };
  };

  const cache = (): Record<Side, Record<string, CachedDeviceList>> => {
    const c = o.state.get().device_cache ?? {};
    return { capture: c.capture ?? {}, playback: c.playback ?? {} };
  };

  const info = async (): Promise<OfflineDevicesInfo> => {
    const status = await o.camillaProcess.status();
    const connected = await o.camillaProcess.reachable();
    const active = await activeConfig();
    let reason = active.reason;
    let devices: { capture: DeviceSummary; playback: DeviceSummary } | null = null;
    const name = active.full ? path.basename(active.full) : null;
    if (!reason && name) {
      try {
        devices = o.configFiles.readDevices(name);
      } catch (err) {
        reason = err instanceof FileError && err.status === 404 ? "missing" : "unreadable";
      }
    }
    return {
      manage: status.manage,
      connected,
      config: active.path && name ? { path: active.path, name, extensionless: isExtensionlessName(name) } : null,
      reason,
      capture: devices?.capture ?? null,
      playback: devices?.playback ?? null,
      types: [...OFFLINE_DEVICE_TYPES],
      cache: cache(),
      startup_error: status.startup_error,
    };
  };

  app.get("/api/system/camilladsp/devices", async () => info());

  // Salva i dispositivi nella config attiva e (se Studio gestisce CamillaDSP) lo riavvia.
  // Sta sotto /api/system/camilladsp/: il blocco modifiche la ferma come avvio/arresto.
  app.post<{ Body: unknown }>(
    "/api/system/camilladsp/devices",
    { preHandler: o.sameOriginOnly },
    async (request, reply) => {
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return reply.code(400).send({ error: msg(request, "corpo JSON mancante") });
      }
      const { capture, playback, restart } = body as Record<string, unknown>;
      if (await o.camillaProcess.reachable()) {
        return reply
          .code(409)
          .send({ error: msg(request, "CamillaDSP è acceso: cambia i dispositivi dalla pagina Dispositivi") });
      }
      const active = await activeConfig();
      if (active.reason === "no_config" || !active.full) {
        return reply.code(409).send({ error: msg(request, "Nessuna config attiva: lo statefile non ne indica una") });
      }
      if (active.reason === "outside_config_dir") {
        return reply
          .code(409)
          .send({ error: msg(request, "La config attiva è fuori dalla cartella delle config: modificala a mano") });
      }
      const patch: OfflineDevicesPatch = {};
      if (capture !== undefined) patch.capture = capture as OfflineDevicesPatch["capture"];
      if (playback !== undefined) patch.playback = playback as OfflineDevicesPatch["playback"];
      let saved: { name: string; backup: string | null };
      try {
        saved = o.configFiles.updateDevices(path.basename(active.full), patch);
      } catch (err) {
        if (err instanceof FileError) return reply.code(err.status).send({ error: msg(request, err.message) });
        throw err;
      }
      app.log.info(`Dispositivi cambiati a CamillaDSP spento in ${saved.name} (backup: ${saved.backup ?? "nessuno"})`);
      let restarted = false;
      if (o.camillaProcess.manage && restart !== false) {
        await o.camillaProcess.restart();
        restarted = true;
      }
      return { ...(await info()), saved, restarted };
    },
  );

  // La pagina Dispositivi, a CamillaDSP acceso, manda qui gli elenchi letti: restano per quando sarà spento.
  app.post<{ Body: unknown }>("/api/system/device-cache", { preHandler: o.sameOriginOnly }, async (request, reply) => {
    const body = request.body as Record<string, unknown> | null;
    const side = body?.side;
    const type = body?.type;
    const list = body?.devices;
    if (
      (side !== "capture" && side !== "playback") ||
      typeof type !== "string" ||
      !/^[A-Za-z]{1,32}$/.test(type) ||
      !Array.isArray(list)
    ) {
      return reply.code(400).send({ error: msg(request, "elenco dei dispositivi non valido") });
    }
    const devices = list
      .filter(
        (d): d is { value: string; label: unknown } =>
          !!d && typeof d === "object" && typeof (d as { value?: unknown }).value === "string",
      )
      .slice(0, MAX_CACHED_DEVICES)
      .map((d) => ({
        value: d.value.slice(0, MAX_TEXT),
        label: (typeof d.label === "string" ? d.label : d.value).slice(0, MAX_TEXT),
      }));
    const current = cache();
    o.state.update({
      device_cache: { ...current, [side]: { ...current[side], [type]: { devices, at: Date.now() } } },
    });
    return { ok: true };
  });
}
