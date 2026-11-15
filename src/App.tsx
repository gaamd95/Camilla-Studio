import { useState } from "react";
import { setView, useUi } from "./state/ui.ts";
import type { ViewId } from "./state/ui.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { ConnectionBadge } from "./components/ConnectionBadge.tsx";
import { DialogHost } from "./components/DialogHost.tsx";
import { Icon } from "./components/Icon.tsx";
import type { IconName } from "./components/Icon.tsx";
import { StatusBar } from "./components/StatusBar.tsx";
import { saveToActive, useBaselineSync, useUnsaved } from "./state/configFiles.ts";
import { ConfigView } from "./views/ConfigView.tsx";
import { EqView } from "./views/EqView.tsx";
import { MetersView } from "./views/MetersView.tsx";
import { MixerView } from "./views/MixerView.tsx";
import { PipelineView } from "./views/PipelineView.tsx";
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
  { id: "configs", label: "Config", icon: "configs" },
  { id: "system", label: "Sistema", icon: "system" },
];

const ADVANCED_VIEWS: ViewDef[] = [
  { id: "mixer", label: "Mixer", icon: "mixer" },
  { id: "pipeline", label: "Pipeline", icon: "pipeline" },
  {
    id: "devices",
    label: "Dispositivi",
    icon: "devices",
    soon: {
      milestone: "M6",
      text: "Dispositivi di ingresso e uscita, frequenza di campionamento, resampler e tutte le altre impostazioni di CamillaDSP.",
    },
  },
];

const VIEWS: ViewDef[] = [...MAIN_VIEWS, ...ADVANCED_VIEWS];

export function App() {
  const viewId = useUi((s) => s.view);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const showAdvanced = advancedOpen || ADVANCED_VIEWS.some((v) => v.id === viewId);
  const view = VIEWS.find((v) => v.id === viewId) ?? VIEWS[0];
  const unsaved = useUnsaved();
  useBaselineSync();

  const navItem = (v: ViewDef) => (
    <button
      key={v.id}
      type="button"
      className="nav-item"
      aria-current={v.id === viewId ? "page" : undefined}
      onClick={() => setView(v.id)}
    >
      <Icon name={v.icon} />
      <span className="nav-label">{v.label}</span>
      {v.soon && <span className="nav-soon">presto</span>}
    </button>
  );

  return (
    <div className="app">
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
        <nav className="nav" aria-label="Sezioni">
          {MAIN_VIEWS.map(navItem)}
          <button
            type="button"
            className="nav-item nav-group-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setAdvancedOpen(!showAdvanced)}
          >
            <span className="nav-group-caret" aria-hidden="true">
              ▶
            </span>
            <span className="nav-label">Avanzate</span>
          </button>
          {showAdvanced && <div className="nav-group">{ADVANCED_VIEWS.map(navItem)}</div>}
        </nav>
      </aside>

      <header className="topbar">
        <h1>{view.label}</h1>
        <div className="topbar-right">
          {unsaved && (
            <span className="unsaved-pill" role="status">
              Modifiche non salvate
              <button type="button" onClick={() => void saveToActive()}>
                Salva
              </button>
            </span>
          )}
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
          <ChannelsView />
        ) : view.id === "eq" ? (
          <EqView />
        ) : view.id === "configs" ? (
          <ConfigView />
        ) : view.id === "mixer" ? (
          <MixerView />
        ) : view.id === "pipeline" ? (
          <PipelineView />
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
