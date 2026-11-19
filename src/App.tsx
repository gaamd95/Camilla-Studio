import { useLayoutEffect, useRef, useState } from "react";
import { setView, useUi } from "./state/ui.ts";
import type { ViewId } from "./state/ui.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { ConnectionBadge } from "./components/ConnectionBadge.tsx";
import { DialogHost } from "./components/DialogHost.tsx";
import { Icon } from "./components/Icon.tsx";
import type { IconName } from "./components/Icon.tsx";
import { EditLockToggle, LockGate, LockNotice } from "./components/EditLockToggle.tsx";
import { UNLOCK_HINT, useEditLock, useEditLockSync } from "./state/lock.ts";
import { useUpdateAvailable, useUpdatePoll } from "./state/update.ts";
import { t } from "./i18n/index.ts";
import { StatusBar } from "./components/StatusBar.tsx";
import { StartupErrorBanner } from "./components/StartupErrorBanner.tsx";
import { useCamillaStatusPoll } from "./state/camillaStatus.ts";
import { discardWithConfirm, saveToActive, useBaselineSync, useUnsaved } from "./state/configFiles.ts";
import { ConfigView } from "./views/ConfigView.tsx";
import { FiltersView } from "./views/FiltersView.tsx";
import { DevicesView } from "./views/DevicesView.tsx";
import { EqView } from "./views/EqView.tsx";
import { MetersView } from "./views/MetersView.tsx";
import { MixerView } from "./views/MixerView.tsx";
import { PipelineGraphView } from "./views/PipelineGraphView.tsx";
import { SystemView } from "./views/SystemView.tsx";
import { usePhoneLayout } from "./views/PhoneListen.tsx";

interface ViewDef {
  id: ViewId;
  label: string;
  icon: IconName;
  /** Solo per le viste non ancora costruite. */
}

const MAIN_VIEWS: ViewDef[] = [
  { id: "meters", label: "Ascolto", icon: "meters" },
  { id: "channels", label: "Canali", icon: "channels" },
  { id: "eq", label: "EQ", icon: "eq" },
  { id: "mixer", label: "Matrice", icon: "mixer" },
  { id: "pipeline", label: "Pipeline", icon: "pipeline" },
  { id: "filters", label: "Filtri", icon: "filters" },
  { id: "devices", label: "Dispositivi", icon: "devices" },
  { id: "configs", label: "Config", icon: "configs" },
  { id: "system", label: "Sistema", icon: "system" },
];

const VIEWS = MAIN_VIEWS;

const NAV_KEY = "camilla.nav";
function initialNav(): "rail" | "full" {
  try {
    const v = localStorage.getItem(NAV_KEY);
    if (v === "rail" || v === "full") return v;
  } catch {
    /* ignorato */
  }
  return window.innerWidth <= 1200 ? "rail" : "full";
}

