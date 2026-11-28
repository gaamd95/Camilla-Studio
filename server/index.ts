import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildApp } from "./app.ts";
import { spawnRelauncher } from "./relaunch.ts";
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
  const shutdown = async (code = 0) => {
    if (closing) return;
    closing = true;
    // se la chiusura ordinata si blocca, si esce comunque
    setTimeout(() => process.exit(code), 10_000).unref();
    await app.close();
    lock.release();
    process.exit(code);
  };
  /**
   * Riavvio dopo "Aggiorna ora". Sotto systemd (INVOCATION_ID) o launchd (XPC_SERVICE_NAME) si esce
   * con un codice di errore e Studio lo riavvia il servizio (Restart=on-failure / KeepAlive);
   * altrimenti un processo staccato aspetta l'uscita e lo riavvia come l'avvio automatico.
   */
  const restart = () => {
    const supervised = Boolean(process.env.INVOCATION_ID || process.env.XPC_SERVICE_NAME);
    if (!supervised) spawnRelauncher(rootDir);
    void shutdown(supervised ? 75 : 0);
  };
  // autoStart: false -> i servizi (volume sync, processo CamillaDSP) partono solo dopo listen()
  const app = await buildApp({ loaded, rootDir, requestExit: () => void shutdown(), requestRestart: restart, autoStart: false });
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  try {
    await app.listen({ host: app.bindAddress(), port: settings.port });
  } catch (err) {
    // porta occupata (o altro errore): i servizi non sono mai partiti, CamillaDSP resta intatto
    lock.release();
    throw err;
  }
  const bind = app.bindAddress();
  if (isLanExposed(bind)) {
    console.warn(
      `[attenzione] Studio è in ascolto su ${bind}: i dispositivi della rete locale possono ` +
        "pilotare CamillaDSP e leggere/scrivere le config. Limita l'accesso (o imposta un PIN) " +
        "nella pagina Sistema > Accesso remoto; \"Solo questo PC\" lo disattiva.",
    );
  }
  await app.startServices();
  const shownHost = bind === "0.0.0.0" ? "localhost" : bind;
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
