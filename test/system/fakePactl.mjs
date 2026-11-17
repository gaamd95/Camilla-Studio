// Finto `pactl` per i test del lettore Linux (volumeReaderPulse.ts).
// Lo stato sta in un file JSON (FAKE_PACTL_STATE): { sink, raw, muted, v }.
// Ogni modifica incrementa v; `subscribe` stampa un evento quando v cambia.
import { readFileSync, writeFileSync } from "node:fs";

const file = process.env.FAKE_PACTL_STATE;
const load = () => JSON.parse(readFileSync(file, "utf8"));
const save = (s) => writeFileSync(file, JSON.stringify({ ...s, v: s.v + 1 }));
const [cmd, ...args] = process.argv.slice(2);

const pct = (raw) => Math.round((raw / 65536) * 100);
const db = (raw) => (raw === 0 ? "-inf" : (60 * Math.log10(raw / 65536)).toFixed(2));

switch (cmd) {
  case "--version":
    console.log("pactl 16.1");
    break;
  case "get-default-sink":
    console.log(load().sink ?? "");
    break;
  case "get-sink-volume": {
    const { raw } = load();
    console.log(`Volume: front-left: ${raw} / ${String(pct(raw)).padStart(3)}% / ${db(raw)} dB,   front-right: ${raw} / ${String(pct(raw)).padStart(3)}% / ${db(raw)} dB`);
    console.log("        balance 0.00");
    break;
  }
  case "get-sink-mute":
    console.log(`Mute: ${load().muted ? "yes" : "no"}`);
    break;
  case "set-sink-volume":
    save({ ...load(), raw: Number(args[1]) });
    break;
  case "set-sink-mute":
    save({ ...load(), muted: args[1] === "1" });
    break;
  case "subscribe": {
    let v = load().v;
    console.log("Event 'new' on client #7"); // da ignorare
    setInterval(() => {
      const now = load().v;
      if (now !== v) {
        v = now;
        console.log("Event 'change' on sink-input #12"); // da ignorare
        console.log("Event 'change' on sink #1");
      }
    }, 30);
    break;
  }
  default:
    console.error(`comando non previsto: ${cmd}`);
    process.exit(1);
}
