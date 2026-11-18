import WebSocket from "ws";

/**
 * Un comando a CamillaDSP su una connessione websocket aperta e chiusa al volo.
 * Restituisce `{result, value}` della risposta, oppure null se CamillaDSP non risponde
 * (spento, porta occupata da altro, tempo scaduto). Non lancia mai.
 */
export function camillaCommand(
  url: string,
  command: string | Record<string, unknown>,
  timeoutMs = 2000,
): Promise<{ result: string; value?: unknown } | null> {
  const name = typeof command === "string" ? command : Object.keys(command)[0];
  return new Promise((resolve) => {
    let done = false;
    const socket = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: timeoutMs });
    const finish = (reply: { result: string; value?: unknown } | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (socket.readyState === WebSocket.OPEN) socket.close(1000);
        else socket.terminate();
      } catch {
        // già chiuso
      }
      resolve(reply);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on("open", () => socket.send(JSON.stringify(command)));
    socket.on("message", (data) => {
      try {
        const parsed = JSON.parse(data.toString()) as Record<string, { result?: unknown; value?: unknown }>;
        const body = parsed?.[name];
        if (body && typeof body.result === "string") finish({ result: body.result, value: body.value });
      } catch {
        finish(null);
      }
    });
    socket.on("unexpected-response", () => finish(null));
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
  });
}
