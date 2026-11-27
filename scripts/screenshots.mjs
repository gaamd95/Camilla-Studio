#!/usr/bin/env node
// Camilla Studio - screenshots for the README and the user guide.
//
// Drives a headless Chrome through the DevTools protocol against a running Studio (use the demo:
// scripts/demo-camilla.mjs + a scratch studio.yml, see CONTRIBUTING.md) and writes PNGs.
//
//   node scripts/screenshots.mjs [--url http://127.0.0.1:5014] [--out docs/screenshots] [--only eq,phone-listen]
//
// Chrome is looked up in the usual places; set CHROME=/path/to/chrome to override.
// Each shot: a viewport, a start view (set in localStorage, like System > Preferences), optional
// steps run in the page, then a capture. Nothing is sent to CamillaDSP except what the steps click.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = arg("url", "http://127.0.0.1:5014");
const OUT = path.resolve(arg("out", "docs/screenshots"));
const ONLY = arg("only", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const DESKTOP = { width: 1568, height: 900, scale: 1 };
const PHONE = { width: 430, height: 932, scale: 2, mobile: true };

// "Now playing" reads the media sessions of the machine running Studio: the screenshots get a
// made-up track instead, so nothing personal ends up in the images.
const FAKE_NOW_PLAYING = {
  available: true,
  backend: "windows",
  reader: "running",
  track: {
    state: "playing",
    app: "demo",
    app_name: "Music",
    title: "Room Tone (Demo)",
    artist: "Camilla Studio",
    album: "Screenshots",
    position: 74,
    duration: 215,
    updated: null,
    art_id: null,
    can: { play_pause: true, next: true, previous: true, seek: true },
  },
  now: 0,
  error: null,
};

// Addresses of the machine running Studio become documentation-style examples.
const scrub = (value) => {
  if (typeof value === "string") {
    return value
      .replace(/\b(10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, "192.168.1.20")
      .replace(/\bDESKTOP-[A-Z0-9]+\b/g, "studio-pc");
  }
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrub(v);
    // update check switched off for the demo: show it as on and up to date
    if ("forced_off" in out && "current" in out) {
      Object.assign(out, { enabled: true, forced_off: false, latest: out.current, available: false, checked_at: Date.now(), error: null });
    }
    return out;
  }
  return value;
};

async function handlePaused(cdp, params) {
  const json = (body) => ({
    requestId: params.requestId,
    responseCode: 200,
    responseHeaders: [{ name: "content-type", value: "application/json" }],
    body: Buffer.from(JSON.stringify(body)).toString("base64"),
  });
  if (params.request.url.includes("/api/now-playing")) {
    if (!params.request.url.endsWith("/api/now-playing")) {
      await cdp.send("Fetch.fulfillRequest", { requestId: params.requestId, responseCode: 404, body: "" });
      return;
    }
    const now = Date.now();
    await cdp.send("Fetch.fulfillRequest", json({ ...FAKE_NOW_PLAYING, now, track: { ...FAKE_NOW_PLAYING.track, updated: now } }));
    return;
  }
  const { body, base64Encoded } = await cdp.send("Fetch.getResponseBody", { requestId: params.requestId });
  const text = base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    await cdp.send("Fetch.continueRequest", { requestId: params.requestId });
    return;
  }
  await cdp.send("Fetch.fulfillRequest", { ...json(scrub(data)), responseCode: params.responseStatusCode ?? 200 });
}

// Helpers available to the steps, injected into the page.
const PAGE_HELPERS = `
  window.__shot = {
    byText(selector, text) {
      return [...document.querySelectorAll(selector)].find((el) => el.textContent.trim() === text)
        ?? [...document.querySelectorAll(selector)].find((el) => el.textContent.includes(text));
    },
    scrollToText(text) {
      const el =
        [...document.querySelectorAll("input")].find((e) => e.value === text) ??
        [...document.querySelectorAll("body *")].find((e) => e.children.length === 0 && e.textContent.trim() === text && e.tagName !== "BUTTON" && e.tagName !== "OPTION");
      if (!el) throw new Error("not found: " + text);
      el.scrollIntoView({ block: "start" });
    },
    click(selector, text) {
      const el = text === undefined ? document.querySelector(selector) : this.byText(selector, text);
      if (!el) throw new Error("not found: " + selector + " " + (text ?? ""));
      el.scrollIntoView({ block: "center" });
      el.click();
    },
  };
`;

/** @type {{ name: string, view: string, viewport?: typeof DESKTOP, steps?: string[], wait?: number }[]} */
const SHOTS = [
  { name: "listen", view: "meters" },
  { name: "channels", view: "channels" },
  { name: "eq", view: "eq" },
  { name: "matrix", view: "mixer" },
  { name: "pipeline", view: "pipeline", steps: [`__shot.click("button", "Auto layout")`, `__shot.click("button", "Fit")`] },
  { name: "pipeline-list", view: "pipeline", steps: [`__shot.click("button", "List view")`, `__shot.scrollToText("Front R")`] },
  { name: "filters", view: "filters" },
  { name: "devices", view: "devices" },
  { name: "config", view: "configs" },
  { name: "system", view: "system" },
  { name: "phone-listen", view: "meters", viewport: PHONE },
  { name: "phone-eq", view: "eq", viewport: PHONE },
  { name: "phone-channels", view: "channels", viewport: PHONE },
];

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error("Chrome not found: set CHROME=/path/to/chrome");
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevtools(port) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error("Chrome DevTools did not start");
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method) this.onEvent?.(msg.method, msg.params);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async evaluate(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value;
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = mkdtempSync(path.join(tmpdir(), "studio-shots-"));
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "--lang=en-US",
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  try {
    await waitForDevtools(port);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === "page");
    const cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HELPERS });
    cdp.onEvent = (method, params) => {
      if (method !== "Fetch.requestPaused") return;
      void handlePaused(cdp, params).catch((err) => console.error(`screenshots: ${err.message}`));
    };
    await cdp.send("Fetch.enable", {
      patterns: [
        { urlPattern: "*/api/now-playing*", requestStage: "Request" },
        { urlPattern: "*/api/system*", requestStage: "Response" },
      ],
    });

    for (const shot of SHOTS) {
      if (ONLY.length > 0 && !ONLY.includes(shot.name)) continue;
      const vp = shot.viewport ?? DESKTOP;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.scale,
        mobile: Boolean(vp.mobile),
      });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: Boolean(vp.mobile) });
      await cdp.send("Page.navigate", { url: BASE });
      await sleep(800);
      await cdp.evaluate(`localStorage.setItem("camilla-studio.startView", ${JSON.stringify(shot.view)}); location.reload();`);
      await sleep(2500);
      for (const step of shot.steps ?? []) {
        await cdp.evaluate(step);
        await sleep(700);
      }
      await sleep(shot.wait ?? 800);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      const file = path.join(OUT, `${shot.name}.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      console.log(`screenshots: ${path.relative(process.cwd(), file)}`);
    }
    cdp.ws.close();
  } finally {
    chrome.kill();
    await sleep(500);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // Chrome may still hold the profile for a moment
    }
  }
}

main().catch((err) => {
  console.error(`screenshots: ${err.message}`);
  process.exit(1);
});
