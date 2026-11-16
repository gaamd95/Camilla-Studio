import os from "node:os";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { commandOfMessage, isCommandAllowedWhenLocked, lockedReply } from "./services/editLock.ts";
import type { RawData } from "ws";
import { msg, langOf, type ServerLang } from "./i18n.ts";

/** Messaggi del browser tenuti in coda mentre la connessione a CamillaDSP si apre. */
const MAX_QUEUED_MESSAGES = 256;

/** Codici di chiusura usati verso il browser (range privato 4000-4999). */
export const CLOSE_UPSTREAM_UNAVAILABLE = 4502;
export const CLOSE_UPSTREAM_CLOSED = 4503;
export const CLOSE_QUEUE_OVERFLOW = 4429;

export interface ProxyLogger {
  warn: (details: object, message: string) => void;
}

/**
 * Collega un client browser a una connessione dedicata verso CamillaDSP e
 * inoltra i messaggi senza toccarli, in entrambe le direzioni.
 * Se uno dei due lati cade si chiude anche l'altro: a riconnettersi è il browser.
 */
export function bridge(
  client: WebSocket,
  upstreamUrl: string,
  log: ProxyLogger,
  isLocked: () => boolean = () => false,
  lang: ServerLang = "it",
): void {
  const reason = (it: string) => msg({ headers: { "x-studio-lang": lang } }, it);
  const upstream = new WebSocket(upstreamUrl, { perMessageDeflate: false, handshakeTimeout: 5000 });
  const queue: Array<{ data: RawData; isBinary: boolean }> = [];
  let closed = false;
  // Le risposte di CamillaDSP non hanno id: il browser le abbina per ordine. I comandi rifiutati per il
  // blocco modifiche ricevono la loro risposta locale, ma sempre nella posizione giusta della coda.
  const slots: Array<{ forwarded: boolean; reply: { data: RawData | string; isBinary: boolean } | null }> = [];
  const flush = () => {
    while (slots.length > 0 && slots[0].reply) {
      const { data, isBinary } = slots.shift()!.reply!;
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
    }
  };

  const closeBoth = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    queue.length = 0;
    if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
      client.close(code, reason);
    }
    if (upstream.readyState === WebSocket.OPEN) upstream.close();
    else if (upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
  };

  upstream.on("open", () => {
    for (const { data, isBinary } of queue) upstream.send(data, { binary: isBinary });
    queue.length = 0;
  });
  upstream.on("message", (data, isBinary) => {
    const slot = slots.find((s) => s.forwarded && !s.reply);
    if (!slot) {
      // non sollecitato: si inoltra così com'è
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
      return;
    }
    slot.reply = { data, isBinary };
    flush();
  });
  upstream.on("close", () => closeBoth(CLOSE_UPSTREAM_CLOSED, "CamillaDSP ha chiuso la connessione"));
  upstream.on("error", (err) => {
    if (closed) return;
    log.warn({ err: err.message, upstreamUrl }, "connessione a CamillaDSP non riuscita");
    closeBoth(CLOSE_UPSTREAM_UNAVAILABLE, reason("CamillaDSP non raggiungibile"));
  });

  client.on("message", (data, isBinary) => {
    if (closed) return;
    if (isLocked()) {
      const command = isBinary ? null : commandOfMessage(data.toString());
      if (command === null || !isCommandAllowedWhenLocked(command)) {
        slots.push({ forwarded: false, reply: { data: lockedReply(command), isBinary: false } });
        flush();
        return;
      }
    }
    slots.push({ forwarded: true, reply: null });
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary });
    } else if (queue.length < MAX_QUEUED_MESSAGES) {
      queue.push({ data, isBinary });
    } else {
      closeBoth(CLOSE_QUEUE_OVERFLOW, reason("troppi messaggi in attesa"));
    }
  });
  client.on("close", () => closeBoth(1000, "client chiuso"));
  client.on("error", (err) => {
    log.warn({ err: err.message }, "errore sul websocket del client");
    closeBoth(1011, "errore del client");
  });
}

/**
 * Una pagina di un altro sito non deve poter pilotare CamillaDSP passando dal
 * browser dell'utente: si accettano solo richieste senza Origin (strumenti,
 * script) o con Origin uguale all'host a cui ci si è collegati.
 */
export function isSameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export interface HostSource {
  hostname: () => string;
  interfaces: () => ReturnType<typeof os.networkInterfaces>;
}

const OS_SOURCE: HostSource = { hostname: () => os.hostname(), interfaces: () => os.networkInterfaces() };

const bracket = (host: string) => (host.includes(":") && !host.startsWith("[") ? `[${host}]` : host);

/**
 * Difesa dal DNS rebinding: l'header Host deve essere uno dei nomi con cui Studio è davvero
 * raggiungibile (localhost, loopback, indirizzo di bind e, se in ascolto su tutte le interfacce,
 * nome del PC e indirizzi IPv4 della LAN), sempre con la porta configurata.
 */
export function allowedHosts(
  settings: { bind_address: string; port: number },
  source: HostSource = OS_SOURCE,
): Set<string> {
  const names = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const bind = settings.bind_address.trim().toLowerCase();
  if (bind === "0.0.0.0" || bind === "::" || bind === "[::]") {
    names.add(source.hostname().toLowerCase());
    for (const list of Object.values(source.interfaces())) {
      for (const info of list ?? []) {
        if (info.family === "IPv4") names.add(info.address);
      }
    }
  } else {
    names.add(bracket(bind));
  }
  return new Set([...names].map((n) => `${n}:${settings.port}`));
}

export function isAllowedHost(host: string | undefined, allowed: Set<string>): boolean {
  return host !== undefined && allowed.has(host.toLowerCase());
}

/** true se l'indirizzo di bind espone Studio oltre il PC locale (non c'è autenticazione). */
export function isLanExposed(bindAddress: string): boolean {
  const bind = bindAddress.trim().toLowerCase();
  return !(bind === "127.0.0.1" || bind === "localhost" || bind === "::1" || bind === "[::1]");
}

export function registerWsProxy(
  app: FastifyInstance,
  upstreamUrl: string,
  hostAllowed: (host: string | undefined) => boolean = () => true,
  isLocked: () => boolean = () => false,
): void {
  app.get(
    "/ws",
    {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!hostAllowed(request.headers.host)) {
          await reply.code(403).send({ error: msg(request, "host non consentito") });
        } else if (!isSameOrigin(request.headers.origin, request.headers.host)) {
          await reply.code(403).send({ error: msg(request, "origin non consentita") });
        }
      },
    },
    (socket, request) => {
      bridge(socket, upstreamUrl, request.log, isLocked, langOf(request));
    },
  );
}
