export type IconName = "meters" | "channels" | "eq" | "mixer" | "pipeline" | "configs" | "devices" | "system" | "lock" | "sync" | "sync-in";

const PATHS: Record<IconName, React.ReactNode> = {
  meters: (
    <>
      <path d="M5 20V10M10 20V4M15 20v-8M20 20V7" />
    </>
  ),
  channels: (
    <>
      <rect x="3" y="3" width="4.5" height="18" rx="1.2" />
      <rect x="9.75" y="3" width="4.5" height="18" rx="1.2" />
      <rect x="16.5" y="3" width="4.5" height="18" rx="1.2" />
      <path d="M5.25 14v3M12 9v8M18.75 11.5v5.5" />
    </>
  ),
  eq: (
    <>
      <path d="M2 14c3 0 4-7 7-7s4 10 7 10 3-5 6-5" />
      <circle cx="9" cy="7" r="1.6" />
      <circle cx="16" cy="17" r="1.6" />
    </>
  ),
  mixer: (
    <>
      <path d="M6 3v18M12 3v18M18 3v18" />
      <rect x="4" y="13" width="4" height="3.5" rx="1" />
      <rect x="10" y="6" width="4" height="3.5" rx="1" />
      <rect x="16" y="11" width="4" height="3.5" rx="1" />
    </>
  ),
  pipeline: (
    <>
      <rect x="2.5" y="9" width="5" height="6" rx="1.2" />
      <rect x="9.5" y="9" width="5" height="6" rx="1.2" />
      <rect x="16.5" y="9" width="5" height="6" rx="1.2" />
      <path d="M7.5 12h2M14.5 12h2" />
    </>
  ),
  configs: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  devices: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <circle cx="12" cy="14.5" r="3" />
      <circle cx="12" cy="7.5" r="1.2" />
    </>
  ),
  system: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4M7 9l2 1.5L7 12M11.5 12H14" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  /** sincronizzazione nei due sensi */
  sync: (
    <>
      <path d="M4 9h13l-3-3M20 15H7l3 3" />
    </>
  ),
  /** sincronizzazione in un solo senso (volume di sistema -> fader) */
  "sync-in": (
    <>
      <path d="M4 12h14l-4-4M18 12l-4 4" />
    </>
  ),
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
