#!/bin/sh
# Camilla Studio - remove the autostart created by install-autostart.sh (Linux and macOS).
# It does not stop a Studio that is running right now (System > "Shut down Studio" does).
# It leaves loginctl linger as it is: other services of yours may rely on it.
#
# Usage: sh scripts/uninstall-autostart.sh [--dry-run]
set -eu

UNIT=camilla-studio.service
LABEL=io.github.camilla-studio

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in it*) IT=1 ;; *) IT=0 ;; esac
t() { if [ "$IT" = 1 ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }

DRY=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) t "opzione sconosciuta: $arg" "unknown option: $arg" >&2; exit 2 ;;
  esac
done
run() {
  if [ "$DRY" = 1 ]; then t "[SIMULAZIONE] $*" "[DRY RUN] $*"; else "$@"; fi
}

case "$(uname -s)" in
  Linux)
    CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}
    case "$CONFIG" in /*) ;; *) CONFIG=$HOME/.config ;; esac
    DEST=$CONFIG/systemd/user/$UNIT
    if [ -f "$DEST" ]; then
      # disable only: a running Studio keeps running until it is shut down
      run systemctl --user disable "$UNIT" 2>/dev/null || true
      run rm -f "$DEST"
      run systemctl --user daemon-reload 2>/dev/null || true
      t "Avvio automatico disattivato: eliminato $DEST" "Autostart disabled: deleted $DEST"
    else
      t "Avvio automatico non attivo: $DEST non esiste" "Autostart not enabled: $DEST does not exist"
    fi
    ;;
  Darwin)
    DEST=$HOME/Library/LaunchAgents/$LABEL.plist
    if [ -f "$DEST" ]; then
      run rm -f "$DEST"
      # the app that started Studio (scripts/macos-launcher.c); one that is running keeps working
      run rm -rf "$HOME/Library/Application Support/Camilla Studio/Camilla Studio.app"
      t "Avvio automatico disattivato: eliminato $DEST" "Autostart disabled: deleted $DEST"
    else
      t "Avvio automatico non attivo: $DEST non esiste" "Autostart not enabled: $DEST does not exist"
    fi
    ;;
  *)
    t "Sistema non supportato: $(uname -s)" "Unsupported system: $(uname -s)" >&2
    exit 1
    ;;
esac
