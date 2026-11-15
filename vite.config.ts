import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { parse } from "yaml";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

/** Porta del backend: STUDIO_PORT, poi studio.yml, poi 5010. */
function backendPort(): number {
  if (process.env.STUDIO_PORT) return Number(process.env.STUDIO_PORT);
  for (const name of ["studio.yml", "studio.example.yml"]) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    try {
      const port = Number(parse(readFileSync(file, "utf8"))?.port);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {
      // file non valido: lo segnala il backend all'avvio
    }
  }
  return 5010;
}

const backend = `http://127.0.0.1:${backendPort()}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: backend },
      "/ws": { target: backend, ws: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
