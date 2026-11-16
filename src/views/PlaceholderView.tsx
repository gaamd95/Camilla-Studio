import { Icon } from "../components/Icon.tsx";
import type { IconName } from "../components/Icon.tsx";
import { t } from "../i18n/index.ts";

export interface PlaceholderViewProps {
  icon: IconName;
  title: string;
  milestone: string;
  text: string;
}

export function PlaceholderView({ icon, title, milestone, text }: PlaceholderViewProps) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={34} />
      </div>
      <div className="empty-title">{title}</div>
      <p>{text}</p>
      <span className="empty-tag">{t("In arrivo")} · {milestone}</span>
    </div>
  );
}
