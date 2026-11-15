import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildApp } from "./app.ts";
import { InstanceLockError, acquireInstanceLock } from "./services/instanceLock.ts";
import type { InstanceLock } from "./services/instanceLock.ts";
import { SettingsError, camillaUrl, loadSettings } from "./settings.ts";
import { isLanExposed } from "./wsProxy.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const loaded = loadSettings(rootDir, (message) => console.warn(`[attenzione] ${message}`));
  const { settings } = loaded;
  // Una sola istanza: prima di toccare qualsiasi cosa (porta, CamillaDSP) si prende il lock.
  const lock: InstanceLock = acquireInstanceLock(path.join(rootDir, "data", "studio.lock"));
  process.on("exit", () => lock.release());
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    // se la chiusura ordinata si blocca, si esce comunque
    setTimeout(() => process.exit(0), 10_000).unref();
    await app.close();
    lock.release();
    process.exit(0);
  };
  // autoStart: false -> i servizi (volume sync, processo CamillaDSP) partono solo dopo listen()
  const app = await buildApp({ loaded, rootDir, requestExit: () => void shutdown(), autoStart: false });
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    await app.listen({ host: settings.bind_address, port: settings.port });
  } catch (err) {
    // porta occupata (o altro errore): i servizi non sono mai partiti, CamillaDSP resta intatto
    lock.release();
    throw err;
  }
  if (isLanExposed(settings.bind_address)) {
    console.warn(
      `[attenzione] Studio è in ascolto su ${settings.bind_address}: chiunque sulla rete locale può ` +
        "pilotare CamillaDSP e leggere/scrivere le config (nessuna autenticazione). " +
        'Usa bind_address: "127.0.0.1" in studio.yml se non ti serve l'accesso da altri dispositivi.',
    );
  }
  await app.startServices();
  const shownHost = settings.bind_address === "0.0.0.0" ? "localhost" : settings.bind_address;
  console.log(
    `Camilla Studio: http://${shownHost}:${settings.port}  (CamillaDSP: ${camillaUrl(settings)})`,
  );
}

main().catch((err) => {
  if (err instanceof InstanceLockError) {
    console.error(`${err.message}: questa istanza esce senza toccare CamillaDSP.`);
  } else if (err instanceof SettingsError) {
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
