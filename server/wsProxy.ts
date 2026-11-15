import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import type { RawData } from "ws";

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
export function bridge(client: WebSocket, upstreamUrl: string, log: ProxyLogger): void {
  const upstream = new WebSocket(upstreamUrl, { perMessageDeflate: false, handshakeTimeout: 5000 });
  const queue: Array<{ data: RawData; isBinary: boolean }> = [];
  let closed = false;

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
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
  });
  upstream.on("close", () => closeBoth(CLOSE_UPSTREAM_CLOSED, "CamillaDSP ha chiuso la connessione"));
  upstream.on("error", (err) => {
    if (closed) return;
    log.warn({ err: err.message, upstreamUrl }, "connessione a CamillaDSP non riuscita");
    closeBoth(CLOSE_UPSTREAM_UNAVAILABLE, "CamillaDSP non raggiungibile");
  });

  client.on("message", (data, isBinary) => {
    if (closed) return;
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary });
    } else if (queue.length < MAX_QUEUED_MESSAGES) {
      queue.push({ data, isBinary });
    } else {
      closeBoth(CLOSE_QUEUE_OVERFLOW, "troppi messaggi in attesa");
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

export function registerWsProxy(app: FastifyInstance, upstreamUrl: string): void {
  app.get(
    "/ws",
    {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!isSameOrigin(request.headers.origin, request.headers.host)) {
          await reply.code(403).send({ error: "origin non consentita" });
        }
      },
    },
    (socket, request) => {
      bridge(socket, upstreamUrl, request.log);
    },
  );
}
