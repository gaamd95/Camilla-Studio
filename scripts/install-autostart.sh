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

# macOS: the small app that starts Node, so that macOS can ask for the Microphone permission
# (see scripts/macos-launcher.c). Sets LAUNCHER, empty if it cannot be built.
# Built again only when its source changes: a new build has to ask for the permission again.
LAUNCHER=
build_launcher() {
  src=$ROOT/scripts/macos-launcher.c
  app="$HOME/Library/Application Support/Camilla Studio/Camilla Studio.app"
  bin="$app/Contents/MacOS/camilla-studio"
  if [ "$DRY" = 1 ]; then t "[SIMULAZIONE] creerei $app" "[DRY RUN] would build $app"; LAUNCHER=$bin; return 0; fi
  if [ -x "$bin" ] && cmp -s "$src" "$app/Contents/Resources/macos-launcher.c"; then LAUNCHER=$bin; return 0; fi
  # without the command line tools, cc would only open a window that offers to install them
  xcode-select -p >/dev/null 2>&1 || return 1
  new="$app.new"
  rm -rf "$new"
  mkdir -p "$new/Contents/MacOS" "$new/Contents/Resources/en.lproj" "$new/Contents/Resources/it.lproj" || return 1
  cp "$src" "$new/Contents/Resources/macos-launcher.c" || return 1
  cat > "$new/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$LABEL</string>
  <key>CFBundleName</key><string>Camilla Studio</string>
  <key>CFBundleDisplayName</key><string>Camilla Studio</string>
  <key>CFBundleExecutable</key><string>camilla-studio</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>CamillaDSP needs it to receive audio from its capture device, including virtual ones such as BlackHole.</string>
</dict>
</plist>
EOF
  echo '"NSMicrophoneUsageDescription" = "CamillaDSP needs it to receive audio from its capture device, including virtual ones such as BlackHole.";' > "$new/Contents/Resources/en.lproj/InfoPlist.strings"
  echo '"NSMicrophoneUsageDescription" = "Serve a CamillaDSP per ricevere l’audio dal dispositivo di cattura, anche virtuale come BlackHole.";' > "$new/Contents/Resources/it.lproj/InfoPlist.strings"
  if cc -O2 -Wall -o "$new/Contents/MacOS/camilla-studio" "$src" && codesign --force --sign - "$new"; then
    rm -rf "$app"
    mv "$new" "$app" && LAUNCHER=$bin && return 0
  fi
  rm -rf "$new"
  return 1
}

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
    build_launcher || t \
      "ATTENZIONE: non riesco a creare l'app che chiede il permesso Microfono: CamillaDSP potrebbe ricevere solo silenzio. Installa gli strumenti da riga di comando (xcode-select --install) e rilancia questo script." \
      "WARNING: could not build the app that asks for the Microphone permission: CamillaDSP may only receive silence. Install the command line tools (xcode-select --install) and run this script again."
    LAUNCHER_ARG=
    [ -z "$LAUNCHER" ] || LAUNCHER_ARG="
    <string>$(xml_escape "$LAUNCHER")</string>"
    write_file "$DEST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Created by Camilla Studio (scripts/install-autostart.sh). Remove with scripts/uninstall-autostart.sh. -->
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>$LAUNCHER_ARG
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
    [ -z "$LAUNCHER" ] || t "  Se macOS chiede l'accesso al microfono per Camilla Studio, consentilo: senza, CamillaDSP riceve solo silenzio." \
      "  If macOS asks for microphone access for Camilla Studio, allow it: without it CamillaDSP only receives silence."
    [ "$NOW" = 1 ] || t "Camilla Studio partirà da solo al prossimo accesso." "Camilla Studio will start by itself at your next login."
    ;;
  *)
    die "sistema non supportato: $(uname -s)" "unsupported system: $(uname -s)"
    ;;
esac
