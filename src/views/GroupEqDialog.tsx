// Camilla Studio - finestra EQ di un blocco raggruppato della Pipeline (issue #4):
// grafico grande con i soli filtri del blocco, nodi trascinabili e tabella.

import { useEffect, useMemo, useState } from "react";
import { EqEditor, NodeTable } from "../components/EqEditor.tsx";
import { eqChannelFor, MAIN_CHANNEL } from "../eq/plot.ts";
import { filterState } from "../filters/usage.ts";
import { deleteFilterEverywhere } from "../pipeline/edit.ts";
import { addFilterToGroup } from "../pipeline/groups.ts";
import { removeFromStep } from "../pipeline/pieces.ts";
import { cutSet, isCutAt } from "../pipeline/splits.ts";
import { filterCount } from "../pipeline/groupText.ts";
import type { FilterCategory, GroupMember } from "../pipeline/groups.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, Filter, FilterStep } from "../types/camilla.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import { t } from "../i18n/index.ts";

export interface GroupEqTarget {
  /** Step della corsa a cui appartiene il blocco (compresi). */
  start: number;
  end: number;
  category: FilterCategory;
  names: string[];
  /** Testo per l'intestazione, es. "Out 3, Out 4". */
  where: string;
  /** Uscita da mostrare per prima. */
  channel: number;
}

/**
 * Dove sono oggi i filtri del blocco, nell'ordine della pipeline. Il bypass di un filtro dal
 * dialogo divide lo step e sposta gli indici (issue #15): la fine segue i pezzi legati.
 */
function membersOf(config: CamillaConfig, start: number, end: number, names: readonly string[]): GroupMember[] {
  const wanted = new Set(names);
  const out: GroupMember[] = [];
  const cuts = cutSet(config);
  let last = end;
  while (isCutAt(config, cuts, last)) last++;
  for (let s = start; s <= last; s++) {
    const step = config.pipeline?.[s];
    if (step?.type !== "Filter") continue;
    (step as FilterStep).names.forEach((name, position) => {
      if (wanted.has(name)) out.push({ step: s, position, name });
    });
  }
  return out;
}

export function GroupEqDialog({ target, locked, onClose, onLocked }: { target: GroupEqTarget; locked: boolean; onClose: () => void; onLocked?: () => void }) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const [names, setNames] = useState<string[]>(target.names);
  const [channel, setChannel] = useState(() => (config ? eqChannelFor(config, target.names[0] ?? "", target.channel) : target.channel));

  // i filtri eliminati o rinominati altrove escono dal blocco
  const live = useMemo(() => names.filter((n) => config?.filters?.[n]), [names, config]);
  useEffect(() => {
    if (config && live.length === 0) onClose();
  }, [config, live.length, onClose]);

  const focus = useMemo(
    () => ({
      names: live,
      onAdd: (cfg: CamillaConfig, parameters: FilterParameters, type: "Biquad" | "BiquadCombo" = "Biquad") => {
        const members = membersOf(cfg, target.start, target.end, live);
        const added = addFilterToGroup(cfg, { key: "", category: target.category, members }, {
          type,
          description: null,
          parameters,
        } as unknown as Filter);
        if (!added) return null;
        applyStructural(added.config);
        setNames((cur) => [...cur, added.name]);
        return added.name;
      },
      onRemove: (cfg: CamillaConfig, name: string) => {
        // tolto dal blocco; se non è usato altrove sparisce anche la definizione
        let next = cfg;
        for (const m of membersOf(cfg, target.start, target.end, [name]).reverse()) next = removeFromStep(next, m.step, name);
        if (filterState(next, name) === "unused") next = deleteFilterEverywhere(next, name);
        applyStructural(next);
        setNames((cur) => cur.filter((n) => n !== name));
      },
      onRename: (from: string, to: string) => setNames((cur) => cur.map((n) => (n === from ? to : n))),
    }),
    [live, target.start, target.end, target.category],
  );

  return (
    <div className="gr-eq-backdrop" data-ui onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gr-eq-card" role="dialog" aria-label={t("EQ del blocco")}>
        <header className="gr-eq-head">
          <strong>{target.category === "crossover" ? t("Crossover") : "EQ"}</strong>
          <span className="gr-eq-where">
            {target.where} · {filterCount(live.length)}
          </span>
          <span className="gr-eq-spacer" />
          <button type="button" className="ghost-button" onClick={onClose} aria-label={t("Chiudi")}>
            ×
          </button>
        </header>
        <p className="gr-eq-note">
          {t("Doppio clic sul grafico per aggiungere un filtro al blocco. La curva è la risposta dei soli filtri del blocco. Nella tabella i valori si scrivono direttamente e ⋮⋮ cambia l'ordine.")}
        </p>
        <div className="eq-view">
          <EqEditor
            channel={channel}
            onChannelChange={setChannel}
            showChannels={false}
            readOnly={locked}
            onRefuse={onLocked}
            onEscape={onClose}
            focus={focus}
            renderAside={(views, shown, selection) => (
              <section className="panel">
                <NodeTable views={views} labels={labels} onGoMain={() => setChannel(MAIN_CHANNEL)} selection={selection} readOnly={locked} channel={shown} />
              </section>
            )}
          />
        </div>
      </div>
    </div>
  );
}
