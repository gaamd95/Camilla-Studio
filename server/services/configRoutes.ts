import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { camillaUrl } from "../settings.ts";
import type { LoadedSettings } from "../settings.ts";
import { isSameOrigin } from "../wsProxy.ts";
import { camillaCommand } from "./camillaCommand.ts";
import { ConfigFiles, FileError, stripLongPrefix } from "./configFiles.ts";
import { msg } from "../i18n.ts";

const MAX_COEFF_BYTES = 256 * 1024 * 1024;

type Body = Record<string, unknown>;
const bodyOf = (b: unknown): Body => (b && typeof b === "object" && !Array.isArray(b) ? (b as Body) : {});

/** API REST dei file di config e dei coefficienti (/api/configs, /api/coeffs, /api/backups). */
export function registerConfigFiles(app: FastifyInstance, loaded: LoadedSettings, rootDir: string): ConfigFiles {
  const s = loaded.settings;
  const files = new ConfigFiles({
    configDir: s.config_dir,
    coeffDir: s.coeff_dir,
    statefilePath: s.statefile_path,
    backupDir: path.join(rootDir, "data", "backups"),
    layoutDir: path.join(rootDir, "data", "layout"),
  });

  const sameOriginOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      await reply.code(403).send({ error: msg(request, "origin non consentita") });
    }
  };

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof FileError) return reply.code(err.status).send({ error: msg(request, err.message) });
    return reply.send(err);
  });

  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_COEFF_BYTES },
    (_request, body, done) => done(null, body),
  );

  type Q = { active?: string };
  type P = { name: string };
  const pre = { preHandler: sameOriginOnly };

  app.get<{ Querystring: Q }>("/api/configs", async (request) => ({
    config_dir: s.config_dir,
    statefile_config_path: files.statefileConfigPath(),
    configs: files.listConfigs(request.query.active),
  }));

  app.get<{ Params: P }>("/api/configs/:name", async (request) => files.readConfig(request.params.name));

  app.get<{ Params: P }>("/api/configs/:name/download", async (request, reply) => {
    const data = files.readConfigRaw(request.params.name);
    const name = request.params.name;
    return reply
      .header("content-type", "application/x-yaml; charset=utf-8")
      .header("content-disposition", `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(data);
  });

  app.put<{ Params: P; Body: unknown }>("/api/configs/:name", pre, async (request) => {
    const body = bodyOf(request.body);
    return files.saveConfig(request.params.name, body.config, body.overwrite === true);
  });

  app.post<{ Params: P; Body: unknown }>("/api/configs/:name/duplicate", pre, async (request) =>
    files.duplicateConfig(request.params.name, bodyOf(request.body).to),
  );

  app.post<{ Params: P; Body: unknown }>("/api/configs/:name/rename", pre, async (request) => {
    const body = bodyOf(request.body);
    return files.renameConfig(
      request.params.name,
      body.to,
      typeof body.active === "string" ? body.active : undefined,
    );
  });

  // Config salvata senza estensione (CamillaGUI): la si rinomina in <nome>.yml. Se CamillaDSP è acceso
  // e sta usando proprio quel file, gli si comunica il nuovo percorso (così non riscrive quello vecchio
  // nello statefile).
  app.post<{ Params: P }>("/api/configs/:name/rename-yml", pre, async (request) => {
    const result = files.renameToYml(request.params.name);
    let camillaUpdated = false;
    const url = camillaUrl(s);
    const current = await camillaCommand(url, "GetConfigFilePath", 1500);
    if (current?.result === "Ok" && typeof current.value === "string") {
      const now = path.resolve(s.config_dir, stripLongPrefix(current.value));
      const same = process.platform === "win32" ? now.toLowerCase() === result.old_path.toLowerCase() : now === result.old_path;
      if (same) {
        const oldBase = path.basename(result.old_path);
        const next = current.value.endsWith(oldBase)
          ? current.value.slice(0, current.value.length - oldBase.length) + path.basename(result.new_path)
          : result.new_path;
        const reply = await camillaCommand(url, { SetConfigFilePath: next }, 1500);
        camillaUpdated = reply?.result === "Ok";
      }
    }
    return { config: result.config, statefile_updated: result.statefile_updated, camilla_updated: camillaUpdated };
  });

  app.delete<{ Params: P; Querystring: Q }>("/api/configs/:name", pre, async (request) => {
    files.deleteConfig(request.params.name, request.query.active);
    return { ok: true };
  });

  app.get<{ Querystring: { name?: string } }>("/api/backups", async (request) => ({
    backups: files.listBackups(request.query.name),
  }));

  app.post<{ Params: { file: string } }>("/api/backups/:file/restore", pre, async (request) =>
    files.restoreBackup(request.params.file),
  );

  app.get("/api/coeffs", async () => ({ coeff_dir: s.coeff_dir, files: files.listCoeffs() }));

  app.post<{ Querystring: { name?: string; overwrite?: string }; Body: Buffer }>(
    "/api/coeffs",
    { ...pre, bodyLimit: MAX_COEFF_BYTES },
    async (request) => {
      const data = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      return files.saveCoeff(request.query.name, data, request.query.overwrite === "1");
    },
  );

  app.delete<{ Params: P }>("/api/coeffs/:name", pre, async (request) => {
    files.deleteCoeff(request.params.name);
    return { ok: true };
  });

  return files;
}
