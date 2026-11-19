// Camilla Studio - stato dei blocchi raggruppati della Pipeline (issue #4).
// - `enabled`: raggruppare o no (preferenza di questo dispositivo, localStorage);
// - `separated`: filtri che l'utente ha tolto dal loro blocco, salvati dal server
//   accanto al layout della config attiva (data/layout/<config>.json).

import { useEffect } from "react";
import { create } from "zustand";
import { layoutApi } from "../api/configs.ts";
import { activeConfigName } from "./configFiles.ts";
import { useStudio } from "./store.ts";

const ENABLED_KEY = "camilla-studio.pipeline.grouped";

function loadEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

interface GroupsState {
  enabled: boolean;
  /** Config a cui si riferisce `separated`. */
  config: string | null;
  separated: ReadonlySet<string>;
}

export const useGroups = create<GroupsState>(() => ({ enabled: loadEnabled(), config: null, separated: new Set() }));

export function setGroupingEnabled(enabled: boolean): void {
  useGroups.setState({ enabled });
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
  } catch {
    /* ignorato */
  }
}

function saveSeparated(next: ReadonlySet<string>): void {
  useGroups.setState({ separated: next });
  const config = useGroups.getState().config;
  if (config) void layoutApi.saveSeparated(config, [...next]).catch(() => undefined);
}

/** Toglie questi filtri dal loro blocco (ognuno resta da solo). */
export function separateFilters(names: readonly string[]): void {
  const next = new Set(useGroups.getState().separated);
  for (const n of names) next.add(n);
  saveSeparated(next);
}

/** Rimette i filtri nel raggruppamento automatico. */
export function regroupFilters(names: readonly string[]): void {
  const next = new Set(useGroups.getState().separated);
  for (const n of names) next.delete(n);
  saveSeparated(next);
}

/** Carica i filtri separati della config attiva (e li ricarica quando cambia). */
export function useSeparatedFilters(): ReadonlySet<string> {
  const configPath = useStudio((s) => s.configPath);
  const name = activeConfigName(configPath);
  useEffect(() => {
    if (useGroups.getState().config === name) return;
    useGroups.setState({ config: name, separated: new Set() });
    if (!name) return;
    let alive = true;
    layoutApi.getSeparated(name).then(
      (list) => {
        if (alive && useGroups.getState().config === name) useGroups.setState({ separated: new Set(list) });
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [name]);
  return useGroups((s) => s.separated);
}
