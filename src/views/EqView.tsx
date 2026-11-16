import { EqEditor, NodeTable } from "../components/EqEditor.tsx";
import { LabelEditor } from "../components/LabelEditor.tsx";
import { MAIN_CHANNEL } from "../eq/plot.ts";
import { useChannelLabels } from "../state/labels.ts";
import { setEqChannel, useUi } from "../state/ui.ts";
import { t } from "../i18n/index.ts";

export function EqView() {
  const channel = useUi((s) => s.eqChannel);
  const selected = useUi((s) => s.eqSelected);
  const labels = useChannelLabels("playback");

  return (
    <div className="eq-view">
      <EqEditor
        channel={channel}
        onChannelChange={setEqChannel}
        initialSelected={selected}
        renderAside={(views, shown) => (
          <section className="panel eq-panel">
            <header className="panel-head">
              <h2>{t("Filtri")}</h2>
              <span className="panel-sub">{shown === MAIN_CHANNEL ? t("Main · tutte le uscite") : labels[shown]}</span>
              <LabelEditor side="playback" />
            </header>
            <NodeTable views={views} labels={labels} onGoMain={() => setEqChannel(MAIN_CHANNEL)} />
          </section>
        )}
      />
    </div>
  );
}
