import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildApp } from "./app.ts";
import { SettingsError, camillaUrl, loadSettings } from "./settings.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const loaded = loadSettings(rootDir, (message) => console.warn(`[attenzione] ${message}`));
  const { settings } = loaded;
  const app = await buildApp({ loaded, rootDir });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ host: settings.bind_address, port: settings.port });
  const shownHost = settings.bind_address === "0.0.0.0" ? "localhost" : settings.bind_address;
  console.log(
    `Camilla Studio: http://${shownHost}:${settings.port}  (CamillaDSP: ${camillaUrl(settings)})`,
  );
}

main().catch((err) => {
  if (err instanceof SettingsError) {
    console.error(`Errore di configurazione: ${err.message}`);
  } else if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
    console.error(
      "Porta già in uso: Camilla Studio è già avviato? Altrimenti cambia `port` in studio.yml.",
    );
  } else {
    console.error(err);
  }
  process.exit(1);
});
