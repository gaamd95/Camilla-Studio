import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isSameOrigin } from "../wsProxy.ts";
import type { HostSource } from "../wsProxy.ts";
import type { EditLock } from "./editLock.ts";
import { AUTH_COOKIE, PinThrottle, RemoteAccessError, isLoopback, lanIPv4, normalizeIp, validateRemoteInput } from "./remoteAccess.ts";
import type { RemoteAccess } from "./remoteAccess.ts";
import { msg } from "../i18n.ts";

export interface AccessRoutesOptions {
  access: RemoteAccess;
  editLock: EditLock;
  /** Porta su cui Studio sta ascoltando. */
  port: () => number;
  /** Riapre il listener HTTP sul nuovo indirizzo (vedi relisten.ts). */
  relisten: (host: string) => Promise<void>;
  /** Chiude le connessioni non locali (tutte, oppure solo quelle non più consentite). */
  dropRemote: (all: boolean) => void;
  hostSource?: Pick<HostSource, "interfaces">;
  /** Solo per i test. */
  throttle?: PinThrottle;
}

const COOKIE_MAX_AGE = 30 * 24 * 3600;

/** Lucchetto globale (/api/system/edit-lock), accesso remoto (/api/system/remote-access) e PIN (/api/auth). */
export function registerAccessRoutes(app: FastifyInstance, options: AccessRoutesOptions): void {
  const { access, editLock } = options;
  const throttle = options.throttle ?? new PinThrottle();

  const sameOriginOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      await reply.code(403).send({ error: msg(request, "origin non consentita") });
    }
  };

  app.get("/api/system/edit-lock", async () => ({ locked: editLock.locked }));

  app.post<{ Body: unknown }>("/api/system/edit-lock", { preHandler: sameOriginOnly }, async (request, reply) => {
    const locked = (request.body as { locked?: unknown } | null)?.locked;
    if (typeof locked !== "boolean") return reply.code(400).send({ error: msg(request, "campo locked mancante") });
    editLock.set(locked);
    return { locked: editLock.locked };
  });

  // ---- PIN ----
  app.get("/api/auth/status", async (request) => {
    const ip = request.socket.remoteAddress;
    const required = !isLoopback(ip) && access.pinSet;
    return { pin_required: required, authenticated: access.isAuthenticated(ip, request.headers.cookie) };
  });

  app.post<{ Body: unknown }>("/api/auth/login", { preHandler: sameOriginOnly }, async (request, reply) => {
    const ip = normalizeIp(request.socket.remoteAddress);
    if (throttle.blocked(ip)) return reply.code(429).send({ error: msg(request, "Troppi tentativi: riprova tra un minuto") });
    const pin = (request.body as { pin?: unknown } | null)?.pin;
    const token = access.authToken();
    if (!token) return { ok: true };
    if (typeof pin !== "string" || !access.verifyPin(pin)) {
      throttle.fail(ip);
      return reply.code(401).send({ error: msg(request, "PIN errato") });
    }
    throttle.reset(ip);
    void reply.header("set-cookie", `${AUTH_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`);
    return { ok: true };
  });

  app.post("/api/auth/logout", { preHandler: sameOriginOnly }, async (_request, reply) => {
    void reply.header("set-cookie", `${AUTH_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return { ok: true };
  });

  // ---- Accesso remoto ----
  const snapshot = (request: FastifyRequest) => {
    const port = options.port();
    const ip = normalizeIp(request.socket.remoteAddress);
    return {
      mode: access.mode,
      allowed_ips: access.allowedIps,
      pin_set: access.pinSet,
      bind_address: access.bindAddress,
      port,
      exposed: access.exposed,
      lan_urls: lanIPv4(options.hostSource?.interfaces).map((a) => `http://${a}:${port}`),
      client_ip: ip,
      client_is_local: isLoopback(ip),
    };
  };

  app.get("/api/system/remote-access", async (request) => snapshot(request));

  app.post<{ Body: unknown }>("/api/system/remote-access", { preHandler: sameOriginOnly }, async (request, reply) => {
    // si cambia solo dal PC: un dispositivo remoto non deve poter allargare (o chiudersi fuori da) l'accesso
    if (!isLoopback(request.socket.remoteAddress)) {
      return reply.code(403).send({ error: msg(request, "L'accesso remoto si modifica solo dal PC su cui gira Studio") });
    }
    let input;
    try {
      input = validateRemoteInput(request.body);
    } catch (err) {
      if (err instanceof RemoteAccessError) return reply.code(400).send({ error: msg(request, err.message) });
      throw err;
    }
    const previousBind = access.bindAddress;
    const wasPin = access.authToken();
    const saved = access.snapshotState();
    access.apply(input);
    try {
      if (access.bindAddress !== previousBind) await options.relisten(access.bindAddress);
    } catch (err) {
      access.restoreState(saved);
      return reply.code(409).send({ error: msg(request, "Impossibile cambiare l'indirizzo di ascolto: {err}", { err: (err as Error).message }) });
    }
    // connessioni già aperte da dispositivi non più ammessi (o con un PIN che non vale più)
    options.dropRemote(access.authToken() !== wasPin);
    return snapshot(request);
  });
}
