import { useMemo } from "react";
import { channelLabel } from "../lib/meterMath.ts";
import { effectiveLabels, useEq } from "./eq.ts";
import type { LabelSide } from "./eq.ts";
import { useStudio } from "./store.ts";

/** Nomi dei canali da mostrare: bozza, poi CamillaDSP, poi "In 1" / "Out 1". */
export function useChannelLabels(side: LabelSide): string[] {
  const count = useStudio((s) => s.config?.devices[side].channels ?? 0);
  const fromWs = useStudio((s) => s.labels?.[side]);
  const fromConfig = useStudio((s) => s.config?.devices[side].labels);
  const draft = useEq((s) => s.labelDraft);
  return useMemo(() => {
    const labels = effectiveLabels(side, draft, fromWs, fromConfig);
    const prefix = side === "capture" ? "In" : "Out";
    return Array.from({ length: count }, (_, i) => channelLabel(labels, i, prefix));
  }, [side, count, fromWs, fromConfig, draft]);
}
