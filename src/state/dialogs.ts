import { create } from "zustand";
import { t } from "../i18n/index.ts";

export interface DialogOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  /** Senza annulla: solo un avviso. */
  infoOnly?: boolean;
  danger?: boolean;
  /** Seconda azione (accanto a Annulla e alla conferma): il risultato è "alt". */
  altLabel?: string;
  /** Se presente, il dialogo chiede un testo. */
  input?: { label: string; value: string; placeholder?: string };
}

interface Pending extends DialogOptions {
  resolve: (result: { ok: boolean; value: string }) => void;
}

export const useDialogs = create<{ current: Pending | null }>(() => ({ current: null }));

function open(options: DialogOptions): Promise<{ ok: boolean; value: string }> {
  return new Promise((resolve) => {
    // un solo dialogo alla volta: il precedente, se c'è, si considera annullato
    useDialogs.getState().current?.resolve({ ok: false, value: "" });
    useDialogs.setState({ current: { ...options, resolve } });
  });
}

export function closeDialog(ok: boolean, value = ""): void {
  const current = useDialogs.getState().current;
  useDialogs.setState({ current: null });
  current?.resolve({ ok, value });
}

export async function askConfirm(options: Omit<DialogOptions, "input">): Promise<boolean> {
  return (await open(options)).ok;
}

/** Conferma con tre esiti: azione principale, azione alternativa o annulla (null). */
export async function askChoice(options: Omit<DialogOptions, "input"> & { altLabel: string }): Promise<"ok" | "alt" | null> {
  const r = await open(options);
  return r.ok ? (r.value === "alt" ? "alt" : "ok") : null;
}

/** Chiede un testo; null se annullato. */
export async function askText(options: DialogOptions & { input: NonNullable<DialogOptions["input"]> }): Promise<string | null> {
  const result = await open(options);
  return result.ok ? result.value.trim() : null;
}

export async function showMessage(title: string, body: string): Promise<void> {
  await open({ title, body, infoOnly: true, confirmLabel: t("Ok") });
}
