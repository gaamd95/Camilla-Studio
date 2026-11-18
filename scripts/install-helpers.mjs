// Helpers for install.sh: everything that needs the network, JSON or a websocket.
// Plain Node (>= 22), no dependencies: it runs before `npm ci`.
//
//   node install-helpers.mjs asset <version> <os> <arch>     -> name<TAB>url<TAB>size<TAB>sha256 (or "-")
//   node install-helpers.mjs pick <os> <arch> < release.json -> same, from a release JSON on stdin (tests)
//   node install-helpers.mjs download <url> <dest>
//   node install-helpers.mjs sha256 <file>
//   node install-helpers.mjs devices <camilladsp> <Capture|Playback> <type>  -> name<TAB>description per line
//
// os: linux | macos; arch: amd64 | aarch64 | armv7 (as in the CamillaDSP release file names).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const UA = { "User-Agent": "camilla-studio-installer" };

const ARCH_WORDS = {
  amd64: /amd64|x86_64|x64/i,
  aarch64: /aarch64|arm64/i,
  armv7: /armv7|armhf/i,
};

/** The release archive for this OS/arch: a .tar.gz whose name has both words. */
function pickAsset(release, os, arch) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const osWord = os === "macos" ? /macos|darwin|apple/i : /linux/i;
  const archWord = ARCH_WORDS[arch];
  if (!archWord) return null;
  const found = assets.find((a) => typeof a?.name === "string" && osWord.test(a.name) && archWord.test(a.name) && /\.tar\.gz$/i.test(a.name));
  if (!found) return null;
  const digest = typeof found.digest === "string" && /^sha256:[0-9a-f]{64}$/i.test(found.digest) ? found.digest.slice(7).toLowerCase() : "-";
  return { name: found.name, url: found.browser_download_url, size: found.size ?? 0, sha256: digest };
}

const line = (a) => `${a.name}\t${a.url}\t${a.size}\t${a.sha256}`;

async function asset(version, os, arch) {
  const api = `https://api.github.com/repos/HEnquist/camilladsp/releases/tags/v${version}`;
  const res = await fetch(api, { headers: { ...UA, Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${api}: HTTP ${res.status}`);
  const a = pickAsset(await res.json(), os, arch);
  if (!a) throw new Error(`no ${os}-${arch} archive in CamillaDSP v${version}`);
  console.log(line(a));
}

async function download(url, dest) {
  const res = await fetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const part = `${dest}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    await rename(part, dest);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  console.log(hash.digest("hex"));
}

/** Starts CamillaDSP in wait mode (-w) on a random local port and asks for the device list. */
async function devices(exe, kind, type) {
  const port = 20000 + Math.floor(Math.random() * 9000);
  const child = spawn(exe, ["-w", "-p", String(port), "-a", "127.0.0.1"], { stdio: "ignore" });
  let exited = false; // it did not start (or stopped): no point in waiting
  child.on("exit", () => (exited = true));
  child.on("error", () => (exited = true));
  const cmd = `GetAvailable${kind}Devices`;
  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !exited) {
      const reply = await new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        const timer = setTimeout(() => (ws.close(), resolve(null)), 6000);
        ws.onopen = () => ws.send(JSON.stringify({ [cmd]: type }));
        ws.onmessage = (e) => {
          clearTimeout(timer);
          ws.close();
          try {
            resolve(JSON.parse(String(e.data))[cmd] ?? null);
          } catch {
            resolve(null);
          }
        };
        ws.onerror = () => {
          clearTimeout(timer);
          resolve(undefined);
        };
      });
      if (reply === undefined) {
        await new Promise((r) => setTimeout(r, 300)); // not listening yet
        continue;
      }
      if (reply?.result !== "Ok" || !Array.isArray(reply.value)) return 1;
      for (const d of reply.value) {
        const [name, desc] = Array.isArray(d) ? d : [d, ""];
        if (name) console.log(`${String(name).replace(/[\t\n]/g, " ")}\t${String(desc ?? "").replace(/[\t\n]/g, " ")}`);
      }
      return 0;
    }
    return 1;
  } finally {
    child.kill();
  }
}

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

const [cmd, ...args] = process.argv.slice(2);
try {
  switch (cmd) {
    case "asset":
      await asset(args[0], args[1], args[2]);
      break;
    case "pick": {
      const a = pickAsset(JSON.parse(await readStdin()), args[0], args[1]);
      if (!a) process.exit(1);
      console.log(line(a));
      break;
    }
    case "download":
      await download(args[0], args[1]);
      break;
    case "sha256":
      await sha256(args[0]);
      break;
    case "devices":
      process.exitCode = await devices(args[0], args[1], args[2]);
      break;
    default:
      console.error(`unknown command: ${cmd ?? "(none)"}`);
      process.exit(2);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
