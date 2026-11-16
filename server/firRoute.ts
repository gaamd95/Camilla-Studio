import { stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { loadFirResponse, normalizeFirPath } from "./fir.ts";
import type { LoadedFirResponse } from "./fir.ts";
import type { StudioSettings } from "./settings.ts";
import { msg } from "./i18n.ts";

/** Risposte tenute in memoria: una FFT da 262144 punti non va rifatta a ogni richiesta. */
const MAX_CACHE_ENTRIES = 32;

interface CacheEntry {
  mtimeMs: number;
  size: number;
  value: LoadedFirResponse;
}

/** True se `file` sta dentro `dir` (confronto senza maiuscole su Windows). */
export function isInside(file: string, dir: string): boolean {
  const relative = path.relative(path.resolve(dir), path.resolve(file));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * `GET /api/fir?filename=<percorso>&channel=<n>`: risposta in frequenza di un
 * file WAV di coefficienti (circa 600 punti log, fase senza il ritardo di bulk).
 *
 * - il prefisso `\\?\` viene tolto e i percorsi relativi si risolvono rispetto
 *   a `config_dir`, come fa CamillaDSP con la cartella della config;
 * - si leggono solo file dentro `config_dir` o `coeff_dir`;
 * - un file mancante non è un errore dell'applicazione: 404 con `warning`,
 *   così la GUI può mostrare un avviso e disegnare comunque il resto;
 * - cache per percorso + data di modifica + dimensione.
 */
export function registerFirRoute(
  app: FastifyInstance,
  settings: Pick<StudioSettings, "config_dir" | "coeff_dir">,
): void {
  const cache = new Map<string, CacheEntry>();

  app.get("/api/fir", async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const filename = query.filename;
    if (typeof filename !== "string" || filename.trim() === "") {
      return reply.code(400).send({ code: "bad_request", error: msg(request, "parametro `filename` mancante") });
    }
    const channel = query.channel === undefined || query.channel === "" ? 0 : Number(query.channel);
    if (!Number.isInteger(channel) || channel < 0) {
      return reply.code(400).send({ code: "bad_request", error: msg(request, "`channel` deve essere un intero ≥ 0") });
    }

    const file = path.resolve(normalizeFirPath(filename, settings.config_dir));
    if (!isInside(file, settings.config_dir) && !isInside(file, settings.coeff_dir)) {
      return reply.code(403).send({
        code: "forbidden",
        path: file,
        warning: msg(request, "Il file è fuori dalle cartelle di CamillaDSP (config_dir, coeff_dir): {file}", { file }),
      });
    }

    let info;
    try {
      info = await stat(file);
    } catch {
      return reply
        .code(404)
        .send({ code: "not_found", path: file, warning: msg(request, "File dei coefficienti non trovato: {file}", { file }) });
    }
    if (!info.isFile()) {
      return reply
        .code(404)
        .send({ code: "not_found", path: file, warning: msg(request, "Non è un file: {file}", { file }) });
    }

    const key = `${process.platform === "win32" ? file.toLowerCase() : file}|${channel}`;
    const cached = cache.get(key);
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      // rimesso in fondo: l'ordine di inserimento fa da LRU
      cache.delete(key);
      cache.set(key, cached);
      return cached.value;
    }

    const result = await loadFirResponse(file, { channel });
    if (!result.ok) {
      if (result.code === "not_found") {
        return reply
          .code(404)
          .send({ code: "not_found", path: file, warning: msg(request, "File dei coefficienti non trovato: {file}", { file }) });
      }
      return reply
        .code(result.code === "invalid" ? 422 : 500)
        .send({ code: result.code, path: file, error: result.error });
    }

    cache.set(key, { mtimeMs: info.mtimeMs, size: info.size, value: result.value });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    return result.value;
  });
}