export function App() {
  const [nav, setNav] = useState(initialNav);
  const toggleNav = () => {
    const next = nav === "rail" ? "full" : "rail";
    setNav(next);
    try {
      localStorage.setItem(NAV_KEY, next);
    } catch {
      /* ignorato */
    }
  };
  const viewId = useUi((s) => s.view);
  const view = VIEWS.find((v) => v.id === viewId) ?? VIEWS[0];
  const unsaved = useUnsaved();
  useBaselineSync();
  useEditLockSync();
  const locked = useEditLock((s) => s.locked);
  useUpdatePoll();
  useCamillaStatusPoll();
  const update = useUpdateAvailable();
  const phone = usePhoneLayout();

  // telefono: menu in alto e isola in basso galleggiano sopra il contenuto; le loro altezze
  // (che cambiano con i dettagli aperti, l'avviso di modifiche e la zona della barra di stato)
  // diventano il margine del contenuto
  const appRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!app || !phone) return;
    const top = app.querySelector<HTMLElement>(".sidebar");
    const bottom = app.querySelector<HTMLElement>(".statusbar");
    const measure = () => {
      const h = app.getBoundingClientRect().height;
      let topEdge = top ? top.getBoundingClientRect().bottom : 0;
      let bottomEdge = 0;
      if (bottom) {
        const r = bottom.getBoundingClientRect();
        // la barra di stato può stare sotto il menu (riquadri in alto) o in fondo
        // (solo i riquadri: i dettagli aperti si sovrappongono al contenuto senza spostarlo)
        const tiles = bottom.querySelector(".status-state")?.getBoundingClientRect();
        if (r.top < h / 2) topEdge = Math.max(topEdge, tiles ? tiles.bottom : r.bottom);
        else bottomEdge = h - r.top;
      }
      app.style.setProperty("--phone-top", `${Math.round(topEdge)}px`);
      app.style.setProperty("--phone-bottom", `${Math.round(bottomEdge)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (top) ro.observe(top);
    if (bottom) ro.observe(bottom);
    ro.observe(app);
    return () => {
      ro.disconnect();
      app.style.removeProperty("--phone-top");
      app.style.removeProperty("--phone-bottom");
    };
  }, [phone]);

  const unsavedPill = unsaved && (
    <span className="unsaved-pill" role="status">
      {t("Modifiche non salvate")}
      <button type="button" className="unsaved-save" onClick={() => void saveToActive()}>
        {t("Salva")}
      </button>
      <button
        type="button"
        className="unsaved-discard"
        disabled={locked}
        title={locked ? t(UNLOCK_HINT) : t("Torna alla config salvata")}
        onClick={() => void discardWithConfirm()}
      >
        {t("Scarta")}
      </button>
    </span>
  );

  const navItem = (v: ViewDef) => {
    const dot = v.id === "system" && update.available;
    const label = dot ? `${t(v.label)} · ${t("Versione {v} disponibile", { v: update.latest ?? "" })}` : t(v.label);
    return (
      <button
        key={v.id}
        type="button"
        className="nav-item"
        title={label}
        aria-label={dot ? label : undefined}
        aria-current={v.id === viewId ? "page" : undefined}
        onClick={() => setView(v.id)}
      >
        <span className="nav-icon">
          <Icon name={v.icon} />
          {dot && <span className="nav-dot" aria-hidden="true" />}
        </span>
        <span className="nav-label">{t(v.label)}</span>
      </button>
    );
  };

  return (
    <div className="app" data-nav={nav} data-phone={phone || undefined} ref={appRef}>
      <aside className="sidebar">
        {phone ? (
          <button type="button" className="brand" aria-label={t("Ricarica Camilla Studio")} title={t("Ricarica Camilla Studio")} onClick={() => window.location.reload()}>
            <img className="brand-mark" src="/brand/camilla-studio-mark.svg" alt="" />
          </button>
        ) : (
          <div className="brand">
            <img className="brand-name" src="/brand/camilla-studio-logo.svg" alt="Camilla Studio" />
            <img className="brand-mark" src="/brand/camilla-studio-mark.svg" alt="Camilla Studio" />
          </div>
        )}
        <nav className="nav" aria-label={t("Sezioni")}>
          {MAIN_VIEWS.map(navItem)}
        </nav>
        {phone && (
          <div className="side-actions">
            <EditLockToggle />
          </div>
        )}
      </aside>

      {!phone && (
        <header className="topbar">
          <button type="button" className="nav-toggle" onClick={toggleNav} aria-label={nav === "rail" ? t("Espandi il menu") : t("Comprimi il menu")} aria-expanded={nav === "full"}>
            ☰
          </button>
          <h1>{t(view.label)}</h1>
          <div className="topbar-right">
            {unsavedPill}
            <EditLockToggle />
            <ConnectionBadge />
          </div>
        </header>
      )}

      <LockNotice />
      <main className="content">
        <StartupErrorBanner />
        {view.id === "channels" ? (
          <LockGate>
            <ChannelsView />
          </LockGate>
        ) : view.id === "eq" ? (
          <EqView />
        ) : view.id === "configs" ? (
          <LockGate>
            <ConfigView />
          </LockGate>
        ) : view.id === "mixer" ? (
          <LockGate>
            <MixerView />
          </LockGate>
        ) : view.id === "pipeline" ? (
          <PipelineGraphView />
        ) : view.id === "filters" ? (
          <LockGate>
            <FiltersView />
          </LockGate>
        ) : view.id === "devices" ? (
          <LockGate>
            <DevicesView />
          </LockGate>
        ) : view.id === "system" ? (
          <SystemView />
        ) : (
          <MetersView />
        )}
      </main>

      <StatusBar
        notice={phone ? unsavedPill || undefined : undefined}
      />
      <DialogHost />
    </div>
  );
}
