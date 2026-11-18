import { t } from "../i18n/index.ts";
import { useCamillaStatus } from "../state/camillaStatus.ts";
import { useStudio } from "../state/store.ts";
import { startupErrorText } from "./StartupErrorBanner.tsx";

const TEXT = {
  open: "Connesso",
  connecting: "Connessione…",
  closed: "Non connesso",
} as const;

export function ConnectionBadge() {
  const connection = useStudio((s) => s.connection);
  const settings = useStudio((s) => s.settings);
  const target = settings ? `${settings.camilla_host}:${settings.camilla_port}` : "CamillaDSP";
  const startupError = useCamillaStatus((s) => s.startupError);
  const failed = connection !== "open" && startupError !== null;

  return (
    <div
      className="conn"
      data-status={connection}
      data-failed={failed ? "true" : undefined}
      role="status"
      title={failed ? startupErrorText(startupError).title : undefined}
    >
      <span className="led" />
      <span className="conn-text">{t(TEXT[connection])}{failed ? ` · ${t("CamillaDSP non parte")}` : ""}</span>
      <span className="conn-target">{target}</span>
    </div>
  );
}
