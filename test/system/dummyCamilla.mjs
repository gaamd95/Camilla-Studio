// Finto camilladsp.exe per i test del gestore di processo.
// Uso: node dummyCamilla.mjs <porta> [--crash-after <ms>] [--ignore-exit]
// Apre un websocket sulla porta, scrive qualche riga su stdout/stderr ed esce
// con codice 0 quando riceve il comando "Exit" (come CamillaDSP).
import { WebSocketServer } from "ws";

const port = Number(process.argv[2]);
const crashIndex = process.argv.indexOf("--crash-after");
const ignoreExit = process.argv.includes("--ignore-exit");

const server = new WebSocketServer({ host: "127.0.0.1", port }, () => {
  console.log(`dummy in ascolto sulla porta ${port}`);
  console.error("dummy: riga su stderr");
});
server.on("connection", (socket) => {
  socket.on("message", (data) => {
    // come CamillaDSP: ogni comando riceve una risposta (serve alla verifica GetVersion di Studio)
    try {
      const msg = JSON.parse(data.toString());
      const command = typeof msg === "string" ? msg : Object.keys(msg)[0];
      if (command !== "Exit") socket.send(JSON.stringify({ [command]: { result: "Ok", value: "4.1.3" } }));
    } catch {
      // messaggio non JSON: ignorato
    }
    if (data.toString() === JSON.stringify("Exit") && !ignoreExit) {
      console.log("dummy: ricevuto Exit");
      process.exit(0);
    }
  });
});

if (crashIndex > 0) {
  setTimeout(() => {
    console.error("dummy: crash simulato");
    process.exit(3);
  }, Number(process.argv[crashIndex + 1]));
}
