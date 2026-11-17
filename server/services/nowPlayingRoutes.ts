import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isSameOrigin } from "../wsProxy.ts";
import { msg } from "../i18n.ts";
import { NOW_PLAYING_ACTIONS, NowPlaying, NowPlayingError } from "./nowPlaying.ts";
import type { NowPlayingAction } from "./nowPlaying.ts";

/**
 * Brano in riproduzione (vista Ascolto):
 *   GET  /api/now-playing           stato; tiene acceso il lettore per qualche secondo
 *   GET  /api/now-playing/art?v=N   copertina (N = art_id dello stato), in cache a lungo
 *   POST /api/now-playing/command   {"action":"play_pause"|"next"|"previous"|"seek","position":s}
 */
export function registerNowPlaying(app: FastifyInstance, nowPlaying: NowPlaying): void {
  app.get("/api/now-playing", async (request) => {
    nowPlaying.watch();
    const status = nowPlaying.status();
    return { ...status, error: status.error === null ? null : msg(request, status.error) };
  });

  app.get<{ Querystring: { v?: string } }>("/api/now-playing/art", async (request, reply) => {
    const id = request.query.v === undefined ? undefined : Number(request.query.v);
    const art = nowPlaying.art(id !== undefined && Number.isFinite(id) ? id : undefined);
    if (!art) return reply.code(404).send({ error: msg(request, "non trovato") });
    // l'URL cambia con la copertina: si può tenere in cache
    return reply
      .header("Cache-Control", "private, max-age=86400, immutable")
      .header("X-Content-Type-Options", "nosniff")
      .type(art.type)
      .send(art.data);
  });

  const sameOriginOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      await reply.code(403).send({ error: msg(request, "origin non consentita") });
    }
  };

  app.post<{ Body: { action?: unknown; position?: unknown } }>(
    "/api/now-playing/command",
    { preHandler: sameOriginOnly },
    async (request, reply) => {
      const body = request.body ?? {};
      const action = body.action;
      if (typeof action !== "string" || !NOW_PLAYING_ACTIONS.includes(action as NowPlayingAction)) {
        return reply.code(400).send({ error: msg(request, "Comando non valido") });
      }
      try {
        nowPlaying.command(action as NowPlayingAction, typeof body.position === "number" ? body.position : undefined);
      } catch (err) {
        if (err instanceof NowPlayingError) {
          const code = err.message === "Posizione non valida" ? 400 : 409;
          return reply.code(code).send({ error: msg(request, err.message) });
        }
        throw err;
      }
      return reply.code(204).send();
    },
  );
}
