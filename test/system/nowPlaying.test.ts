import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { NowPlaying, NowPlayingError, appName, parseNowPlayingLine } from "../../server/services/nowPlaying.ts";
import { registerNowPlaying } from "../../server/services/nowPlayingRoutes.ts";
import { PLAYERCTL_FORMAT, SEP, imageType, parsePlayerctl } from "../../server/services/mpris.ts";
import { formatTime, positionAt } from "../../src/lib/nowPlayingTime.ts";
import { waitFor } from "./helpers.ts";

/** Finto lettore: le righe si scrivono a mano, i comandi ricevuti finiscono in `commands`. */
class FakeReader extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  commands: unknown[] = [];
  killed = false;
  constructor() {
    super();
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (chunk: string) => {
      for (const line of chunk.split("\n").filter(Boolean)) this.commands.push(JSON.parse(line));
    });
    this.stdin.on("finish", () => this.kill());
  }
  line(value: object) {
    this.stdout.write(JSON.stringify(value) + "\n");
  }
  kill() {
    if (this.killed) return true;
    this.killed = true;
    setImmediate(() => this.emit("exit", null, "SIGTERM"));
    return true;
  }
  crash(code = 1) {
    this.emit("exit", code, null);
  }
}

const PLAYING = {
  state: "playing",
  app: "Spotify.exe",
  title: "Brano",
  artist: "Artista",
  album: "Album",
  position: 10,
  duration: 200,
  updated: 1000,
  art_id: 1,
  can: { play_pause: true, next: true, previous: false, seek: true },
};

describe("parseNowPlayingLine", () => {
  it("legge uno stato completo", () => {
    const parsed = parseNowPlayingLine(JSON.stringify(PLAYING));
    expect(parsed).toEqual({
      kind: "state",
      track: { ...PLAYING, app_name: "Spotify" },
    });
  });

  it("Apple Music: separa «Artista — Album» quando l'album è vuoto", () => {
    const parsed = parseNowPlayingLine(
      JSON.stringify({ ...PLAYING, app: "AppleMusic.exe", artist: "Lello Analfino & Tinturia — Precario (Deluxe Version)", album: "" }),
    );
    expect(parsed?.kind === "state" && parsed.track).toMatchObject({
      app_name: "Apple Music",
      artist: "Lello Analfino & Tinturia",
      album: "Precario (Deluxe Version)",
    });
    // con l'album presente il campo artista resta com'è
    const kept = parseNowPlayingLine(JSON.stringify({ ...PLAYING, artist: "A — B", album: "C" }));
    expect(kept?.kind === "state" && kept.track?.artist).toBe("A — B");
  });

  it("senza durata niente posizione né seek", () => {
    const parsed = parseNowPlayingLine(JSON.stringify({ ...PLAYING, duration: null, position: 5 }));
    expect(parsed?.kind === "state" && parsed.track).toMatchObject({ position: null, duration: null, updated: null });
    expect(parsed?.kind === "state" && parsed.track?.can.seek).toBe(false);
  });

  it("nessun lettore, copertina, righe non valide", () => {
    expect(parseNowPlayingLine('{"state":"none"}')).toEqual({ kind: "state", track: null });
    expect(parseNowPlayingLine('{"state":"none","error":"x"}')).toEqual({ kind: "state", track: null, error: "x" });
    const art = parseNowPlayingLine(JSON.stringify({ art: { id: 3, type: "image/png", data: Buffer.from("png").toString("base64") } }));
    expect(art).toMatchObject({ kind: "art", id: 3, type: "image/png" });
    expect(art?.kind === "art" && art.data.toString()).toBe("png");
    // tipo non immagine: si ripiega su jpeg (mai text/html dal nostro endpoint)
    const bad = parseNowPlayingLine(JSON.stringify({ art: { id: 4, type: "text/html", data: "" } }));
    expect(bad?.kind === "art" && bad.type).toBe("image/jpeg");
    expect(parseNowPlayingLine("ciao")).toBeNull();
    expect(parseNowPlayingLine("{rotto")).toBeNull();
    expect(parseNowPlayingLine('{"state":"boh"}')).toBeNull();
  });
});

