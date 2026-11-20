export type IconName = "meters" | "channels" | "eq" | "mixer" | "pipeline" | "filters" | "configs" | "devices" | "system" | "lock" | "sync" | "sync-in" | "play" | "pause" | "next" | "previous" | "note" | "chevron-down" | "volume-low" | "volume-high" | "link" | "unlink" | "trash" | "copy" | "rename";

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
  filters: (
    <>
      <path d="M3 5h18l-7 8v6l-4 2v-8z" />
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
  // trasporto del brano in riproduzione: forme piene, si leggono meglio dei contorni a colpo d'occhio
  play: <path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z" fill="currentColor" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" />
      <rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" />
    </>
  ),
  next: (
    <>
      <path d="M5 6.3v11.4a.7.7 0 0 0 1.1.6l8.4-5.7a.7.7 0 0 0 0-1.2L6.1 5.7A.7.7 0 0 0 5 6.3z" fill="currentColor" />
      <path d="M18.5 5.5v13" strokeWidth="2.2" />
    </>
  ),
  previous: (
    <>
      <path d="M19 6.3v11.4a.7.7 0 0 1-1.1.6l-8.4-5.7a.7.7 0 0 1 0-1.2l8.4-5.7a.7.7 0 0 1 1.1.6z" fill="currentColor" />
      <path d="M5.5 5.5v13" strokeWidth="2.2" />
    </>
  ),
  /** chiude la vista espansa del brano (scende verso il basso) */
  "chevron-down": <path d="M6 9l6 6 6-6" />,
  /** volume nella vista espansa del brano */
  "volume-low": <path d="M4 9.5h3l4-3.5v12l-4-3.5H4z" fill="currentColor" />,
  "volume-high": (
    <>
      <path d="M3 9.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor" />
      <path d="M14 9a4 4 0 0 1 0 6M16.8 6.5a7.5 7.5 0 0 1 0 11" />
    </>
  ),
  /** catena: collega */
  link: (
    <>
      <path d="M10 13.5a4 4 0 0 0 5.7.3l2.8-2.8a4 4 0 0 0-5.7-5.7L11.5 6.6" />
      <path d="M14 10.5a4 4 0 0 0-5.7-.3l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.3-1.3" />
    </>
  ),
  /** catena barrata: scollega */
  unlink: (
    <>
      <path d="M10 13.5a4 4 0 0 0 5.7.3l2.8-2.8a4 4 0 0 0-5.7-5.7L11.5 6.6" />
      <path d="M14 10.5a4 4 0 0 0-5.7-.3l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.3-1.3" />
      <path d="M4 4l16 16" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M10 11v6M14 11v6" />
      <path d="M6 7l1 13h10l1-13M9 7V4h6v3" />
    </>
  ),
  rename: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13 7l4 4" />
    </>
  ),
  /** segnaposto della copertina */
  note: (
    <>
      <path d="M9 18V5.5l11-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="17.5" cy="16" r="2.5" />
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
