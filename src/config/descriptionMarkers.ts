// Camilla Studio - righe di Studio nella `description` della config.
//
// CamillaDSP non ha campi per le informazioni di Studio (coppie stereo, step divisi dal bypass):
// stanno in righe della description della config che iniziano con `studio-<nome>:`, così
// viaggiano con il file. Il resto è il testo dell'utente: le pagine mostrano e modificano solo
// quello (`userText` / `withUserText`), le righe di Studio restano com'erano.

const MARKER = /^studio-(stereo|split):/i;

/** Una riga scritta da Studio (non testo dell'utente). */
export const isMarkerLine = (line: string) => MARKER.test(line.trim());

const lines = (description: string | null | undefined) => (description ?? "").split(/\r?\n/);

/** La riga che inizia con `prefix`, o null. */
export function markerLine(description: string | null | undefined, prefix: string): string | null {
  const p = prefix.toLowerCase();
  return lines(description).find((l) => l.trim().toLowerCase().startsWith(p))?.trim() ?? null;
}

/** Il testo dell'utente, senza le righe di Studio. */
export function userText(description: string | null | undefined): string | null {
  if (description == null) return null;
  const text = lines(description)
    .filter((l) => !isMarkerLine(l))
    .join("\n")
    .trim();
  return text === "" ? null : text;
}

function join(text: string | null | undefined, markers: readonly string[]): string | null {
  const body = (text ?? "").trim();
  const all = [body, ...markers.filter((m) => m !== "")].filter((s) => s !== "").join("\n");
  return all === "" ? null : all;
}

const markersOf = (description: string | null | undefined) => lines(description).map((l) => l.trim()).filter(isMarkerLine);

/** Description con il testo dell'utente `text` e le righe di Studio già presenti in `current`. */
export function withUserText(current: string | null | undefined, text: string | null | undefined): string | null {
  // una riga di Studio scritta a mano nel testo non conta: restano quelle vere
  return join(userText(text), markersOf(current));
}

/** Sostituisce (o toglie, con `line` vuota) la riga che inizia con `prefix`. */
export function withMarkerLine(description: string | null | undefined, prefix: string, line: string): string | null {
  const p = prefix.toLowerCase();
  const others = markersOf(description).filter((l) => !l.toLowerCase().startsWith(p));
  const ordered = [...others, line].sort((a, b) => a.localeCompare(b));
  return join(userText(description), ordered);
}
