import { useState } from "react";
import { setView, useUi } from "./state/ui.ts";
import type { ViewId } from "./state/ui.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { ConnectionBadge } from "./components/ConnectionBadge.tsx";
import { DialogHost } from "./components/DialogHost.tsx";
import { Icon } from "./components/Icon.tsx";
import type { IconName } from "./components/Icon.tsx";
import { EditLockToggle, LockGate } from "./components/EditLockToggle.tsx";
import { UNLOCK_HINT, useEditLock, useEditLockSync } from "./state/lock.ts";
import { LangSwitch } from "./components/LangSwitch.tsx";
import { t } from "./i18n/index.ts";
import { StatusBar } from "./components/StatusBar.tsx";
import { discardWithConfirm, saveToActive, useBaselineSync, useUnsaved } from "./state/configFiles.ts";
import { ConfigView } from "./views/ConfigView.tsx";
import { DevicesView } from "./views/DevicesView.tsx";
import { EqView } from "./views/EqView.tsx";
import { MetersView } from "./views/MetersView.tsx";
import { MixerView } from "./views/MixerView.tsx";
import { PipelineGraphView } from "./views/PipelineGraphView.tsx";
import { PlaceholderView } from "./views/PlaceholderView.tsx";
import { SystemView } from "./views/SystemView.tsx";

interface ViewDef {
  id: ViewId;
  label: string;
  icon: IconName;
  /** Solo per le viste non ancora costruite. */
  soon?: { milestone: string; text: string };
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

  const navItem = (v: ViewDef) => (
    <button
      key={v.id}
      type="button"
      className="nav-item"
      title={t(v.label)}
      aria-current={v.id === viewId ? "page" : undefined}
      onClick={() => setView(v.id)}
    >
      <Icon name={v.icon} />
      <span className="nav-label">{t(v.label)}</span>
      {v.soon && <span className="nav-soon">presto</span>}
    </button>
  );

  return (
    <div className="app" data-nav={nav}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-name">
            Camilla <b>Studio</b>
          </span>
        </div>
        <nav className="nav" aria-label={t("Sezioni")}>
          {MAIN_VIEWS.map(navItem)}
        </nav>
      </aside>

      <header className="topbar">
        <button type="button" className="nav-toggle" onClick={toggleNav} aria-label={nav === "rail" ? t("Espandi il menu") : t("Comprimi il menu")} aria-expanded={nav === "full"}>
          ☰
        </button>
        <h1>{t(view.label)}</h1>
        <div className="topbar-right">
          {unsaved && (
            <span className="unsaved-pill" role="status">
              {t("Modifiche non salvate")}
              <button type="button" onClick={() => void saveToActive()}>
                {t("Salva")}
              </button>
              <button
                type="button"
                disabled={locked}
                title={locked ? UNLOCK_HINT : t("Torna alla config salvata")}
                onClick={() => void discardWithConfirm()}
              >
                {t("Scarta")}
              </button>
            </span>
          )}
          <LangSwitch />
          <EditLockToggle />
          <ConnectionBadge />
        </div>
      </header>

      <main className="content">
        {view.soon ? (
          <PlaceholderView
            icon={view.icon}
            title={view.label}
            milestone={view.soon.milestone}
            text={view.soon.text}
          />
        ) : view.id === "channels" ? (
          <LockGate>
            <ChannelsView />
          </LockGate>
        ) : view.id === "eq" ? (
          <LockGate>
            <EqView />
          </LockGate>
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
