import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n/index.ts";
import { nowPlayingApi } from "../api/nowPlaying.ts";
import type { NowPlayingAction, NowPlayingStatus } from "../api/nowPlaying.ts";
import { formatTime, positionAt } from "../lib/nowPlayingTime.ts";
import { formatDb } from "../lib/meterMath.ts";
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
 * Un tocco su copertina o titolo apre la vista espansa (NowPlayingFull); `volume` è il fader
 * mostrato in fondo a quella vista (il Main).
 */
export function NowPlayingBar({
  compact = false,
  volume,
  volumeControls,
}: {
  compact?: boolean;
  volume?: NowPlayingVolume;
  /** Se c'è, nella vista espansa al posto del cursore semplice (es. gli stessi comandi del Main del telefono). */
  volumeControls?: ReactNode;
}) {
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
  const [expanded, setExpanded] = useState(false);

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

  const controls = (big: boolean) => (
    <div className="np-controls">
      <button
        type="button"
        className="np-btn"
        aria-label={t("Brano precedente")}
        disabled={!track.can.previous}
        onClick={() => send("previous")}
      >
        <Icon name="previous" size={big ? 34 : 20} />
      </button>
      <button
        type="button"
        className="np-btn np-play"
        aria-label={playing ? t("Pausa") : t("Riproduci")}
        disabled={!track.can.play_pause}
        onClick={() => send("play_pause")}
      >
        <Icon name={playing ? "pause" : "play"} size={big ? 44 : compact ? 22 : 24} />
      </button>
      <button
        type="button"
        className="np-btn"
        aria-label={t("Brano successivo")}
        disabled={!track.can.next}
        onClick={() => send("next")}
      >
        <Icon name="next" size={big ? 34 : 20} />
      </button>
    </div>
  );

  const timeline = (remaining: boolean) =>
    hasTimeline && (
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
        <span className="np-clock">{remaining ? `−${formatTime(Math.max(0, duration - shown))}` : formatTime(duration)}</span>
      </div>
    );

  const cover = (iconSize: number) =>
    art ? (
      <img src={art} alt="" decoding="async" draggable={false} onError={() => setArtFailed(track.art_id)} />
    ) : (
      <Icon name="note" size={iconSize} />
    );

  const open = () => setExpanded(true);
  const openKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };

  return (
    <>
      <section className={compact ? "np np-compact" : "np"} data-state={state} aria-label={t("Brano in riproduzione")}>
        <div className="np-grid">
          <div className="np-art np-open" aria-hidden="true" onClick={open}>
            {cover(compact ? 20 : 24)}
          </div>

          <div
            className="np-meta np-open"
            role="button"
            tabIndex={0}
            aria-label={t("Apri il brano a schermo intero")}
            onClick={open}
            onKeyDown={openKey}
          >
            <Marquee className="np-title" text={title} />
            {subtitle && <Marquee className="np-sub" text={subtitle} />}
            {track.app_name && <div className="np-app">{track.app_name}</div>}
          </div>

          {controls(false)}
          {timeline(false)}
        </div>
      </section>
      {expanded &&
        createPortal(
          <NowPlayingFull
            state={state}
            title={title}
            artist={track.artist}
            album={track.album}
            app={track.app_name}
            art={art}
            cover={cover(56)}
            timeline={timeline(true)}
            controls={controls(true)}
            volume={volume}
            volumeControls={volumeControls}
            onClose={() => setExpanded(false)}
          />,
          document.body,
        )}
    </>
  );
}

/** Fader da mostrare in fondo alla vista espansa (il Main). */
export interface NowPlayingVolume {
  name: string;
  /** dB, null se non ancora letto. */
  db: number | null;
  mute: boolean;
  enabled: boolean;
  min: number;
  max: number;
  onVolume: (db: number) => void;
  onMute: (mute: boolean) => void;
}

