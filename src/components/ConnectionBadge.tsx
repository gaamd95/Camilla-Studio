import { t } from "../i18n/index.ts";
import { useStudio } from "../state/store.ts";

const TEXT = {
  open: "Connesso",
  connecting: "Connessione…",
  closed: "Non connesso",
} as const;

export function ConnectionBadge() {
  const connection = useStudio((s) => s.connection);
  const settings = useStudio((s) => s.settings);
  const target = settings ? `${settings.camilla_host}:${settings.camilla_port}` : "CamillaDSP";

  return (
    <div className="conn" data-status={connection} role="status">
      <span className="led" />
      <span className="conn-text">{t(TEXT[connection])}</span>
      <span className="conn-target">{target}</span>
    </div>
  );
}
