// Finto "camilladsp -w" per i test degli installer: risponde solo a GetAvailable*Devices.
// Uso: node fakeCamillaDevices.mjs -w -p <porta> -a 127.0.0.1
// I dispositivi arrivano da FAKE_DEVICES (JSON: lista di [nome, descrizione]).
import { WebSocketServer } from "ws";

const port = Number(process.argv[process.argv.indexOf("-p") + 1]);
const devices = JSON.parse(process.env.FAKE_DEVICES ?? "[]");
const server = new WebSocketServer({ host: "127.0.0.1", port });
server.on("connection", (socket) => {
  socket.on("message", (data) => {
    try {
      const command = Object.keys(JSON.parse(data.toString()))[0];
      socket.send(JSON.stringify({ [command]: { result: "Ok", value: devices } }));
    } catch {
      // ignorato
    }
  });
});
setTimeout(() => process.exit(0), 10_000).unref();