describe("appName", () => {
  it("nomi noti e ripiego", () => {
    expect(appName("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify")).toBe("Spotify");
    expect(appName("MSEdge")).toBe("Edge");
    expect(appName("308046B0AF4A39CB")).toBe("Firefox");
    expect(appName("chromium")).toBe("Chrome");
    expect(appName("Editore.LettoreBello_abc!App")).toBe("App");
    expect(appName("lettore.exe")).toBe("Lettore");
    expect(appName("")).toBe("");
  });
});

describe("mpris / playerctl", () => {
  it("interpreta l'uscita del formato", () => {
    const line = ["Playing", "spotify", "Titolo", "Artista", "Album", "12500000", "200000000", "https://x/y.jpg"].join(SEP);
    expect(parsePlayerctl(line + "\n")).toEqual({
      state: "playing",
      player: "spotify",
      title: "Titolo",
      artist: "Artista",
      album: "Album",
      position: 12.5,
      duration: 200,
      artUrl: "https://x/y.jpg",
    });
    expect(parsePlayerctl(["Paused", "vlc", "T", "", "", "", "", ""].join(SEP))).toMatchObject({
      state: "paused",
      position: null,
      duration: null,
      artUrl: null,
    });
    expect(parsePlayerctl("No players found")).toBeNull();
    expect(PLAYERCTL_FORMAT.split(SEP)).toHaveLength(8);
  });

  it("tipo delle copertine dal nome", () => {
    expect(imageType("/tmp/a.PNG")).toBe("image/png");
    expect(imageType("/tmp/a.webp")).toBe("image/webp");
    expect(imageType("/tmp/a")).toBe("image/jpeg");
  });
});

describe("posizione e tempo (interfaccia)", () => {
  const track = { ...PLAYING, state: "playing" as const, app_name: "Spotify" };
  it("avanza con l'orologio solo in riproduzione e non supera la durata", () => {
    // server: 2 s dopo `updated`; client: 3 s dopo la ricezione
    expect(positionAt(track, 3000, 100, 3100)).toBe(15);
    expect(positionAt({ ...track, state: "paused" }, 3000, 100, 3100)).toBe(10);
    expect(positionAt(track, 3000, 0, 1_000_000)).toBe(200);
    expect(positionAt({ ...track, position: null }, 3000, 0, 0)).toBeNull();
  });
  it("formato m:ss e h:mm:ss", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(83.9)).toBe("1:23");
    expect(formatTime(3725)).toBe("1:02:05");
  });
});

const FAST = { watchMs: 150, restartMinMs: 20, restartMaxMs: 80, silenceMs: 60_000 };

function makeService(platform: NodeJS.Platform = "win32", hasMpris = false) {
  const readers: FakeReader[] = [];
  const service = new NowPlaying({
    platform,
    hasMpris: () => hasMpris,
    timings: FAST,
    spawnReader: () => {
      const reader = new FakeReader();
      readers.push(reader);
      return reader as unknown as ChildProcess;
    },
  });
  return { service, readers };
}

