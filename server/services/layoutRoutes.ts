import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isSameOrigin } from "../wsProxy.ts";
import { FileError, sanitizeConfigName } from "./configFiles.ts";
import { msg } from "../i18n.ts";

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

const MAX_SEPARATED = 5000;

/**
 * Filtri che l'utente ha "separato" dal loro blocco raggruppato (issue #4):
 * corpo { separated: string[] }, nomi non vuoti e senza doppioni.
 */
export function parseSeparated(body: unknown): string[] {
  const list = (body as { separated?: unknown } | null)?.separated;
  if (!Array.isArray(list) || list.length > MAX_SEPARATED) throw new FileError("elenco non valido");
  const out = new Set<string>();
  for (const name of list) {
    if (typeof name !== "string" || name === "" || name.length > 300) throw new FileError("elenco non valido");
    out.add(name);
  }
  return [...out].sort();
}

interface LayoutFile {
  nodes: LayoutNodes | null;
  separated: string[];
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
      await reply.code(403).send({ error: msg(request, "origin non consentita") });
    }
  };

  const readLayout = (file: string): LayoutFile => {
    if (!existsSync(file)) return { nodes: null, separated: [] };
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return { nodes: null, separated: [] };
    }
    // il vecchio campo `locked` dei file esistenti è ignorato: il blocco è globale (edit_lock)
    let nodes: LayoutNodes | null = null;
    let separated: string[] = [];
    try {
      nodes = parseLayout(raw);
    } catch {
      nodes = null;
    }
    try {
      separated = parseSeparated(raw);
    } catch {
      separated = [];
    }
    return { nodes, separated };
  };
  const writeLayout = (file: string, data: LayoutFile) => {
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    const body: Record<string, unknown> = { nodes: data.nodes ?? {} };
    if (data.separated.length > 0) body.separated = data.separated;
    writeFileSync(tmp, JSON.stringify(body), "utf8");
    renameSync(tmp, file);
  };

  app.get<{ Params: { config: string } }>("/api/layout/:config", async (request) => {
    const { nodes, separated } = readLayout(fileOf(request.params.config));
    return separated.length > 0 ? { nodes, separated } : { nodes };
  });

  app.put<{ Params: { config: string }; Body: unknown }>(
    "/api/layout/:config/groups",
    { preHandler: sameOriginOnly },
    async (request) => {
      const file = fileOf(request.params.config);
      const separated = parseSeparated(request.body);
      writeLayout(file, { nodes: readLayout(file).nodes, separated });
      return { ok: true };
    },
  );

  app.put<{ Params: { config: string }; Body: unknown }>(
    "/api/layout/:config",
    { preHandler: sameOriginOnly },
    async (request) => {
      const file = fileOf(request.params.config);
      const nodes = parseLayout(request.body);
      // i filtri separati dai blocchi restano com'erano
      writeLayout(file, { nodes, separated: readLayout(file).separated });
      return { ok: true };
    },
  );
}
