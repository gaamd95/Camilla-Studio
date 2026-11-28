import { existsSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { camillaUrl } from "../settings.ts";
import type { LoadedSettings } from "../settings.ts";
import { isLanExposed, isSameOrigin } from "../wsProxy.ts";
import { CamillaProcess, CamillaProcessError } from "./camillaProcess.ts";
import type { CamillaProcessOptions } from "./camillaProcess.ts";
import { autostartInfo } from "./autostart.ts";
import type { AutostartEnv } from "./autostart.ts";
import type { ConfigFiles } from "./configFiles.ts";
import { EditLock } from "./editLock.ts";
import { registerOfflineDevices } from "./offlineDevices.ts";
import { RemoteAccess } from "./remoteAccess.ts";
import { tailFile } from "./logFiles.ts";
import { StateStore } from "./stateStore.ts";
import { UpdateCheck } from "./updateCheck.ts";
import { SelfUpdate, SelfUpdateError } from "./selfUpdate.ts";
import type { SelfUpdateOptions } from "./selfUpdate.ts";
import type { UpdateCheckOptions } from "./updateCheck.ts";
import { NowPlaying } from "./nowPlaying.ts";
import type { NowPlayingOptions } from "./nowPlaying.ts";
import { registerNowPlaying } from "./nowPlayingRoutes.ts";
import { VolumeSync, VolumeSyncError } from "./volumeSync.ts";
import type { VolumeSyncOptions } from "./volumeSync.ts";
import { msg } from "../i18n.ts";

export interface SystemOptions {
  loaded: LoadedSettings;
  rootDir: string;
  version: string;
  /** Chiude il processo di Studio (lo fornisce index.ts). Senza, "Spegni Studio" non è disponibile. */
  requestExit?: () => void;
  /** Chiude Studio e lo riavvia, lasciando acceso CamillaDSP (lo fornisce index.ts): serve ad "Aggiorna ora". */
  requestRestart?: () => void;
  /** Stato condiviso (data/state.json), accesso remoto e blocco modifiche creati da buildApp. */
  state?: StateStore;
  access?: RemoteAccess;
  editLock?: EditLock;
  /** File di config (registerConfigFiles): servono a cambiare i dispositivi a CamillaDSP spento. */
  configFiles?: ConfigFiles;
  /** Solo per i test. */
  platform?: NodeJS.Platform;
  volumeSync?: Partial<VolumeSyncOptions>;
  nowPlaying?: Partial<NowPlayingOptions>;
  camillaProcess?: Partial<CamillaProcessOptions>;
  autostart?: AutostartEnv;
  /**
   * Controllo aggiornamenti (fetch, orologio, timer sostituibili nei test). I controlli automatici
   * partono solo con autoStart: false (cioè da index.ts) e mai sotto vitest, salvo `schedule: true`.
   */
  updateCheck?: Partial<UpdateCheckOptions>;
  /** "Aggiorna ora" (comandi sostituibili nei test). */
  selfUpdate?: Partial<SelfUpdateOptions>;
  /**
   * true (default, usato dai test): i servizi partono in onReady. index.ts usa false e chiama
   * startServices() solo dopo listen(), così una seconda istanza che fallisce con EADDRINUSE
   * non tocca mai CamillaDSP.
   */
  autoStart?: boolean;
}

export interface SystemServices {
  volumeSync: VolumeSync;
  nowPlaying: NowPlaying;
  camillaProcess: CamillaProcess;
  updateCheck: UpdateCheck;
  dataDir: string;
  /** Avvia sincronizzazione volume e processo CamillaDSP (da chiamare dopo che la porta HTTP è legata). */
  startServices: () => Promise<void>;
}

/**
 * Sezione "Sistema": sincronizzazione del volume di sistema, gestione del processo
 * CamillaDSP, log e spegnimento di Studio. Tutto sotto /api/system.
 */
export function registerSystem(app: FastifyInstance, options: SystemOptions): SystemServices {
  const { loaded, rootDir } = options;
  const platform = options.platform ?? process.platform;
  const dataDir = path.join(rootDir, "data");
  const upstream = camillaUrl(loaded.settings);
  const startedAt = Date.now();
  const log = {
    info: (message: string) => app.log.info(message),
    warn: (message: string) => app.log.warn(message),
  };

  const state = options.state ?? new StateStore(dataDir, log.warn);
  const bindAddress = () => options.access?.bindAddress ?? loaded.settings.bind_address;
  const volumeSync = new VolumeSync({
    camillaUrl: upstream,
    settings: loaded.settings.volume_sync,
    state,
    platform,
    log,
    ...options.volumeSync,
  });
  const nowPlaying = new NowPlaying({ platform, log, ...options.nowPlaying });
  registerNowPlaying(app, nowPlaying);
  const camillaProcess = new CamillaProcess({
    settings: loaded.settings.camilladsp,
    camillaUrl: upstream,
    logFile: path.join(dataDir, "camilladsp.log"),
    pidFile: path.join(dataDir, "camilladsp.pid"),
    // Sicurezza: CamillaDSP nasce muto se il volume sync lo richiede (vedi VolumeSync).
    statefilePath: loaded.settings.statefile_path,
    muteOnStart: () => volumeSync.wantsStartupMute(),
    muteFaderIndex: () => volumeSync.faderIndex,
    log,
    ...options.camillaProcess,
  });

  const updateCheck = new UpdateCheck({
    currentVersion: options.version,
    state,
    log,
    schedule: options.autoStart === false && !process.env.VITEST,
    ...options.updateCheck,
  });

  /** Alla chiusura il CamillaDSP gestito viene fermato, salvo richiesta esplicita di lasciarlo acceso. */
  let stopCamillaOnClose = true;

  const selfUpdate = new SelfUpdate({
    rootDir,
    requestRestart: options.requestRestart
      ? () => {
          // riavvio per aggiornamento: CamillaDSP resta acceso, la musica non si ferma
          stopCamillaOnClose = false;
          options.requestRestart?.();
        }
      : undefined,
    ...options.selfUpdate,
  });

  const logs: Record<string, { label: string; file: string }> = {
    camilladsp: { label: "CamillaDSP (avviato da Studio)", file: camillaProcess.logFile },
    studio: { label: "Camilla Studio (avvio nascosto)", file: path.join(dataDir, "studio.log") },
  };

  const startServices = async () => {
    volumeSync.start();
    updateCheck.start();
    nowPlaying.start();
    await camillaProcess.init();
  };
  if (options.autoStart !== false) app.addHook("onReady", startServices);
  app.addHook("onClose", async () => {
    volumeSync.stop();
    updateCheck.stop();
    nowPlaying.stop();
    await camillaProcess.shutdown(stopCamillaOnClose);
  });

  // Le azioni cambiano lo stato del PC: come per /ws, niente richieste da pagine di altri siti.
  const sameOriginOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      await reply.code(403).send({ error: msg(request, "origin non consentita") });
    }
  };

  const snapshot = async (request?: FastifyRequest) => {
    return {
      platform,
      studio: {
        pid: process.pid,
        version: options.version,
        uptime_s: Math.round((Date.now() - startedAt) / 1000),
        can_shutdown: options.requestExit !== undefined,
        bind_address: bindAddress(),
        // chi è in rete (e supera il PIN, se c'è) può pilotare CamillaDSP
        lan_exposed: isLanExposed(bindAddress()),
        edit_locked: options.editLock?.locked ?? false,
      },
      volume_sync: ((v) => ({ ...v, error: v.error === null ? null : msg(request, v.error) }))(volumeSync.status()),
      camilladsp: ((c) => ({ ...c, error: c.error === null ? null : msg(request, c.error) }))(await camillaProcess.status()),
      logs: Object.entries(logs).map(([id, entry]) => ({
        id,
        label: msg(request, entry.label),
        exists: existsSync(entry.file),
      })),
      autostart: autostartInfo(platform, rootDir, options.autostart),
      update: ((u) => ({ ...u, error: u.error === null ? null : msg(request, u.error) }))(updateCheck.status()),
      self_update: ((s) => ({
        ...s,
        reason: s.reason === null ? null : msg(request, s.reason),
        error: s.error === null ? null : msg(request, s.error),
      }))(await selfUpdate.status()),
    };
  };

  app.get<{ Querystring: { watch?: string } }>("/api/system", async (request) => {
    // watch=1: la vista Sistema è aperta, il volume di Windows va letto anche a funzione spenta
    if (request.query.watch === "1") volumeSync.watch();
    return snapshot(request);
  });

  app.post<{ Body: unknown }>(
    "/api/system/volume-sync",
    { preHandler: sameOriginOnly },
    async (request, reply) => {
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return reply.code(400).send({ error: msg(request, "corpo JSON mancante") });
      }
      const { enabled, db_min, db_max, mute_until_synced, bidirectional } = body as Record<string, unknown>;
      try {
        volumeSync.configure({
          enabled: enabled as boolean | undefined,
          db_min: db_min as number | undefined,
          db_max: db_max as number | undefined,
          mute_until_synced: mute_until_synced as boolean | undefined,
          bidirectional: bidirectional as boolean | undefined,
        });
      } catch (err) {
        if (err instanceof VolumeSyncError) return reply.code(400).send({ error: msg(request, err.message) });
        throw err;
      }
      return snapshot(request);
    },
  );

  // "Togli mute": decisione manuale quando il volume di Windows non è stato letto.
  app.post("/api/system/volume-sync/unmute", { preHandler: sameOriginOnly }, async (request, reply) => {
    try {
      if (volumeSync.canUnmuteOffline()) await volumeSync.unmuteOffline();
      else volumeSync.unmute();
    } catch (err) {
      if (err instanceof VolumeSyncError) return reply.code(409).send({ error: msg(request, err.message) });
      throw err;
    }
    return snapshot(request);
  });

  // Controllo aggiornamenti: interruttore e "Controlla ora".
  app.post<{ Body: unknown }>(
    "/api/system/update-check",
    { preHandler: sameOriginOnly },
    async (request, reply) => {
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return reply.code(400).send({ error: msg(request, "corpo JSON mancante") });
      }
      const { enabled, check_now } = body as Record<string, unknown>;
      if ((enabled !== undefined && typeof enabled !== "boolean") || (check_now !== undefined && typeof check_now !== "boolean")) {
        return reply.code(400).send({ error: msg(request, "enabled e check_now devono essere true o false") });
      }
      if (enabled !== undefined) updateCheck.setEnabled(enabled);
      if (check_now === true) await updateCheck.checkNow();
      return snapshot(request);
    },
  );

  // "Aggiorna ora": installa la versione trovata dal controllo aggiornamenti e riavvia Studio.
  app.post<{ Body: unknown }>(
    "/api/system/update-install",
    { preHandler: sameOriginOnly },
    async (request, reply) => {
      const latest = updateCheck.status();
      if (!latest.available || !latest.latest) {
        return reply.code(409).send({ error: msg(request, "nessuna versione nuova da installare") });
      }
      try {
        await selfUpdate.start(latest.latest);
      } catch (err) {
        if (err instanceof SelfUpdateError) return reply.code(409).send({ error: msg(request, err.message) });
        throw err;
      }
      return snapshot(request);
    },
  );

  for (const action of ["start", "stop", "restart"] as const) {
    app.post(`/api/system/camilladsp/${action}`, { preHandler: sameOriginOnly }, async (request, reply) => {
      try {
        await camillaProcess[action]();
      } catch (err) {
        if (err instanceof CamillaProcessError) return reply.code(409).send({ error: msg(request, err.message) });
        throw err;
      }
      return snapshot(request);
    });
  }

  if (options.configFiles) {
    registerOfflineDevices(app, { loaded, camillaProcess, configFiles: options.configFiles, state, sameOriginOnly });
  }

  app.get<{ Params: { id: string }; Querystring: { lines?: string } }>(
    "/api/system/logs/:id",
    async (request, reply) => {
      const entry = Object.hasOwn(logs, request.params.id) ? logs[request.params.id] : undefined;
      if (!entry) return reply.code(404).send({ error: msg(request, "log sconosciuto") });
      const lines = Math.min(2000, Math.max(1, Number.parseInt(request.query.lines ?? "", 10) || 300));
      return { id: request.params.id, label: msg(request, entry.label), ...tailFile(entry.file, lines) };
    },
  );

  app.post<{ Body: unknown }>(
    "/api/system/shutdown",
    { preHandler: sameOriginOnly },
    async (request, reply) => {
      const requestExit = options.requestExit;
      if (!requestExit) {
        return reply.code(501).send({ error: msg(request, "spegnimento non disponibile in questa modalità") });
      }
      const body = (request.body ?? {}) as Record<string, unknown>;
      // CamillaDSP si ferma solo se lo ha avviato Studio e l'utente lo ha chiesto espressamente.
      stopCamillaOnClose = body.stop_camilladsp === true && camillaProcess.owned;
      const answer = { ok: true, camilladsp_stopped: stopCamillaOnClose };
      // si lascia partire la risposta prima di chiudere
      setTimeout(requestExit, 150);
      return answer;
    },
  );

  return { volumeSync, nowPlaying, camillaProcess, updateCheck, dataDir, startServices };
}