describe("NowPlaying (servizio)", () => {
  let current: NowPlaying | null = null;
  afterEach(() => current?.stop());

  it("disponibile su Windows, su Linux solo con playerctl, mai su macOS", () => {
    expect(makeService("win32").service.backend).toBe("windows");
    expect(makeService("linux", true).service.backend).toBe("mpris");
    expect(makeService("linux", false).service.available).toBe(false);
    expect(makeService("darwin", true).service.available).toBe(false);
  });

  it("il lettore parte solo con watch() e si ferma quando nessuno guarda più", async () => {
    const { service, readers } = makeService();
    current = service;
    service.watch();
    expect(readers).toHaveLength(0); // prima di start() niente
    service.start();
    service.watch();
    service.watch();
    expect(readers).toHaveLength(1);
    expect(service.status().reader).toBe("running");
    await waitFor(() => readers[0].killed, 2000);
    expect(service.status()).toMatchObject({ reader: "stopped", track: null });
  });

  it("stato, copertina e comandi", async () => {
    const { service, readers } = makeService();
    current = service;
    service.start();
    service.watch();
    const reader = readers[0];
    reader.line({ art: { id: 1, type: "image/png", data: Buffer.from("immagine").toString("base64") } });
    reader.line(PLAYING);
    await waitFor(() => service.status().track !== null);
    const track = service.status().track!;
    expect(track).toMatchObject({ title: "Brano", app_name: "Spotify", state: "playing" });
    // il numero pubblico della copertina non è quello del lettore (non si ripete dopo un riavvio)
    expect(track.art_id).not.toBe(1);
    expect(service.art(track.art_id!)?.data.toString()).toBe("immagine");
    expect(service.art(12345)).toBeNull();

    service.command("play_pause");
    service.command("seek", 500);
    await waitFor(() => reader.commands.length === 2);
    expect(reader.commands).toEqual([{ cmd: "play_pause" }, { cmd: "seek", position: 200 }]);
    expect(() => service.command("previous")).toThrow(NowPlayingError);
    expect(() => service.command("seek", -1)).toThrow(/Posizione/);

    reader.line({ state: "none" });
    await waitFor(() => service.status().track === null);
    expect(() => service.command("next")).toThrow(/Nessun brano/);
    expect(service.art()).toBeNull();
  });

  it("un lettore che cade viene riavviato finché qualcuno guarda", async () => {
    const { service, readers } = makeService();
    current = service;
    service.start();
    service.watch();
    readers[0].crash(1);
    expect(service.status().reader).toBe("restarting");
    await waitFor(() => readers.length === 2, 2000);
    expect(service.status().error).toMatch(/Lettore terminato/);
  });
});

describe("/api/now-playing", () => {
  let app: FastifyInstance;
  let service: NowPlaying;
  let readers: FakeReader[];
  const sameOrigin = { origin: "http://localhost:5010", host: "localhost:5010" };

  const start = async () => {
    ({ service, readers } = makeService());
    service.start();
    app = Fastify({ logger: false });
    registerNowPlaying(app, service);
    await app.ready();
  };
  afterEach(async () => {
    service.stop();
    await app.close();
  });

  it("lo stato accende il lettore; copertina e comandi passano al lettore", async () => {
    await start();
    const first = (await app.inject({ url: "/api/now-playing" })).json();
    expect(first).toMatchObject({ available: true, backend: "windows", reader: "running", track: null });
    expect(typeof first.now).toBe("number");

    readers[0].line({ art: { id: 7, type: "image/jpeg", data: Buffer.from("jpg").toString("base64") } });
    readers[0].line({ ...PLAYING, art_id: 7 });
    await waitFor(() => service.status().track !== null);
    const body = (await app.inject({ url: "/api/now-playing" })).json();
    const art = await app.inject({ url: `/api/now-playing/art?v=${body.track.art_id}` });
    expect(art.statusCode).toBe(200);
    expect(art.headers["content-type"]).toBe("image/jpeg");
    expect(art.headers["cache-control"]).toMatch(/max-age/);
    expect(art.body).toBe("jpg");
    expect((await app.inject({ url: "/api/now-playing/art?v=1" })).statusCode).toBe(404);

    const ok = await app.inject({ method: "POST", url: "/api/now-playing/command", headers: sameOrigin, payload: { action: "next" } });
    expect(ok.statusCode).toBe(204);
    await waitFor(() => readers[0].commands.length === 1);
    expect(readers[0].commands).toEqual([{ cmd: "next" }]);
  });

  it("rifiuta comandi non validi, non disponibili o da altri siti", async () => {
    await start();
    await app.inject({ url: "/api/now-playing" });
    const post = (payload: object, headers: Record<string, string> = sameOrigin) =>
      app.inject({ method: "POST", url: "/api/now-playing/command", headers, payload });

    expect((await post({ action: "next" })).statusCode).toBe(409); // niente in riproduzione
    readers[0].line(PLAYING);
    await waitFor(() => service.status().track !== null);
    expect((await post({ action: "boh" })).statusCode).toBe(400);
    expect((await post({ action: "seek", position: -3 })).statusCode).toBe(400);
    expect((await post({ action: "previous" })).statusCode).toBe(409); // il lettore non lo consente
    expect((await post({ action: "next" }, { origin: "https://evil.example", host: "localhost:5010" })).statusCode).toBe(403);
    expect(readers[0].commands).toEqual([]);
  });
});
