import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

function listen(server: Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once("error", onError);
    server.listen({ host, port }, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

/**
 * Cambia indirizzo di ascolto senza riavviare il processo: chiude solo il listener (le connessioni
 * già aperte restano) e riascolta sulla stessa porta. Se il nuovo indirizzo non si apre torna al
 * precedente. CamillaDSP, volume sync e lock di istanza non vengono toccati.
 */
export async function relisten(server: Server, host: string): Promise<void> {
  const current = server.address() as AddressInfo | null;
  if (!current) return; // non sta ascoltando (test con inject)
  const port = current.port;
  const previous = current.address;
  if (previous === host) return;
  server.close();
  try {
    await listen(server, host, port);
  } catch (err) {
    await listen(server, previous, port);
    throw err;
  }
}
