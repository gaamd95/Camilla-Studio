#!/bin/sh
# Camilla Studio - start automatically at login (Linux and macOS).
#
#   Linux:  a systemd user service, ~/.config/systemd/user/camilla-studio.service
#   macOS:  a LaunchAgent, ~/Library/LaunchAgents/io.github.camilla-studio.plist
#
# No administrator rights needed. Messages go to data/studio.log (System > Logs).
# Studio is restarted if it crashes, but not after "Shut down Studio".
#
# Usage:
#   sh scripts/install-autostart.sh            enable at login
#   sh scripts/install-autostart.sh --now      enable and start it now
#   sh scripts/install-autostart.sh --boot     Linux: also start at boot without logging in
#                                              (headless Raspberry Pi; enables loginctl linger)
#   sh scripts/install-autostart.sh --dry-run  show what it would write, change nothing
# To remove it: sh scripts/uninstall-autostart.sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
UNIT=camilla-studio.service
LABEL=io.github.camilla-studio

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in it*) IT=1 ;; *) IT=0 ;; esac
t() { if [ "$IT" = 1 ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }
die() { t "ERRORE: $1" "ERROR: $2" >&2; exit 1; }

NOW=0
BOOT=0
DRY=0
for arg in "$@"; do
  case "$arg" in
    --now) NOW=1 ;;
    --boot) BOOT=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "opzione sconosciuta: $arg" "unknown option: $arg" ;;
  esac
done

NODE=$(command -v node || true)
[ -n "$NODE" ] || die "Node.js non trovato nel PATH." "Node.js not found in PATH."
# A stable path: nvm/fnm shims change with the shell, the real binary does not.
NODE=$(cd "$(dirname "$NODE")" && pwd -P)/$(basename "$NODE")
[ -f "$ROOT/server/index.ts" ] || die "non trovo $ROOT/server/index.ts" "cannot find $ROOT/server/index.ts"
[ -f "$ROOT/dist/index.html" ] || t \
  "Nota: l'interfaccia non è ancora compilata. Esegui una volta ./start-studio.sh (o npm ci && npm run build)." \
  "Note: the interface is not built yet. Run ./start-studio.sh once (or npm ci && npm run build)."

write_file() { # $1 = destination; content on stdin
  if [ "$DRY" = 1 ]; then
    t "[SIMULAZIONE] scriverei $1:" "[DRY RUN] would write $1:"
    sed 's/^/    /'
  else
    mkdir -p "$(dirname "$1")"
    cat > "$1"
  fi
}
run() {
  if [ "$DRY" = 1 ]; then t "[SIMULAZIONE] $*" "[DRY RUN] $*"; else "$@"; fi
}

xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
# systemd: quote for ExecStart/WorkingDirectory ("..." with \ and " escaped, % doubled).
sd_quote() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')"; }

case "$(uname -s)" in
  Linux)
    command -v systemctl >/dev/null 2>&1 || die \
      "systemd non trovato: avvia Studio con ./start-studio.sh --background da un altro meccanismo di avvio." \
      "systemd not found: start Studio with ./start-studio.sh --background from another startup mechanism."
    CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}
    case "$CONFIG" in /*) ;; *) CONFIG=$HOME/.config ;; esac
    DEST=$CONFIG/systemd/user/$UNIT
    LOG=$ROOT/data/studio.log
    run mkdir -p "$ROOT/data"
    write_file "$DEST" <<EOF
# Created by Camilla Studio (scripts/install-autostart.sh). Remove with scripts/uninstall-autostart.sh.
[Unit]
Description=Camilla Studio (web interface for CamillaDSP)
After=pipewire.service pipewire-pulse.service pulseaudio.service

[Service]
Type=simple
WorkingDirectory=$(sd_quote "$ROOT")
# Keeps a single old log: studio.log -> studio.log.1 above 1 MB (same rule as the launchers).
# (\$\$ is a literal \$ for systemd)
ExecStartPre=/bin/sh -c 'f=data/studio.log; [ -f "\$\$f" ] && [ "\$\$(wc -c < "\$\$f")" -gt 1048576 ] && mv -f "\$\$f" "\$\$f.1"; exit 0'
ExecStart=$(sd_quote "$NODE") server/index.ts
StandardOutput=append:$LOG
StandardError=append:$LOG
# SIGTERM to Studio only: it stops the CamillaDSP it manages by itself, and
# "quit leaving CamillaDSP running" keeps working.
KillMode=process
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    run systemctl --user daemon-reload
    run systemctl --user enable "$UNIT"
    if [ "$BOOT" = 1 ]; then
      if run loginctl enable-linger "$(id -un)"; then
        t "Avvio all'accensione: attivo (linger per $(id -un))." "Start at boot: on (linger for $(id -un))."
      else
        t "Non sono riuscito ad attivare il linger. Prova: sudo loginctl enable-linger $(id -un)" \
          "Could not enable linger. Try: sudo loginctl enable-linger $(id -un)"
      fi
    fi
    if [ "$NOW" = 1 ]; then run systemctl --user restart "$UNIT"; fi
    t "Avvio automatico attivato: $DEST" "Autostart enabled: $DEST"
    t "  Stato:    systemctl --user status $UNIT" "  Status:   systemctl --user status $UNIT"
    [ "$NOW" = 1 ] || t "  Avvialo ora: systemctl --user start $UNIT" "  Start it now: systemctl --user start $UNIT"
    ;;
  Darwin)
    DEST=$HOME/Library/LaunchAgents/$LABEL.plist
    LOG=$ROOT/data/studio.log
    run mkdir -p "$ROOT/data"
    write_file "$DEST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Created by Camilla Studio (scripts/install-autostart.sh). Remove with scripts/uninstall-autostart.sh. -->
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$NODE")</string>
    <string>server/index.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml_escape "$ROOT")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>$(xml_escape "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml_escape "$LOG")</string>
</dict>
</plist>
EOF
    if [ "$NOW" = 1 ]; then
      run launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
      # bootout returns before Studio has quit: until then bootstrap fails with "5: Input/output error"
      if [ "$DRY" = 0 ]; then
        i=0
        while [ "$i" -lt 60 ] && launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; do sleep 0.5; i=$((i + 1)); done
      fi
      run launchctl bootstrap "gui/$(id -u)" "$DEST"
    fi
    t "Avvio automatico attivato: $DEST" "Autostart enabled: $DEST"
    [ "$NOW" = 1 ] || t "Camilla Studio partirà da solo al prossimo accesso." "Camilla Studio will start by itself at your next login."
    ;;
  *)
    die "sistema non supportato: $(uname -s)" "unsupported system: $(uname -s)"
    ;;
esac
