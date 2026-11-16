import { t } from "../i18n/index.ts";

/** Testi del dialogo del cambio config dalla barra di stato. */
export function switchPrompt(name: string, unsaved: boolean): { title: string; body: string } {
  return {
    title: t("Caricare {name} in CamillaDSP?", { name }),
    body: t("L'audio può avere un breve stacco.") + (unsaved ? " " + t("Le modifiche non salvate andranno perse.") : ""),
  };
}
