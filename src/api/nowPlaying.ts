import { t, withLang } from "../i18n/index.ts";
/** Client REST del brano in riproduzione (/api/now-playing). I tipi ricalcano server/services/nowPlaying.ts. */

export type NowPlayingAction = "play_pause" | "next" | "previous" | "seek";

export interface NowPlayingTrack {
  state: "playing" | "paused" | "stopped";
  app: string;
  app_name: string;
  title: string;
  artist: string;
  album: string;
  /** Secondi al momento `updated` (orologio del server); null se l'app non lo dice. */
  position: number | null;
  duration: number | null;
  updated: number | null;
  art_id: number | null;
  can: { play_pause: boolean; next: boolean; previous: boolean; seek: boolean };
}

export interface NowPlayingStatus {
  available: boolean;
  backend: "windows" | "mpris" | null;
  reader: "stopped" | "running" | "restarting";
  track: NowPlayingTrack | null;
  /** Orologio del server al momento della risposta. */
  now: number;
  error: string | null;
}

async function request<T>(url: string, body?: unknown): Promise<T | null> {
  const response = await fetch(
    url,
    withLang({
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  if (response.status === 204) return null;
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // risposta senza JSON
  }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error;
    throw new Error(message ?? t("Richiesta non riuscita ({code})", { code: response.status }));
  }
  return data as T;
}

export const nowPlayingApi = {
  status: async () => (await request<NowPlayingStatus>("/api/now-playing")) as NowPlayingStatus,
  command: async (action: NowPlayingAction, position?: number) => {
    await request("/api/now-playing/command", position === undefined ? { action } : { action, position });
  },
  artUrl: (id: number) => `/api/now-playing/art?v=${id}`,
};
