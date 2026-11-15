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
import { registerSystem } from "./services/system.ts";
import { allowedHosts, isAllowedHost, registerWsProxy } from "./wsProxy.ts";
import type { HostSource } from "./wsProxy.ts";

export interface AppOptions {
  loaded: LoadedSettings;
  /** Radice del progetto (dove stanno package.json e dist/). */
  rootDir: string;
  logger?: boolean;
  /** Chiude il processo di Studio: usato da "Spegni Studio" (vista Sistema). */
  requestExit?: () => void;
  /** Solo per i test: nome del PC e interfacce di rete usati per la lista dei Host consentiti. */
  hostSource?: HostSource;
  /** Solo per i test: porta attesa nell'header Host (default: `port` di studio.yml). */
  hostPort?: () => number;
  /** Vedi SystemOptions.autoStart: index.ts lo mette a false e avvia i servizi dopo listen(). */
  autoStart?: boolean;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Avvia i servizi di sistema (solo se buildApp è stato chiamato con autoStart: false). */
    startServices: () => Promise<void>;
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

  // Anti DNS-rebinding: tutte le /api (e /ws, in registerWsProxy) rispondono solo ai Host noti (anche le GET, che
  // altrimenti permetterebbero a un sito esterno di leggere config e file del PC).
  const hostsByPort = new Map<number, Set<string>>();
  const hostsFor = () => {
    const port = options.hostPort?.() ?? loaded.settings.port;
    let set = hostsByPort.get(port);
    if (!set) {
      set = allowedHosts({ ...loaded.settings, port }, options.hostSource);
      hostsByPort.set(port, set);
    }
    return set;
  };
  app.addHook("onRequest", async (request, reply) => {
    const url = request.raw.url ?? "/";
    const guarded = url === "/api" || url.startsWith("/api/");
    if (guarded && !isAllowedHost(request.headers.host, hostsFor())) {
      await reply.code(403).send({ error: "host non consentito" });
    }
  });

  await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024 * 1024 } });
  registerWsProxy(app, camillaUrl(loaded.settings), (host) => isAllowedHost(host, hostsFor()));

  app.get("/api/health", async () => ({
    status: "ok",
    name: "camilla-studio",
    version,
    uptime_s: Math.round((Date.now() - startedAt) / 1000),
  }));

  app.get("/api/settings", async () => publicSettings(loaded));
  registerFirRoute(app, loaded.settings);

  registerConfigFiles(app, loaded, rootDir);
  registerLayout(app, rootDir);
  const system = registerSystem(app, {
    loaded,
    rootDir,
    version,
    requestExit: options.requestExit,
    autoStart: options.autoStart,
  });
  app.decorate("startServices", system.startServices);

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
      return reply.code(404).send({ error: "non trovato" });
    }
    if (hasBuild) return reply.sendFile("index.html");
    return reply
      .code(503)
      .type("text/plain; charset=utf-8")
      .send("Interfaccia non ancora compilata. Esegui: npm.cmd run build");
  });

  return app;
}
