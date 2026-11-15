/** Testi del dialogo del cambio config dalla barra di stato. */
export function switchPrompt(name: string, unsaved: boolean): { title: string; body: string } {
  return {
    title: `Caricare ${name} in CamillaDSP?`,
    body: "L'audio può avere un breve stacco." + (unsaved ? " Le modifiche non salvate andranno perse." : ""),
  };
}
