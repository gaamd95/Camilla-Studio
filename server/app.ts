import type { AddressInfo, Socket } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { LogController } from "fastify";
import type { FastifyInstance } from "fastify";
import { registerFirRoute } from "./firRoute.ts";
import { camillaUrl, publicSettings } from "./settings.ts";
import type { LoadedSettings } from "./settings.ts";
import { registerConfigFiles } from "./services/configRoutes.ts";
import { registerLayout } from "./services/layoutRoutes.ts";
import { registerAccessRoutes } from "./services/accessRoutes.ts";
import { EditLock, isLockedRoute } from "./services/editLock.ts";
import { RemoteAccess, isLoopback } from "./services/remoteAccess.ts";
import { relisten } from "./services/relisten.ts";
import { StateStore } from "./services/stateStore.ts";
import { registerSystem } from "./services/system.ts";
import { allowedHosts, isAllowedHost, registerWsProxy } from "./wsProxy.ts";
import type { HostSource } from "./wsProxy.ts";
import { msg } from "./i18n.ts";

export interface AppOptions {
  loaded: LoadedSettings;
  /** Radice del progetto (dove stanno package.json e dist/). */
  rootDir: string;
  logger?: boolean;
  /** Chiude il processo di Studio: usato da "Spegni Studio" (vista Sistema). */
  requestExit?: () => void;
  /** Chiude Studio e lo riavvia lasciando acceso CamillaDSP: usato da "Aggiorna ora". */
  requestRestart?: () => void;
  /** Solo per i test: nome del PC e interfacce di rete usati per la lista dei Host consentiti. */
  hostSource?: HostSource;
  /** Solo per i test: porta attesa nell'header Host (default: `port` di studio.yml). */
  hostPort?: () => number;
  /** Solo per i test: sostituisce il re-bind del listener HTTP. */
  relisten?: (host: string) => Promise<void>;
  /** Vedi SystemOptions.autoStart: index.ts lo mette a false e avvia i servizi dopo listen(). */
  autoStart?: boolean;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Avvia i servizi di sistema (solo se buildApp è stato chiamato con autoStart: false). */
    startServices: () => Promise<void>;
    /** Indirizzo di ascolto effettivo (data/state.json se impostato dalla vista Sistema, altrimenti studio.yml). */
    bindAddress: () => string;
  }
}

function readVersion(rootDir: string): string {
  try {
    return JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8")).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { loaded, rootDir } = options;
  const app = Fastify({
    logger: options.logger === false ? false : { level: "info" },
    // niente riga di log per ogni richiesta: la vista Sistema interroga lo stato di continuo
    logController: new LogController({ disableRequestLogging: true }),
  });
  const version = readVersion(rootDir);
  const startedAt = Date.now();
  const state = new StateStore(path.join(rootDir, "data"), (m) => app.log.warn(m));
  const editLock = new EditLock(state);
  const access = new RemoteAccess(state, loaded.settings.bind_address);

  // Accesso da altri dispositivi: IP consentiti e PIN valgono per ogni route (statici compresi: l'interfaccia
  // senza PIN non mostra nulla) e per /ws. Il PIN protegge solo /api e /ws, così la pagina può chiederlo.
  app.addHook("onRequest", async (request, reply) => {
    const ip = request.socket.remoteAddress;
    if (!access.isAllowedIp(ip)) return reply.code(403).send({ error: msg(request, "indirizzo non consentito") });
    const p = (request.raw.url ?? "/").split("?")[0];
    const guarded = p === "/api" || p.startsWith("/api/") || p === "/ws" || p.startsWith("/ws/");
    const open = p === "/api/health" || p === "/api/auth/status" || p === "/api/auth/login";
    if (guarded && !open && !access.isAuthenticated(ip, request.headers.cookie)) {
      return reply.code(401).send({ error: msg(request, "PIN richiesto"), pin_required: true });
    }
  });

  // Anti DNS-rebinding: tutte le /api (e /ws, in registerWsProxy) rispondono solo ai Host noti (anche le GET, che
  // altrimenti permetterebbero a un sito esterno di leggere config e file del PC).
  const hostsByPort = new Map<string, Set<string>>();
  const hostsFor = () => {
    const port = options.hostPort?.() ?? loaded.settings.port;
    const key = `${port}|${access.bindAddress}`;
    let set = hostsByPort.get(key);
    if (!set) {
      set = allowedHosts({ ...loaded.settings, bind_address: access.bindAddress, port }, options.hostSource);
      hostsByPort.set(key, set);
    }
    return set;
  };
  app.addHook("onRequest", async (request, reply) => {
    const url = request.raw.url ?? "/";
    const guarded = url === "/api" || url.startsWith("/api/");
    if (guarded && !isAllowedHost(request.headers.host, hostsFor())) {
      await reply.code(403).send({ error: msg(request, "host non consentito") });
    }
  });

  // Blocco modifiche: le route REST che scrivono rispondono 423 (il proxy /ws filtra i comandi).
  app.addHook("onRequest", async (request, reply) => {
    if (editLock.locked && isLockedRoute(request.method, request.raw.url ?? "/")) {
      return reply.code(423).send({ error: msg(request, "Modifiche bloccate") });
    }
  });

  await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024 * 1024 } });
  registerWsProxy(app, camillaUrl(loaded.settings), (host) => isAllowedHost(host, hostsFor()), () => editLock.locked);

  const sockets = new Set<Socket>();
  app.server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  registerAccessRoutes(app, {
    access,
    editLock,
    port: () => (app.server.address() as AddressInfo | null)?.port ?? options.hostPort?.() ?? loaded.settings.port,
    relisten: options.relisten ?? ((host) => relisten(app.server, host)),
    dropRemote: (all) => {
      for (const s of sockets) {
        if (!isLoopback(s.remoteAddress) && (all || !access.isAllowedIp(s.remoteAddress))) s.destroy();
      }
    },
    hostSource: options.hostSource,
  });

  app.get("/api/health", async () => ({
    status: "ok",
    name: "camilla-studio",
    version,
    uptime_s: Math.round((Date.now() - startedAt) / 1000),
  }));

  app.get("/api/settings", async () => publicSettings(loaded));
  registerFirRoute(app, loaded.settings);

  const configFiles = registerConfigFiles(app, loaded, rootDir);
  registerLayout(app, rootDir);
  const system = registerSystem(app, {
    loaded,
    rootDir,
    version,
    requestExit: options.requestExit,
    requestRestart: options.requestRestart,
    state,
    access,
    editLock,
    configFiles,
    autoStart: options.autoStart,
  });
  app.decorate("startServices", system.startServices);
  app.decorate("bindAddress", () => access.bindAddress);

  const distDir = path.join(rootDir, "dist");
  const hasBuild = existsSync(path.join(distDir, "index.html"));
  if (hasBuild) {
    await app.register(fastifyStatic, { root: distDir });
  } else {
    app.log.warn("dist/ non trovata: esegui `npm.cmd run build` per generare l'interfaccia.");
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.raw.url ?? "/";
    const isApi = url === "/api" || url.startsWith("/api/") || url.startsWith("/ws");
    if (isApi || request.method !== "GET") {
      return reply.code(404).send({ error: msg(request, "non trovato") });
    }
    if (hasBuild) return reply.sendFile("index.html");
    return reply
      .code(503)
      .type("text/plain; charset=utf-8")
      .send(msg(request, "Interfaccia non ancora compilata. Esegui: npm.cmd run build"));
  });

  return app;
}
