// Camilla Studio - finestra EQ di un blocco raggruppato della Pipeline (issue #4):
// grafico grande con i soli filtri del blocco, nodi trascinabili e tabella.

import { useEffect, useMemo, useState } from "react";
import { EqEditor, NodeTable } from "../components/EqEditor.tsx";
import { ImportEqDialog } from "../components/ImportEqDialog.tsx";
import { eqChannelFor, MAIN_CHANNEL } from "../eq/plot.ts";
import { filterState } from "../filters/usage.ts";
import { deleteFilterEverywhere } from "../pipeline/edit.ts";
import { blockKeys, blockMembers, insertIntoBlock } from "../pipeline/block.ts";
import { removeFromStep } from "../pipeline/pieces.ts";
import { filterCount } from "../pipeline/groupText.ts";
import type { FilterCategory } from "../pipeline/groups.ts";
import { applyStructural } from "../state/eq.ts";
import { useChannelLabels } from "../state/labels.ts";
import { useStudio } from "../state/store.ts";
import type { CamillaConfig, Filter } from "../types/camilla.ts";
import type { FilterParameters } from "../eq/nodes.ts";
import { t } from "../i18n/index.ts";
// anche fuori dalla Pipeline (pagina Canali, issue #17)
import "./graph.css";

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
  /**
   * Insiemi di canali degli step del blocco (pipeline/block.ts); se mancano si leggono da
   * start..end all'apertura. Per la pagina Canali: quelli dei filtri della striscia.
   */
  keys?: string[];
  /** Insieme di canali preferito per i filtri nuovi (es. il solo canale della striscia). */
  prefer?: string | null;
}

/** Nome libero `PEQ_<n>`: i nomi `eq_<canali>_<n>` restano riservati all'EQ di Studio. */
function freeName(config: CamillaConfig, base = "PEQ"): string {
  const taken = { ...config.filters, ...config.processors };
  let name = `${base}_1`;
  for (let n = 2; name in taken; n++) name = `${base}_${n}`;
  return name;
}

export function GroupEqDialog({ target, locked, onClose, onLocked }: { target: GroupEqTarget; locked: boolean; onClose: () => void; onLocked?: () => void }) {
  const config = useStudio((s) => s.config);
  const labels = useChannelLabels("playback");
  const [names, setNames] = useState<string[]>(target.names);
  const [importing, setImporting] = useState(false);
  // i filtri del blocco si ritrovano dai nomi e dagli insiemi di canali: il bypass di un filtro
  // divide gli step e sposta gli indici mentre la finestra è aperta (issue #15)
  const [keys] = useState(() => target.keys ?? (config ? blockKeys(config, target.start, target.end, target.names) : []));
  const prefer = target.prefer !== undefined ? target.prefer : keys.length === 1 ? keys[0] : null;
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
        const name = freeName(cfg);
        const withFilter = { ...cfg, filters: { ...cfg.filters, [name]: { type, description: null, parameters } as unknown as Filter } };
        const added = insertIntoBlock(withFilter, blockMembers(cfg, keys, live), prefer, name);
        if (!added) return null;
        applyStructural(added);
        setNames((cur) => [...cur, name]);
        return name;
      },
      onRemove: (cfg: CamillaConfig, name: string) => {
        // tolto dal blocco; se non è usato altrove sparisce anche la definizione
        let next = cfg;
        for (const m of blockMembers(cfg, keys, [name]).reverse()) next = removeFromStep(next, m.step, name);
        if (filterState(next, name) === "unused") next = deleteFilterEverywhere(next, name);
        applyStructural(next);
        setNames((cur) => cur.filter((n) => n !== name));
      },
      onRename: (from: string, to: string) => setNames((cur) => cur.map((n) => (n === from ? to : n))),
    }),
    [live, keys, prefer],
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
          {!locked && (
            <button type="button" className="ghost-button" onClick={() => setImporting(true)} title={t("Importa i filtri EQ salvati da REW")}>
              {t("Importa EQ")}
            </button>
          )}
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
      {importing && (
        <ImportEqDialog
          block={{ keys, prefer, names: live, where: target.where }}
          locked={locked}
          onLocked={onLocked}
          onClose={() => setImporting(false)}
          onDone={(r) => setNames((cur) => [...cur.filter((n) => !r.removed.includes(n)), ...r.names])}
        />
      )}
    </div>
  );
}
