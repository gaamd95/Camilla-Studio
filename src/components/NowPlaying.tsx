import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { t } from "../i18n/index.ts";
import { nowPlayingApi } from "../api/nowPlaying.ts";
import type { NowPlayingAction, NowPlayingStatus } from "../api/nowPlaying.ts";
import { formatTime, positionAt } from "../lib/nowPlayingTime.ts";
import { Icon } from "./Icon.tsx";
import "./nowPlaying.css";

/** Intervallo di lettura con un lettore disponibile; senza, si riprova di rado. */
const POLL_MS = 1000;
const POLL_UNAVAILABLE_MS = 60_000;
const POLL_ERROR_MS = 5000;
/** Per quanto un comando appena dato vince sullo stato letto (il lettore impiega un attimo). */
const OPTIMISTIC_MS = 1500;

interface Received {
  status: NowPlayingStatus;
  /** performance.now() alla ricezione: la posizione avanza con l'orologio locale, non con quello del server. */
  at: number;
}

/**
 * Stato del brano in riproduzione, riletto ogni secondo mentre il componente è montato e la pagina
 * è in primo piano (su iPhone/iPad in background la lettura si ferma; al ritorno riparte subito).
 * Il server tiene acceso il proprio lettore solo finché arrivano queste richieste.
 */
export function useNowPlaying(): { received: Received | null; refresh: () => void } {
  const [received, setReceived] = useState<Received | null>(null);
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;

    const tick = async () => {
      window.clearTimeout(timer);
      if (cancelled || inFlight) return;
      if (document.visibilityState === "hidden") return; // riparte da onVisible
      inFlight = true;
      let delay = POLL_MS;
      try {
        const status = await nowPlayingApi.status();
        if (!cancelled) setReceived({ status, at: performance.now() });
        if (!status.available) delay = POLL_UNAVAILABLE_MS;
      } catch {
        if (!cancelled) setReceived(null);
        delay = POLL_ERROR_MS;
      } finally {
        inFlight = false;
      }
      if (!cancelled) timer = window.setTimeout(tick, delay);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    kick.current = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, 250);
    };

    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const refresh = useCallback(() => kick.current(), []);
  return { received, refresh };
}

const swallow = () => {
  // comando non riuscito: lo stato riletto mostra com'è davvero
};

/**
 * Striscia del brano in riproduzione: copertina, titolo, artista/album, comandi di trasporto e
 * barra di avanzamento trascinabile. Non compare se non suona niente o il sistema non lo supporta.
 * `compact`: versione per il telefono (agganciata sopra il Main).
 */
