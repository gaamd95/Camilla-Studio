// Camilla Studio - appunti dei filtri (vista elenco della Pipeline): "Copia" su un filtro, poi
// "Incolla" in un'altra entità, collegato (stesso filtro) o come copia indipendente.

import { create } from "zustand";

interface FilterClipboard {
  /** Filtro copiato, o null. */
  name: string | null;
}

export const useFilterClipboard = create<FilterClipboard>(() => ({ name: null }));

export const copyFilterToClipboard = (name: string) => useFilterClipboard.setState({ name });
export const clearFilterClipboard = () => useFilterClipboard.setState({ name: null });
