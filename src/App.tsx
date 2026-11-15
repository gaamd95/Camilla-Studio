import { useState } from "react";
import { ConnectionBadge } from "./components/ConnectionBadge.tsx";
import { DialogHost } from "./components/DialogHost.tsx";
import { Icon } from "./components/Icon.tsx";
import type { IconName } from "./components/Icon.tsx";
import { StatusBar } from "./components/StatusBar.tsx";
import { saveToActive, useBaselineSync, useUnsaved } from "./state/configFiles.ts";
import { ConfigView } from "./views/ConfigView.tsx";
import { EqView } from "./views/EqView.tsx";
import { MetersView } from "./views/MetersView.tsx";
import { PlaceholderView } from "./views/PlaceholderView.tsx";
import { SystemView } from "./views/SystemView.tsx";

type ViewId = "meters" | "eq" | "mixer" | "pipeline" | "configs" | "devices" | "system";

interface ViewDef {
  id: ViewId;
  label: string;
  icon: IconName;
  /** Solo per le viste non ancora costruite. */
  soon?: { milestone: string; text: string };
}

const VIEWS: ViewDef[] = [
  { id: "meters", label: "Meter e volume", icon: "meters" },
  { id: "eq", label: "EQ", icon: "eq" },
  {
    id: "mixer",
    label: "Mixer",
    icon: "mixer",
    soon: {
      milestone: "M5",
      text: "Matrice ingressi × uscite con guadagno, inversione di fase, mute ed etichette dei canali.",
    },
  },
  {
    id: "pipeline",
    label: "Pipeline",
    icon: "pipeline",
    soon: {
      milestone: "M5",
      text: "La catena di elaborazione a blocchi: riordino, bypass e assegnazione dei canali, con Gain e Delay a fader.",
    },
  },
  {
    id: "configs",
    label: "Config",
    icon: "configs",
  },
  {
    id: "devices",
    label: "Dispositivi",
    icon: "devices",
    soon: {
      milestone: "M6",
      text: "Dispositivi di ingresso e uscita, frequenza di campionamento, resampler e tutte le altre impostazioni di CamillaDSP.",
    },
  },
  { id: "system", label: "Sistema", icon: "system" },
];

export function App() {
  const [viewId, setViewId] = useState<ViewId>("meters");
  const view = VIEWS.find((v) => v.id === viewId) ?? VIEWS[0];
  const unsaved = useUnsaved();
  useBaselineSync();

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
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className="nav-item"
              aria-current={v.id === viewId ? "page" : undefined}
              onClick={() => setViewId(v.id)}
            >
              <Icon name={v.icon} />
              <span className="nav-label">{v.label}</span>
              {v.soon && <span className="nav-soon">presto</span>}
            </button>
          ))}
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
        ) : view.id === "eq" ? (
          <EqView />
        ) : view.id === "configs" ? (
          <ConfigView />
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
