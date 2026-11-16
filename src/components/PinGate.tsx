import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { remoteApi } from "../api/system.ts";
import { t } from "../i18n/index.ts";

let started = false;

/** Se Studio ha un PIN per i dispositivi remoti lo chiede prima di mostrare l'interfaccia. */
export function PinGate({ onReady, children }: { onReady: () => void; children: ReactNode }) {
  const [state, setState] = useState<"checking" | "need" | "ok">("checking");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const ready = () => {
    if (!started) {
      started = true;
      onReady();
    }
    setState("ok");
  };

  useEffect(() => {
    remoteApi.authStatus().then(
      (s) => (s.pin_required && !s.authenticated ? setState("need") : ready()),
      () => ready(), // server non raggiungibile: l'interfaccia mostrerà lo stato di connessione
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === "ok") return <>{children}</>;
  if (state === "checking") return null;
  return (
    <form
      className="pin-gate"
      onSubmit={(e) => {
        e.preventDefault();
        remoteApi.login(pin).then(ready, (err: Error) => setError(err.message));
      }}
    >
      <h1>
        Camilla <b>Studio</b>
      </h1>
      <p>{t("Inserisci il PIN per collegarti.")}</p>
      <input
        className="eq-input"
        type="password"
        inputMode="numeric"
        autoComplete="current-password"
        autoFocus
        value={pin}
        onChange={(e) => setPin(e.target.value)}
      />
      <button type="submit" className="ghost-button cfg-primary" disabled={pin.length < 4}>
        {t("Entra")}
      </button>
      {error && <p className="sys-error">{error}</p>}
    </form>
  );
}