export function NowPlayingBar({ compact = false }: { compact?: boolean }) {
  const { received, refresh } = useNowPlaying();
  const [now, setNow] = useState(() => performance.now());
  const [optimistic, setOptimistic] = useState<{ state?: "playing" | "paused"; seek?: number; at: number } | null>(null);
  const [drag, setDragState] = useState<number | null>(null);
  // pointerup e touchend arrivano entrambi su iOS: il ref evita di mandare due volte lo stesso seek
  const dragRef = useRef<number | null>(null);
  const setDrag = (value: number | null) => {
    dragRef.current = value;
    setDragState(value);
  };
  const [artFailed, setArtFailed] = useState<number | null>(null);

  const track = received?.status.track ?? null;
  const fresh = optimistic !== null && now - optimistic.at < OPTIMISTIC_MS;
  const state = fresh && optimistic?.state ? optimistic.state : track?.state;
  const playing = state === "playing";

  // la barra avanza da sola tra una lettura e l'altra
  useEffect(() => {
    if (!playing && !fresh) return;
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, [playing, fresh]);
  useEffect(() => setNow(performance.now()), [received]);

  if (!received || !track) return null;

  let position = positionAt({ ...track, state: state ?? track.state }, received.status.now, received.at, now);
  if (fresh && optimistic?.seek !== undefined) {
    position = Math.min(track.duration ?? 0, optimistic.seek + (playing ? (now - optimistic.at) / 1000 : 0));
  }
  const shown = drag ?? position;
  const duration = track.duration;
  const hasTimeline = shown !== null && duration !== null;

  const send = (action: NowPlayingAction, seek?: number) => {
    const at = performance.now();
    if (action === "play_pause") setOptimistic({ state: playing ? "paused" : "playing", at });
    else if (action === "seek" && seek !== undefined) setOptimistic({ seek, at });
    else setOptimistic(null);
    nowPlayingApi.command(action, seek).catch(swallow).finally(refresh);
  };
  const commitSeek = () => {
    const target = dragRef.current;
    if (target === null) return;
    setDrag(null);
    send("seek", target);
  };

  const title = track.title || track.app_name;
  const subtitle = [track.artist, track.album].filter(Boolean).join(" · ");
  const art = track.art_id !== null && artFailed !== track.art_id ? nowPlayingApi.artUrl(track.art_id) : null;

  return (
    <section className={compact ? "np np-compact" : "np"} data-state={state} aria-label={t("Brano in riproduzione")}>
      <div className="np-grid">
        <div className="np-art" aria-hidden="true">
          {art ? (
            <img src={art} alt="" decoding="async" draggable={false} onError={() => setArtFailed(track.art_id)} />
          ) : (
            <Icon name="note" size={compact ? 20 : 24} />
          )}
        </div>

        <div className="np-meta">
          <Marquee className="np-title" text={title} />
          {subtitle && <Marquee className="np-sub" text={subtitle} />}
          {track.app_name && <div className="np-app">{track.app_name}</div>}
        </div>

        <div className="np-controls">
          <button
            type="button"
            className="np-btn"
            aria-label={t("Brano precedente")}
            disabled={!track.can.previous}
            onClick={() => send("previous")}
          >
            <Icon name="previous" size={20} />
          </button>
          <button
            type="button"
            className="np-btn np-play"
            aria-label={playing ? t("Pausa") : t("Riproduci")}
            disabled={!track.can.play_pause}
            onClick={() => send("play_pause")}
          >
            <Icon name={playing ? "pause" : "play"} size={compact ? 22 : 24} />
          </button>
          <button
            type="button"
            className="np-btn"
            aria-label={t("Brano successivo")}
            disabled={!track.can.next}
            onClick={() => send("next")}
          >
            <Icon name="next" size={20} />
          </button>
        </div>

        {hasTimeline && (
          <div className="np-time">
            <span className="np-clock">{formatTime(shown)}</span>
            <div className="np-rail" style={{ ["--f" as string]: duration > 0 ? shown / duration : 0 }}>
              <div className="np-level" />
              <div className="np-knob" />
              <input
                className="np-input"
                type="range"
                min={0}
                max={duration}
                step={1}
                value={shown}
                disabled={!track.can.seek}
                aria-label={t("Posizione nel brano")}
                aria-valuetext={t("{pos} di {total}", { pos: formatTime(shown), total: formatTime(duration) })}
                onChange={(e) => setDrag(Number(e.currentTarget.value))}
                onPointerUp={commitSeek}
                onPointerCancel={() => setDrag(null)}
                onTouchEnd={commitSeek}
                onKeyUp={commitSeek}
                onBlur={commitSeek}
              />
            </div>
            <span className="np-clock">{formatTime(duration)}</span>
          </div>
        )}
      </div>
    </section>
  );
}

/** Velocità di scorrimento del testo troppo lungo, in px al secondo. */
const MARQUEE_PX_PER_S = 30;

/**
 * Riga di testo su una sola linea: se non ci sta, ogni tanto scorre fino alla fine e torna
 * indietro (pausa all'inizio e alla fine). Se ci sta resta ferma; con "riduci movimento"
 * resta ferma e troncata con i puntini.
 */
function Marquee({ text, className }: { text: string; className: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLSpanElement | null>(null);
  const [shift, setShift] = useState(0);

  useLayoutEffect(() => {
    const el = box.current;
    const span = inner.current;
    if (!el || !span) return;
    const measure = () => {
      const extra = Math.ceil(span.offsetWidth - el.clientWidth);
      setShift(extra > 2 ? extra : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  // metà del ciclo in movimento (andata + ritorno), il resto in pausa; almeno 8 s
  const duration = Math.max(8, (4 * shift) / MARQUEE_PX_PER_S);
  const style = shift > 0 ? ({ "--np-shift": `-${shift}px`, "--np-marquee-s": `${duration}s` } as CSSProperties) : undefined;
  return (
    <div ref={box} className={className} title={text} data-marquee={shift > 0 ? "" : undefined} style={style}>
      <span ref={inner} className="np-marquee-text">
        {text}
      </span>
    </div>
  );
}
