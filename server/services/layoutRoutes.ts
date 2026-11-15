import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isSameOrigin } from "../wsProxy.ts";
import { FileError, sanitizeConfigName } from "./configFiles.ts";

const MAX_NODES = 5000;
const LIMIT = 1e6;

export type LayoutNodes = Record<string, { x: number; y: number }>;

/** Controlla il corpo di una richiesta PUT: { nodes: { id: { x, y } } } con numeri finiti. */
export function parseLayout(body: unknown): LayoutNodes {
  const nodes = (body as { nodes?: unknown } | null)?.nodes;
  if (!nodes || typeof nodes !== "object" || Array.isArray(nodes)) throw new FileError("layout non valido");
  const entries = Object.entries(nodes as Record<string, unknown>);
  if (entries.length > MAX_NODES) throw new FileError("troppi nodi nel layout");
  const result: LayoutNodes = Object.create(null) as LayoutNodes;
  for (const [id, value] of entries) {
    const { x, y } = (value ?? {}) as { x?: unknown; y?: unknown };
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new FileError("posizione non valida");
    }
    if (id.length > 300 || Math.abs(x) > LIMIT || Math.abs(y) > LIMIT) throw new FileError("posizione non valida");
    result[id] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }
  return { ...result };
}

/**
 * Posizioni dei nodi della vista Pipeline: sono un dato di Studio, non di
 * CamillaDSP. Stanno in data/layout/<nome-config>.json (fuori da Git).
 */
export function registerLayout(app: FastifyInstance, rootDir: string): void {
  const dir = path.join(rootDir, "data", "layout");
  const fileOf = (raw: unknown) => path.join(dir, `${sanitizeConfigName(raw)}.json`);

  const sameOriginOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      await reply.code(403).send({ error: "origin non consentita" });
    }
  };

  const readLocked = (file: string): boolean => {
    try {
      return (JSON.parse(readFileSync(file, "utf8")) as { locked?: unknown }).locked === true;
    } catch {
      return false;
    }
  };

  app.get<{ Params: { config: string } }>("/api/layout/:config", async (request) => {
    const file = fileOf(request.params.config);
    if (!existsSync(file)) return { nodes: null };
    try {
      const nodes = parseLayout(JSON.parse(readFileSync(file, "utf8")));
      // `locked` compare solo quando è attivo (il lucchetto della Pipeline)
      return readLocked(file) ? { nodes, locked: true } : { nodes };
    } catch {
      return { nodes: null };
    }
  });

  app.put<{ Params: { config: string }; Body: unknown }>(
    "/api/layout/:config",
    { preHandler: sameOriginOnly },
    async (request) => {
      const file = fileOf(request.params.config);
      const nodes = parseLayout(request.body);
      // se la richiesta non dice nulla del lucchetto, resta com'è
      const sent = (request.body as { locked?: unknown }).locked;
      if (sent !== undefined && typeof sent !== "boolean") throw new FileError("layout non valido");
      const locked = sent ?? (existsSync(file) && readLocked(file));
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(locked ? { nodes, locked } : { nodes }), "utf8");
      renameSync(tmp, file);
      return { ok: true };
    },
  );
}
