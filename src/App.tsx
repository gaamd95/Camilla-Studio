import { useState } from "react";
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
import { DevicesView } from "./views/DevicesView.tsx";
import { EqView } from "./views/EqView.tsx";
import { MetersView } from "./views/MetersView.tsx";
import { MixerView } from "./views/MixerView.tsx";
import { PipelineGraphView } from "./views/PipelineGraphView.tsx";
import { SystemView } from "./views/SystemView.tsx";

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
    <div className="app" data-nav={nav}>
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-name" src="/brand/camilla-studio-logo.svg" alt="Camilla Studio" />
          <img className="brand-mark" src="/brand/camilla-studio-mark.svg" alt="Camilla Studio" />
        </div>
        <nav className="nav" aria-label={t("Sezioni")}>
          {MAIN_VIEWS.map(navItem)}
        </nav>
      </aside>

      <header className="topbar">
        <button type="button" className="nav-toggle" onClick={toggleNav} aria-label={nav === "rail" ? t("Espandi il menu") : t("Comprimi il menu")} aria-expanded={nav === "full"}>
          ☰
        </button>
        <img className="topbar-mark" src="/brand/camilla-studio-mark.svg" alt="" aria-hidden="true" />
        <h1>{t(view.label)}</h1>
        <div className="topbar-right">
          {unsaved && (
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
          )}
          <EditLockToggle />
          <ConnectionBadge />
        </div>
      </header>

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

      <StatusBar />
      <DialogHost />
    </div>
  );
}