/** Volume nella vista espansa: tocco sull'altoparlante = mute, poi il cursore. */
function FullVolume({ v }: { v: NowPlayingVolume }) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? v.db;
  const fraction = shown === null ? 0 : Math.min(1, Math.max(0, (shown - v.min) / (v.max - v.min)));
  const off = !v.enabled || shown === null;
  return (
    <div className="np-vol" data-muted={v.mute}>
      <button
        type="button"
        className="np-btn np-vol-mute"
        aria-pressed={v.mute}
        aria-label={v.mute ? t("Togli il mute a {name}", { name: v.name }) : t("Mute {name}", { name: v.name })}
        disabled={off}
        onClick={() => v.onMute(!v.mute)}
      >
        <Icon name="volume-low" size={20} />
      </button>
      <div className="np-rail np-vol-rail" style={{ ["--f" as string]: fraction }}>
        <div className="np-level" />
        <div className="np-knob" />
        <input
          className="np-input"
          type="range"
          min={v.min}
          max={v.max}
          step={0.5}
          value={shown ?? v.min}
          disabled={off}
          aria-label={t("Volume {name}", { name: v.name })}
          onChange={(e) => {
            const db = Number(e.currentTarget.value);
            setDrag(db);
            v.onVolume(db);
          }}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          onBlur={() => setDrag(null)}
        />
      </div>
      <Icon name="volume-high" size={22} />
      <span className="np-vol-db">
        {v.mute ? t("Mute") : shown === null ? "—" : `${formatDb(shown)} dB`}
      </span>
    </div>
  );
}

/** Trascinamento verso il basso (px) oltre il quale la vista espansa si chiude. */
const SWIPE_CLOSE_PX = 90;

/**
 * Vista espansa del brano: copertina grande su uno sfondo che ne riprende i colori, titolo e
 * artista, barra del tempo con trascorso e mancante (trascinabile se l'app lo consente), comandi
 * grandi e il volume del Main. A tutto schermo sul telefono, finestra centrata altrove. Si chiude
 * con la freccia, con Esc, toccando fuori o trascinando verso il basso.
 */
function NowPlayingFull(props: {
  state: string | undefined;
  title: string;
  artist: string | null;
  album: string | null;
  app: string | null;
  art: string | null;
  cover: ReactNode;
  timeline: ReactNode;
  controls: ReactNode;
  volume?: NowPlayingVolume;
  volumeControls?: ReactNode;
  onClose: () => void;
}) {
  const { onClose } = props;
  const [dy, setDy] = useState(0);
  const start = useRef<{ y: number; id: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // trascinamento verso il basso per chiudere, non sulle barre né sui pulsanti
  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest(".np-rail, button")) return;
    start.current = { y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDy(Math.max(0, e.clientY - start.current.y));
  };
  const onUp = () => {
    if (!start.current) return;
    start.current = null;
    if (dy > SWIPE_CLOSE_PX) onClose();
    else setDy(0);
  };
  const subtitle = [props.artist, props.album].filter(Boolean).join(" · ");

  return (
    <div className="np-full-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section
        className="np np-full"
        data-state={props.state}
        role="dialog"
        aria-modal="true"
        aria-label={t("Brano in riproduzione")}
        style={dy > 0 ? { transform: `translateY(${dy}px)`, transition: "none" } : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {props.art && <img className="np-full-bg" src={props.art} alt="" aria-hidden="true" draggable={false} />}
        <header className="np-full-head">
          <button type="button" className="np-full-grip" aria-label={t("Chiudi")} onClick={onClose} />
        </header>
        <div className="np-full-art" aria-hidden="true">
          {props.cover}
        </div>
        <div className="np-full-meta">
          <Marquee className="np-title" text={props.title} />
          {subtitle && <Marquee className="np-sub" text={subtitle} />}
          {props.app && <div className="np-app">{props.app}</div>}
        </div>
        {props.timeline}
        {props.controls}
        {props.volumeControls ? <div className="np-full-vol">{props.volumeControls}</div> : props.volume && <FullVolume v={props.volume} />}
      </section>
    </div>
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
