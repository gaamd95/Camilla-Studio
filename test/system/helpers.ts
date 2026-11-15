import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

/** Una porta TCP libera su 127.0.0.1 (mai quella del CamillaDSP vero). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

export async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor: tempo scaduto");
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

export interface FakeCamilla {
  server: WebSocketServer;
  port: number;
  url: string;
  /** Tutti i messaggi ricevuti, già decodificati (esclusa la verifica GetVersion). */
  received: unknown[];
  connections: number;
  close(): Promise<void>;
}

/** Finto CamillaDSP: registra i comandi e risponde Ok a ciascuno. */
export function startFakeCamilla(port = 0): Promise<FakeCamilla> {
  return new Promise((resolve) => {
    const server: WebSocketServer = new WebSocketServer({ host: "127.0.0.1", port }, () => {
      fake.port = (server.address() as AddressInfo).port;
      fake.url = `ws://127.0.0.1:${fake.port}`;
      resolve(fake);
    });
    const fake: FakeCamilla = {
      server,
      port: 0,
      url: "",
      received: [],
      connections: 0,
      close: () =>
        new Promise((done) => {
          for (const client of server.clients) client.terminate();
          server.close(() => done());
        }),
    };
    server.on("connection", (socket) => {
      fake.connections += 1;
      socket.on("message", (data) => {
        const message: unknown = JSON.parse(data.toString());
        // GetVersion è la verifica "sei CamillaDSP?" di Studio (sola lettura): non è un comando di prova
        if (message !== "GetVersion") fake.received.push(message);
        const command = typeof message === "string" ? message : Object.keys(message as object)[0];
        socket.send(JSON.stringify({ [command]: { result: "Ok" } }));
      });
    });
  });
}
