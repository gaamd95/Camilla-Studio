#!/usr/bin/env bash
# Camilla Studio + CamillaDSP - guided installation for Linux, Raspberry Pi and macOS
# (counterpart of install.ps1).
#
# From a fresh copy of the repository to a working system: checks Node.js, downloads CamillaDSP
# (official GitHub release HEnquist/camilladsp, SHA256 verified), prepares folders, statefile and
# a minimal passthrough config, writes studio.yml, builds Studio and, on request, enables the
# autostart and starts everything.
# It can be run again at any time: it never overwrites existing configs, coeffs, statefile.yml
# or studio.yml (it makes a backup first). Of the statefile it only updates config_path when the
# chosen config is a different one; a config's device changes only if you ask (.bak copy first).
#
# Usage:
#   ./install.sh                                   guided, asks questions
#   ./install.sh --dry-run --unattended            show what it would do, change nothing
#   ./install.sh --unattended --yes --autostart --start-now
#   ./install.sh --camilla-archive ~/camilladsp-linux-aarch64.tar.gz      offline install
#
# Options:
#   --dir DIR                CamillaDSP folder (default: ~/camilladsp)
#   --camilla-version V      CamillaDSP version to download (default: 4.1.3)
#   --camilla-archive FILE   use an already downloaded .tar.gz (offline)
#   --skip-download          camilladsp is already in the folder
#   --dry-run                show what it would do, change nothing
#   --unattended             no questions: use the options and the defaults
#   --yes                    with --unattended: accept the CamillaDSP download
#   --capture-type T         Alsa | Pulse | Jack (Linux), CoreAudio (macOS)
#   --capture-device NAME    e.g. hw:Loopback,1 (Alsa); empty = default where allowed
#   --playback-type T, --playback-device NAME
#   --samplerate N, --channels-in N, --channels-out N, --chunksize N, --camilla-port N
#   --no-device-scan         do not ask CamillaDSP for the device list
#   --autostart              enable the autostart (with --unattended)
#   --boot                   Linux: with the autostart, also start at boot without logging in
#   --start-now              start Studio at the end (with --unattended)
#   --lang it|en             language of the messages (default: from the locale)
set -euo pipefail

REPO=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
HELPERS=$REPO/scripts/install-helpers.mjs
STAMP=$(date +%Y%m%d-%H%M%S)
LOG_FILE=$REPO/data/install.log
SUMMARY=()

# ---------------------------------------------------------------- options
INSTALL_DIR=$HOME/camilladsp
DIR_GIVEN=0
CAMILLA_VERSION=4.1.3
CAMILLA_ARCHIVE=
SKIP_DOWNLOAD=0
DRY=0
UNATTENDED=0
YES=0
CAPTURE_TYPE=; CAPTURE_DEVICE=; CAPTURE_DEVICE_SET=0
PLAYBACK_TYPE=; PLAYBACK_DEVICE=; PLAYBACK_DEVICE_SET=0
SAMPLERATE=48000; CHANNELS_IN=2; CHANNELS_OUT=2; CHUNKSIZE=1024; CAMILLA_PORT=1234
SET_SR=0; SET_CI=0; SET_CO=0; SET_CS=0
NO_SCAN=0
AUTOSTART=0
BOOT=0
START_NOW=0
LANG_OPT=

need_value() { [ $# -ge 2 ] && [ -n "${2-}" ] || { echo "Option $1 needs a value (see --help)" >&2; exit 2; }; }
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) need_value "$@"; INSTALL_DIR=$2; DIR_GIVEN=1; shift ;;
    --camilla-version) need_value "$@"; CAMILLA_VERSION=${2#v}; shift ;;
    --camilla-archive) need_value "$@"; CAMILLA_ARCHIVE=$2; shift ;;
    --skip-download) SKIP_DOWNLOAD=1 ;;
    --dry-run|--whatif) DRY=1 ;;
    --unattended) UNATTENDED=1 ;;
    --yes|-y) YES=1 ;;
    --capture-type) need_value "$@"; CAPTURE_TYPE=$2; shift ;;
    --capture-device) CAPTURE_DEVICE=${2-}; CAPTURE_DEVICE_SET=1; shift ;;
    --playback-type) need_value "$@"; PLAYBACK_TYPE=$2; shift ;;
    --playback-device) PLAYBACK_DEVICE=${2-}; PLAYBACK_DEVICE_SET=1; shift ;;
    --samplerate) need_value "$@"; SAMPLERATE=$2; SET_SR=1; shift ;;
    --channels-in) need_value "$@"; CHANNELS_IN=$2; SET_CI=1; shift ;;
    --channels-out) need_value "$@"; CHANNELS_OUT=$2; SET_CO=1; shift ;;
    --chunksize) need_value "$@"; CHUNKSIZE=$2; SET_CS=1; shift ;;
    --camilla-port) need_value "$@"; CAMILLA_PORT=$2; shift ;;
    --no-device-scan) NO_SCAN=1 ;;
    --autostart) AUTOSTART=1 ;;
    --boot) BOOT=1 ;;
    --start-now) START_NOW=1 ;;
    --lang) need_value "$@"; LANG_OPT=$2; shift ;;
    -h|--help) sed -n '2,38p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

if [ -z "$LANG_OPT" ]; then
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in it*) LANG_OPT=it ;; *) LANG_OPT=en ;; esac
fi
t() { if [ "$LANG_OPT" = it ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }

# ---------------------------------------------------------------- output
if [ -t 1 ]; then C_RED=$'\e[31m'; C_GRN=$'\e[32m'; C_YEL=$'\e[33m'; C_CYN=$'\e[36m'; C_DIM=$'\e[2m'; C_OFF=$'\e[0m'
else C_RED=; C_GRN=; C_YEL=; C_CYN=; C_DIM=; C_OFF=; fi

log_line() {
  [ "$DRY" = 1 ] && return 0
  mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null && printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >> "$LOG_FILE" 2>/dev/null || true
}
say() { printf '%s%s%s\n' "${2-}" "$1" "${2:+$C_OFF}"; log_line "$1"; }
title() { echo; say "== $1" "$C_CYN"; }
plan() { say "[$(t SIMULAZIONE 'DRY RUN')] $1" "$C_YEL"; }
fail() { say "$(t ERRORE ERROR): $1" "$C_RED"; log_line "$(t 'Installazione interrotta.' 'Installation aborted.')"; exit 1; }
add_summary() { SUMMARY+=("$1"); }

# Answer from option, default (--unattended) or question.
ask() { # $1 question, $2 default -> echo answer
  if [ "$UNATTENDED" = 1 ]; then printf '%s' "$2"; return; fi
  local answer suffix=""
  [ -n "$2" ] && suffix=" [$2]"
  read -r -p "$1$suffix: " answer </dev/tty || answer=
  answer=$(printf '%s' "$answer" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
  printf '%s' "${answer:-$2}"
}
ask_yes_no() { # $1 question, $2 default (1/0), $3 forced (1 or empty) -> exit status
  [ "${3-}" = 1 ] && return 0
  if [ "$UNATTENDED" = 1 ]; then [ "$2" = 1 ]; return; fi
  local hint a
  if [ "$2" = 1 ]; then hint=$(t S/n Y/n); else hint=$(t s/N y/N); fi
  while true; do
    read -r -p "$1 ($hint) " a </dev/tty || a=
    a=$(printf '%s' "$a" | tr '[:upper:]' '[:lower:]')
    case "$a" in
      '') [ "$2" = 1 ]; return ;;
      s|si|sì|y|yes) return 0 ;;
      n|no) return 1 ;;
    esac
  done
}
yq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }   # YAML single-quoted string
is_uint() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }

# ---------------------------------------------------------------- 1. prerequisites
OS=; ARCH=
check_prerequisites() {
  title "$(t '1. Controllo dei prerequisiti' '1. Checking prerequisites')"
  case "$(uname -s)" in
    Linux) OS=linux ;;
    Darwin) OS=macos ;;
    *) fail "$(t "sistema non supportato: $(uname -s). Su Windows usa install.ps1." "unsupported system: $(uname -s). On Windows use install.ps1.")" ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) ARCH=amd64 ;;
    aarch64|arm64) ARCH=aarch64 ;;
    armv7l|armv7*|armhf) ARCH=armv7 ;;
    *) ARCH=unknown ;;
  esac
  say "$(t Sistema System): $OS-$ARCH"
  [ "$ARCH" = unknown ] && say "$(t "Architettura $(uname -m) senza build ufficiale di CamillaDSP: servirà --camilla-archive o --skip-download." "Architecture $(uname -m) has no official CamillaDSP build: you will need --camilla-archive or --skip-download.")" "$C_YEL"

  if ! command -v node >/dev/null 2>&1; then
    say "$(t 'Node.js non trovato: serve per far girare Camilla Studio.' 'Node.js not found: it is needed to run Camilla Studio.')" "$C_YEL"
    node_hint
    fail "$(t 'Installa Node.js 22.18 o più recente e rilancia ./install.sh.' 'Install Node.js 22.18 or newer and run ./install.sh again.')"
  fi
  local v
  v=$(node -p 'process.versions.node' 2>/dev/null || echo 0)
  if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)'; then
    say "$(t "Node.js $v è troppo vecchio: serve 22.18 o superiore." "Node.js $v is too old: 22.18 or newer is required.")" "$C_YEL"
    node_hint
    fail "$(t 'Aggiorna Node.js e rilancia ./install.sh.' 'Update Node.js and run ./install.sh again.')"
  fi
  say "Node.js $v OK"; add_summary "Node.js $v"
  command -v npm >/dev/null 2>&1 || fail "$(t 'npm non trovato (di solito arriva con Node.js).' 'npm not found (it usually comes with Node.js).')"
  command -v tar >/dev/null 2>&1 || fail "$(t 'tar non trovato.' 'tar not found.')"
  if command -v git >/dev/null 2>&1; then say "$(t 'git presente (facoltativo)' 'git found (optional)')"
  else say "$(t 'git non presente (facoltativo: serve solo per aggiornare con git pull)' 'git not found (optional: only needed to update with git pull)')"; fi
}
node_hint() {
  if [ "$OS" = macos ]; then
    say "$(t '  Per esempio: brew install node   oppure il pacchetto da https://nodejs.org' '  For example: brew install node   or the package from https://nodejs.org')"
  else
    say "$(t '  I pacchetti delle distribuzioni sono spesso vecchi. Per esempio:' '  Distribution packages are often too old. For example:')"
    say "    https://nodejs.org/en/download  (nvm, fnm, NodeSource)"
  fi
}

# ---------------------------------------------------------------- 2. CamillaDSP folder
prepare_dir() {
  title "$(t '2. Cartella di CamillaDSP' '2. CamillaDSP folder')"
  if [ "$DIR_GIVEN" = 0 ]; then INSTALL_DIR=$(ask "$(t 'Cartella di installazione di CamillaDSP' 'CamillaDSP install folder')" "$INSTALL_DIR"); fi
  case "$INSTALL_DIR" in "~"|"~/"*) INSTALL_DIR=$HOME${INSTALL_DIR#\~} ;; esac
  case "$INSTALL_DIR" in /*) ;; *) INSTALL_DIR=$PWD/$INSTALL_DIR ;; esac
  INSTALL_DIR=${INSTALL_DIR%/}
  say "$(t Cartella Folder): $INSTALL_DIR"
  if [ -d "$INSTALL_DIR" ] && [ -n "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]; then
    local backup=${INSTALL_DIR}_backup_$STAMP
    say "$(t "La cartella esiste già e contiene dei file. Copia di sicurezza in: $backup" "The folder already exists and contains files. Backup to: $backup")" "$C_YEL"
    if [ "$DRY" = 1 ]; then plan "$(t "copia ricorsiva $INSTALL_DIR -> $backup" "recursive copy $INSTALL_DIR -> $backup")"
    else
      cp -Rp "$INSTALL_DIR" "$backup"
      say "$(t 'Copia di sicurezza completata.' 'Backup completed.')" "$C_GRN"
      add_summary "Backup: $backup"
    fi
    say "$(t 'Config, coeffs e statefile esistenti NON verranno sovrascritti.' 'Existing config, coeffs and statefile will NOT be overwritten.')"
  fi
  local p
  for p in "$INSTALL_DIR" "$INSTALL_DIR/configs" "$INSTALL_DIR/coeffs"; do
    [ -d "$p" ] && continue
    if [ "$DRY" = 1 ]; then plan "$(t "crea cartella $p" "create folder $p")"; else mkdir -p "$p"; fi
  done
}

# ---------------------------------------------------------------- 3. CamillaDSP binary
CAMILLA_EXE=
install_camilla() {
  title "3. CamillaDSP $CAMILLA_VERSION"
  CAMILLA_EXE=$INSTALL_DIR/camilladsp
  local exe=$CAMILLA_EXE
  if [ -f "$exe" ]; then
    local ver
    ver=$("$exe" --version 2>/dev/null | head -n 1 || echo '?')
    say "$(t "Trovato camilladsp esistente ($ver)." "Found existing camilladsp ($ver).")" "$C_YEL"
    if [ "$SKIP_DOWNLOAD" = 1 ] || { [ -z "$CAMILLA_ARCHIVE" ] && ask_yes_no "$(t 'Mantenere questo camilladsp (nessun download)?' 'Keep this camilladsp (no download)?')" 1; }; then
      say "$(t 'Uso il camilladsp esistente.' 'Using the existing camilladsp.')"
      add_summary "$(t "CamillaDSP: esistente ($ver)" "CamillaDSP: existing ($ver)")"
      return
    fi
  elif [ "$SKIP_DOWNLOAD" = 1 ]; then
    [ "$DRY" = 1 ] && { plan "$(t "(--skip-download) camilladsp dovrà essere presente in $INSTALL_DIR" "(--skip-download) camilladsp must be present in $INSTALL_DIR")"; return; }
    fail "$(t "--skip-download ma camilladsp non esiste in $INSTALL_DIR." "--skip-download given but camilladsp does not exist in $INSTALL_DIR.")"
  fi

  local archive=$CAMILLA_ARCHIVE tmp
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/camilla-install-XXXXXX")
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  if [ -n "$archive" ]; then
    [ -f "$archive" ] || fail "$(t "Non trovo il file --camilla-archive: $archive" "Cannot find the --camilla-archive file: $archive")"
    say "$(t "Uso l'archivio locale: $archive" "Using the local archive: $archive")"
  else
    [ "$ARCH" != unknown ] || fail "$(t 'Nessuna build ufficiale per questa architettura: usa --camilla-archive o --skip-download.' 'No official build for this architecture: use --camilla-archive or --skip-download.')"
    say "$(t 'Interrogo la release ufficiale:' 'Querying the official release:') https://github.com/HEnquist/camilladsp/releases/tag/v$CAMILLA_VERSION"
    local info name url size sha
    info=$(node "$HELPERS" asset "$CAMILLA_VERSION" "$OS" "$ARCH" 2>&1) || fail "$(t "Release v$CAMILLA_VERSION non raggiungibile ($info). Scarica l'archivio a mano e usa --camilla-archive <file>." "Release v$CAMILLA_VERSION is not reachable ($info). Download the archive by hand and use --camilla-archive <file>.")"
    IFS=$'\t' read -r name url size sha <<< "$info"
    say "$(t 'File:       ' 'File:       ')$name"
    say "URL:        $url"
    say "$(t 'Dimensione: ' 'Size:       ')$(node -p "($size/1048576).toFixed(1)") MB"
    if [ "$DRY" = 1 ]; then plan "$(t "scarica $url, verifica SHA256, estrae camilladsp in $INSTALL_DIR" "download $url, verify SHA256, extract camilladsp to $INSTALL_DIR")"; return; fi
    local forced=; [ "$YES" = 1 ] && forced=1
    ask_yes_no "$(t 'Scaricare e installare questo file?' 'Download and install this file?')" 1 "$forced" || \
      fail "$(t 'Download rifiutato. Usa --camilla-archive <file> per un installazione offline.' 'Download declined. Use --camilla-archive <file> for an offline install.')"
    archive=$tmp/$name
    say "$(t 'Download in corso...' 'Downloading...')"
    node "$HELPERS" download "$url" "$archive" || fail "$(t 'Download non riuscito.' 'Download failed.')"
    if [ "$sha" != "-" ]; then
      local actual
      actual=$(node "$HELPERS" sha256 "$archive")
      [ "$actual" = "$sha" ] || fail "$(t "SHA256 non corrisponde (atteso $sha, ottenuto $actual). File scartato." "SHA256 mismatch (expected $sha, got $actual). File discarded.")"
      say "$(t "SHA256 verificato: $actual" "SHA256 verified: $actual")" "$C_GRN"
    else
      say "$(t 'La release non pubblica lo SHA256 di questo file: non verificato.' 'The release does not publish the SHA256 of this file: not verified.')" "$C_YEL"
    fi
  fi
  if [ "$DRY" = 1 ]; then plan "$(t "estrai $archive e copia camilladsp in $INSTALL_DIR" "extract $archive and copy camilladsp to $INSTALL_DIR")"; return; fi
  mkdir -p "$tmp/out"
  tar -xzf "$archive" -C "$tmp/out" || fail "$(t "L'archivio non si estrae." "The archive cannot be extracted.")"
  local found
  found=$(find "$tmp/out" -type f -name camilladsp | head -n 1)
  [ -n "$found" ] || fail "$(t "camilladsp non trovato nell'archivio." "camilladsp not found in the archive.")"
  [ -f "$exe" ] && mv -f "$exe" "$exe.old-$STAMP"
  cp "$found" "$exe"
  chmod 755 "$exe"
  # macOS: a downloaded binary carries the quarantine flag and Gatekeeper would block it
  [ "$OS" = macos ] && xattr -d com.apple.quarantine "$exe" 2>/dev/null || true
  say "$(t 'SHA256 di camilladsp: ' 'SHA256 of camilladsp: ')$(node "$HELPERS" sha256 "$exe")"
  "$exe" --version >/dev/null 2>&1 || say "$(t 'Attenzione: camilladsp --version non risponde (libreria mancante o architettura sbagliata?).' 'Warning: camilladsp --version does not answer (missing library or wrong architecture?).')" "$C_YEL"
  say "$(t 'camilladsp installato.' 'camilladsp installed.')" "$C_GRN"
  add_summary "$(t "CamillaDSP $CAMILLA_VERSION installato in $INSTALL_DIR" "CamillaDSP $CAMILLA_VERSION installed in $INSTALL_DIR")"
}

# ---------------------------------------------------------------- 4. config, statefile, devices
# One-line YAML scalar: strips single/double quotes or a trailing comment.
yaml_unquote() {
  local v
  v=$(printf '%s' "$1" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
  case "$v" in
    \'*) v=$(printf '%s' "$v" | sed "s/^'//; s/'[[:space:]]*\(#.*\)\{0,1\}$//; s/''/'/g") ;;
    \"*) v=$(printf '%s' "$v" | sed 's/^"//; s/"[[:space:]]*\(#.*\)\{0,1\}$//; s/\\"/"/g; s/\\\\/\\/g') ;;
    *) v=$(printf '%s' "$v" | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//') ;;
  esac
  printf '%s' "$v"
}

# config_path of the statefile, or nothing.
statefile_config_path() {
  local state=$INSTALL_DIR/statefile.yml p
  [ -f "$state" ] || return 0
  p=$(sed -n 's/^config_path:\(.*\)$/\1/p' "$state" | head -n 1)
  p=$(yaml_unquote "$p")
  case "$p" in ''|null|'~') return 0 ;; esac
  printf '%s' "$p"
}

# Canonical path (symlinks resolved) only to compare two paths.
canon_path() {
  local d b
  d=$(dirname -- "$1"); b=$(basename -- "$1")
  (cd -- "$d" 2>/dev/null && printf '%s/%s' "$(pwd -P)" "$b") || printf '%s' "$1"
}
same_path() { [ "$(canon_path "$1")" = "$(canon_path "$2")" ]; }

# File name that may be a config: yaml (.yml/.yaml), noext (no .yml extension, e.g. saved by
# CamillaGUI with exactly the typed name) or nothing (ignore).
config_file_kind() {
  local name=$1 ext
  case "$name" in statefile.yml|studio.yml|studio.example.yml|.*) return 0 ;; esac
  case "$name" in *.yml|*.yaml|*.YML|*.YAML) echo yaml; return 0 ;; esac
  case "$name" in
    *.*) ext=$(printf '%s' "${name##*.}" | tr '[:upper:]' '[:lower:]')
      case "$ext" in
        exe|dll|bat|cmd|ps1|psm1|vbs|py|pyc|sh|lnk|log|txt|md|json|xml|ini|csv|wav|raw|dbl|pcm|flac|mp3|zip|gz|tar|7z|part|orig|swp|tmp*|bak*|old*|service|plist|desktop) return 0 ;;
      esac ;;
  esac
  echo noext
}

# Quick check: a CamillaDSP config has a "devices:" key in the first column.
is_camilla_config() {
  local size
  [ -f "$1" ] || return 1
  size=$(wc -c < "$1" 2>/dev/null | tr -d ' ')
  [ "${size:-0}" -le 1048576 ] || return 1
  grep -q '^devices:' "$1" 2>/dev/null
}

# Candidate configs: the statefile one (if the file exists), then the configs in the CamillaDSP
# folder and in configs/ (.yml, .yaml and extensionless files that are valid configs).
CAND_PATH=(); CAND_STATE=(); CAND_NOEXT=()
cand_seen() {
  local c
  for c in ${CAND_PATH[@]+"${CAND_PATH[@]}"}; do same_path "$c" "$1" && return 0; done
  return 1
}
find_config_candidates() {
  CAND_PATH=(); CAND_STATE=(); CAND_NOEXT=()
  local p d f kind name noext
  p=$(statefile_config_path)
  if [ -n "$p" ] && [ -f "$p" ]; then
    noext=1; [ "$(config_file_kind "$(basename -- "$p")")" = yaml ] && noext=0
    CAND_PATH+=("$p"); CAND_STATE+=(1); CAND_NOEXT+=("$noext")
  fi
  for d in "$INSTALL_DIR" "$INSTALL_DIR/configs"; do
    [ -d "$d" ] || continue
    # default.yml last, the others in name order
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      name=$(basename -- "$f")
      kind=$(config_file_kind "$name")
      [ -n "$kind" ] || continue
      is_camilla_config "$f" || continue
      cand_seen "$f" && continue
      noext=0; [ "$kind" = noext ] && noext=1
      CAND_PATH+=("$f"); CAND_STATE+=(0); CAND_NOEXT+=("$noext")
    done < <(find "$d" -maxdepth 1 -type f ! -name default.yml | LC_ALL=C sort; [ -f "$d/default.yml" ] && echo "$d/default.yml")
  done
  return 0
}

# Devices of a config (devices: > capture/playback > type/device, block style), as
# cap_type US cap_device US cap_line US play_type US play_device US play_line (US = \037;
# line = number of the "device:" line, 0 if missing).
config_devices() {
  awk '
    function unq(v) {
      sub(/^[ \t]+/, "", v); sub(/[ \t]+$/, "", v)
      if (v ~ /^\047/) { v = substr(v, 2); sub(/\047[ \t]*(#.*)?$/, "", v); gsub(/\047\047/, "\047", v); return v }
      if (v ~ /^"/) { v = substr(v, 2); sub(/"[ \t]*(#.*)?$/, "", v); gsub(/\\"/, "\"", v); gsub(/\\\\/, "\\", v); return v }
      sub(/[ \t]+#.*$/, "", v); return v
    }
    { sub(/\r$/, "") }
    /^[ \t]*(#.*)?$/ { next }
    { match($0, /^ */); ind = RLENGTH }
    ind == 0 { indev = ($0 ~ /^devices:[ \t]*(#.*)?$/); sec = ""; next }
    !indev { next }
    $0 ~ /^ +(capture|playback):[ \t]*(#.*)?$/ { s = $0; sub(/^ +/, "", s); sub(/:.*/, "", s); sec = s; secind = ind; child = -1; next }
    sec != "" && ind <= secind { sec = "" }
    sec == "" { next }
    { if (child < 0) child = ind }
    ind == child && $0 ~ /^ +(type|device):/ {
      k = $0; sub(/^ +/, "", k); v = k; sub(/:.*/, "", k); sub(/^[a-z]+:/, "", v); v = unq(v)
      if (k == "device") { if (v == "null" || v == "~") v = ""; line[sec] = NR }
      val[sec "," k] = v
    }
    END {
      printf "%s\037%s\037%d\037%s\037%s\037%d\n", val["capture,type"], val["capture,device"], line["capture"], val["playback,type"], val["playback,device"], line["playback"]
    }
  ' "$1"
}

fmt_device() { # $1 type, $2 device
  if [ -n "$2" ]; then printf "%s '%s'" "$1" "$2"; else printf '%s %s' "$1" "$(t '(predefinito)' '(default)')"; fi
}
fmt_config_devices() {
  local ct cd cl pt pd pl
  IFS=$'\037' read -r ct cd cl pt pd pl < <(config_devices "$1" 2>/dev/null) || return 0
  [ -n "$ct$pt" ] || return 0
  printf '%s -> %s' "$(fmt_device "$ct" "$cd")" "$(fmt_device "$pt" "$pd")"
}

# Atomic replacement of a file with the text on stdin (temporary file in the same folder).
write_atomic() {
  local tmp=$1.tmp-$STAMP
  cat > "$tmp" && mv -f "$tmp" "$1"
}

# Rewrites ONLY the config_path line of the statefile (mute, volume and the rest unchanged).
set_statefile_config_path() {
  local state=$INSTALL_DIR/statefile.yml line
  line="config_path: $(yq "$1")"
  if grep -q '^config_path:' "$state"; then
    LINE=$line awk '!done && /^config_path:/ { cr = ($0 ~ /\r$/) ? "\r" : ""; print ENVIRON["LINE"] cr; done = 1; next } { print }' "$state" | write_atomic "$state"
  else
    { printf '%s\n' "$line"; cat "$state"; } | write_atomic "$state"
  fi
}

write_statefile() {
  local state=$INSTALL_DIR/statefile.yml current was
  if [ -f "$state" ]; then
    current=$(statefile_config_path)
    if [ -n "$current" ] && same_path "$current" "$1"; then
      say "$(t "statefile.yml esiste già e punta a questa config: lo lascio com'è." 'statefile.yml already exists and points to this config: leaving it as is.')"
      return
    fi
    was=${current:-$(t '(nessuna)' '(none)')}
    if [ "$DRY" = 1 ]; then plan "$(t "aggiorna config_path in statefile.yml: $was -> $1 (mute, volume e il resto invariati)" "update config_path in statefile.yml: $was -> $1 (mute, volume and the rest unchanged)")"; return; fi
    set_statefile_config_path "$1"
    say "$(t "statefile.yml: config_path aggiornato a $1 (era: $was; mute e volume invariati)." "statefile.yml: config_path updated to $1 (was: $was; mute and volume unchanged).")" "$C_GRN"
    add_summary "$(t "statefile.yml: config attiva -> $1" "statefile.yml: active config -> $1")"
    return
  fi
  if [ "$DRY" = 1 ]; then plan "$(t "crea statefile.yml (muto, -30 dB) con config_path = $1" "create statefile.yml (muted, -30 dB) with config_path = $1")"; return; fi
  printf 'config_path: %s\nmute:\n- true\n- true\n- true\n- true\n- true\nvolume:\n- -30.0\n- 0.0\n- 0.0\n- 0.0\n- 0.0\n' "$(yq "$1")" > "$state"
  say "$(t 'statefile.yml creato (tutto in mute, volume -30 dB: sicuro).' 'statefile.yml created (everything muted, volume -30 dB: safe).')" "$C_GRN"
}

# Files without a .yml extension (CamillaGUI saves exactly the typed name): offer to rename them.
rename_extensionless_configs() {
  local i n=0 new
  for i in ${CAND_NOEXT[@]+"${!CAND_NOEXT[@]}"}; do [ "${CAND_NOEXT[$i]}" = 1 ] && n=$((n + 1)); done
  [ "$n" -gt 0 ] || return 0
  say "$(t 'Config senza estensione .yml (CamillaGUI salva esattamente il nome digitato):' 'Configs without a .yml extension (CamillaGUI saves exactly the name you type):')" "$C_YEL"
  for i in "${!CAND_PATH[@]}"; do [ "${CAND_NOEXT[$i]}" = 1 ] && say "  ${CAND_PATH[$i]}" "$C_YEL"; done
  local warn
  warn=$(t "ATTENZIONE: $n config senza estensione .yml (non rinominate)" "WARNING: $n config(s) without a .yml extension (not renamed)")
  if [ "$UNATTENDED" = 1 ]; then
    say "$(t "Modalità non presidiata: non le rinomino. Aggiungi .yml a mano per vederle bene in Studio." 'Unattended mode: not renaming them. Add .yml by hand so that Studio lists them properly.')" "$C_YEL"
    add_summary "$warn"; return 0
  fi
  if ! ask_yes_no "$(t 'Rinominarle aggiungendo .yml?' 'Rename them by adding .yml?')" 1; then add_summary "$warn"; return 0; fi
  for i in "${!CAND_PATH[@]}"; do
    [ "${CAND_NOEXT[$i]}" = 1 ] || continue
    new=${CAND_PATH[$i]}.yml
    if [ -e "$new" ]; then say "$(t "Esiste già $new: lascio ${CAND_PATH[$i]} com'è." "$new already exists: leaving ${CAND_PATH[$i]} as is.")" "$C_YEL"; continue; fi
    if [ "$DRY" = 1 ]; then
      plan "$(t "rinomina ${CAND_PATH[$i]} -> $new" "rename ${CAND_PATH[$i]} -> $new")"
      [ "${CAND_STATE[$i]}" = 1 ] && plan "$(t "aggiorna config_path in statefile.yml -> $new" "update config_path in statefile.yml -> $new")"
      continue
    fi
    mv -- "${CAND_PATH[$i]}" "$new"
    [ "${CAND_STATE[$i]}" = 1 ] && set_statefile_config_path "$new"
    say "$(t "Rinominata: $new" "Renamed: $new")" "$C_GRN"
    add_summary "$(t "Config rinominata: $new" "Config renamed: $new")"
    CAND_PATH[$i]=$new; CAND_NOEXT[$i]=0
  done
}

# Several candidates: numbered list, default = the statefile one. Sets CHOSEN.
CHOSEN=
select_config_candidate() {
  local i def=0 n=${#CAND_PATH[@]} tag devs color a
  for i in "${!CAND_PATH[@]}"; do if [ "${CAND_STATE[$i]}" = 1 ]; then def=$i; break; fi; done
  if [ "$n" = 1 ]; then
    CHOSEN=${CAND_PATH[0]}
    say "$(t "Config esistente trovata: $CHOSEN" "Existing config found: $CHOSEN")" "$C_GRN"
    return
  fi
  say "$(t "Trovate $n config esistenti:" "Found $n existing configs:")"
  for i in "${!CAND_PATH[@]}"; do
    tag=; [ "${CAND_STATE[$i]}" = 1 ] && tag=$(t '  <- statefile (config attiva)' '  <- statefile (active config)')
    color=; [ "$i" = "$def" ] && color=$C_GRN
    say "  [$((i + 1))] ${CAND_PATH[$i]}$tag" "$color"
    devs=$(fmt_config_devices "${CAND_PATH[$i]}")
    [ -n "$devs" ] && say "      $devs" "$C_DIM"
  done
  if [ "$UNATTENDED" = 1 ]; then
    CHOSEN=${CAND_PATH[$def]}
    local why; if [ "${CAND_STATE[$def]}" = 1 ]; then why=$(t 'quella dello statefile' 'the one in the statefile'); else why=$(t "la prima dell'elenco" 'the first in the list'); fi
    say "$(t "Modalità non presidiata: uso $why ($CHOSEN)." "Unattended mode: using $why ($CHOSEN).")" "$C_YEL"
    return
  fi
  while true; do
    read -r -p "$(t "Quale config deve usare Studio? [$((def + 1))] " "Which config should Studio use? [$((def + 1))] ")" a </dev/tty || a=
    if [ -z "$a" ]; then CHOSEN=${CAND_PATH[$def]}; return; fi
    if is_uint "$a" && [ "$a" -ge 1 ] && [ "$a" -le "$n" ]; then CHOSEN=${CAND_PATH[$((a - 1))]}; return; fi
  done
}

# camilladsp --check on a config (generated or existing); problems go to the summary.
check_config() { # $1 file, $2 generated (1/0)
  [ -f "$1" ] || return 0
  if [ ! -x "$CAMILLA_EXE" ]; then
    say "$(t 'camilladsp non presente: config non verificata con --check.' 'camilladsp not present: config not verified with --check.')" "$C_YEL"
    return 0
  fi
  local chk
  if chk=$("$CAMILLA_EXE" --check "$1" 2>&1); then
    say "$(t 'Verifica della config (camilladsp --check): OK' 'Config check (camilladsp --check): OK')" "$C_GRN"
    return 0
  fi
  say "$(t 'camilladsp --check ha segnalato problemi:' 'camilladsp --check reported problems:')" "$C_RED"
  say "${chk:-?}" "$C_RED"
  say "$(t "Correggi $1 (a mano o da Studio) e rilancia, oppure continua: Studio si apre comunque." "Fix $1 (by hand or from Studio) and run again, or carry on: Studio opens anyway.")" "$C_YEL"
  if [ "$2" = 1 ]; then add_summary "$(t 'ATTENZIONE: la config generata non ha passato --check' 'WARNING: the generated config did not pass --check')"
  else add_summary "$(t "ATTENZIONE: la config $1 non ha passato camilladsp --check" "WARNING: the config $1 did not pass camilladsp --check")"; fi
}

default_type() {
  if [ "$OS" = macos ]; then echo CoreAudio; else echo Alsa; fi
}
select_type() { # $1 given, $2 label
  if [ -n "$1" ]; then echo "$1"; return; fi
  local def; def=$(default_type)
  if [ "$UNATTENDED" = 1 ] || [ "$OS" = macos ]; then echo "$def"; return; fi
  local a
  while true; do
    read -r -p "$(t "Tipo di $2: Alsa (schede audio, loopback), Pulse (PipeWire/PulseAudio) o Jack [$def]: " "$2 type: Alsa (sound cards, loopback), Pulse (PipeWire/PulseAudio) or Jack [$def]: ")" a </dev/tty || a=
    case "$(printf '%s' "$a" | tr '[:upper:]' '[:lower:]')" in
      '') echo "$def"; return ;;
      alsa) echo Alsa; return ;;
      pulse|pipewire) echo Pulse; return ;;
      jack) echo Jack; return ;;
    esac
  done
}

# Device name: CoreAudio and Jack accept "default" as null; Alsa and Pulse need a name.
device_required() { [ "$1" = Alsa ] || [ "$1" = Pulse ]; }
unattended_device() { if [ "$1" = Alsa ]; then echo default; else echo ""; fi; }

select_device() { # $1 kind (Capture|Playback), $2 type, $3 given-set, $4 given, $5 label
  if [ "$3" = 1 ]; then echo "$4"; return; fi
  if [ "$UNATTENDED" = 1 ]; then unattended_device "$2"; return; fi
  {
    echo
    echo "$(t "Dispositivo di $5 ($2)." "$5 device ($2).")"
    case "$2" in
      Alsa) echo "$(t "  Alsa: per esempio 'hw:Loopback,1' o 'hw:CARD=Device,DEV=0'; 'default' = uscita predefinita." "  Alsa: for example 'hw:Loopback,1' or 'hw:CARD=Device,DEV=0'; 'default' = default device.")" ;;
      Pulse) echo "$(t '  Pulse: nome della sorgente/uscita (pactl list short sinks / sources).' '  Pulse: source/sink name (pactl list short sinks / sources).')" ;;
      *) echo "$(t '  Invio = dispositivo predefinito.' '  Enter = default device.')" ;;
    esac
  } >&2
  local list=() names=() line i=1 a
  if [ "$NO_SCAN" = 0 ] && [ -x "$CAMILLA_EXE" ]; then
    echo "$(t '  Cerco i dispositivi (avvio CamillaDSP per un istante)...' '  Looking for devices (starting CamillaDSP for a moment)...')" >&2
    while IFS= read -r line; do [ -n "$line" ] && list+=("$line"); done < <(node "$HELPERS" devices "$CAMILLA_EXE" "$1" "$2" 2>/dev/null || true)
  fi
  if [ ${#list[@]} -gt 0 ]; then
    for line in "${list[@]}"; do
      names+=("${line%%$'\t'*}")
      printf '  [%d] %s  %s\n' "$i" "${line%%$'\t'*}" "${C_DIM}${line#*$'\t'}${C_OFF}" >&2
      i=$((i + 1))
    done
    read -r -p "$(t '  Numero dalla lista, oppure scrivi il nome (invio = predefinito/vuoto): ' '  Number from the list, or type the name (Enter = default/empty): ')" a </dev/tty || a=
    if is_uint "$a" && [ "$a" -ge 1 ] && [ "$a" -le ${#names[@]} ]; then echo "${names[$((a - 1))]}"; return; fi
    echo "$a"; return
  fi
  echo "$(t '  Elenco automatico non disponibile: scrivi il nome a mano.' '  Automatic list not available: type the name by hand.')" >&2
  read -r -p "$(t '  Nome del dispositivo (invio = predefinito/vuoto): ' '  Device name (Enter = default/empty): ')" a </dev/tty || a=
  echo "$a"
}

config_text() { # $1 cap type, $2 cap device, $3 play type, $4 play device
  local cdev=null pdev=null i n
  [ -n "$2" ] && cdev=$(yq "$2")
  [ -n "$4" ] && pdev=$(yq "$4")
  cat <<EOF
# Minimal config generated by install.sh (passthrough). Edit it from Camilla Studio.
devices:
  samplerate: $SAMPLERATE
  chunksize: $CHUNKSIZE
  capture:
    type: $1
    channels: $CHANNELS_IN
    device: $cdev
  playback:
    type: $3
    channels: $CHANNELS_OUT
    device: $pdev
EOF
  if [ "$CHANNELS_IN" != "$CHANNELS_OUT" ]; then
    printf '\nmixers:\n  passthrough:\n    channels:\n      in: %s\n      out: %s\n    mapping:\n' "$CHANNELS_IN" "$CHANNELS_OUT"
    n=$CHANNELS_IN; [ "$CHANNELS_OUT" -lt "$n" ] && n=$CHANNELS_OUT
    for ((i = 0; i < n; i++)); do
      printf '      - dest: %d\n        sources:\n          - channel: %d\n            gain: 0\n            inverted: false\n' "$i" "$i"
    done
    printf '\npipeline:\n  - type: Mixer\n    name: passthrough\n'
  fi
}

# Is the device in CamillaDSP's list? 0 yes (or default device), 1 no, 2 cannot tell.
# Only CoreAudio (exact name) and Alsa hw:/plughw: devices (card name) are compared: for the
# other types and Alsa plugins the names in the list do not match the config reliably.
device_listed() { # $1 kind, $2 type, $3 device
  local card= list
  case "$3" in ''|default) return 0 ;; esac
  case "$2" in
    CoreAudio) ;;
    Alsa)
      case "$3" in hw:*|plughw:*) card=${3#plug}; card=${card#hw:}; card=${card#CARD=}; card=${card%%,*} ;; *) return 2 ;; esac
      [ -n "$card" ] && ! is_uint "$card" || return 2 ;;
    *) return 2 ;;
  esac
  { [ "$NO_SCAN" = 0 ] && [ -x "$CAMILLA_EXE" ]; } || return 2
  list=$(node "$HELPERS" devices "$CAMILLA_EXE" "$1" "$2" 2>/dev/null) || return 2
  if [ "$2" = Alsa ]; then
    printf '%s\n' "$list" | grep -qiF -- "$card" && return 0
    return 1
  fi
  printf '%s\n' "$list" | cut -f1 | grep -qxF -- "$3" && return 0
  return 1
}

# Minimal edit: rewrites only the value of the given "device:" lines (a .bak copy first).
set_config_device_lines() { # $1 file, $2 line, $3 value, [$4 line, $5 value]
  local f=$1 backup=$1.bak-$STAMP q1=null q2=null
  [ -n "${3-}" ] && q1=$(yq "$3")
  [ -n "${5-}" ] && q2=$(yq "$5")
  if [ "$DRY" = 1 ]; then
    plan "$(t "copia $f in $backup e cambia solo la riga device:" "copy $f to $backup and change only the device: line(s)")"
    say "    device: $q1" "$C_DIM"; [ -n "${4-}" ] && say "    device: $q2" "$C_DIM"
    return 0
  fi
  cp -p "$f" "$backup"
  L1=$2 V1=$q1 L2=${4:-0} V2=$q2 awk '
    function fix(v,   cr) { cr = ($0 ~ /\r$/) ? "\r" : ""; match($0, /^ *device:/); return substr($0, 1, RLENGTH) " " v cr }
    NR == ENVIRON["L1"] + 0 { print fix(ENVIRON["V1"]); next }
    NR == ENVIRON["L2"] + 0 { print fix(ENVIRON["V2"]); next }
    { print }
  ' "$backup" | write_atomic "$f"
  say "$(t "Config aggiornata: $f (copia dell'originale: $backup)" "Config updated: $f (copy of the original: $backup)")" "$C_GRN"
  add_summary "$(t "Config: dispositivo cambiato in $f (originale in $backup)" "Config: device changed in $f (original in $backup)")"
}

# Compares the devices of CHOSEN with the ones present; if one is missing, warns and offers to
# pick another one. CHOSEN may become a newly generated config.
GENERATED=0
confirm_config_devices() {
  local ct= cd= cl=0 pt= pd= pl=0
  IFS=$'\037' read -r ct cd cl pt pd pl < <(config_devices "$CHOSEN" 2>/dev/null) || true
  if [ -z "$ct$pt" ]; then
    say "$(t 'Non riesco a leggere i dispositivi di questa config: non li verifico.' 'I cannot read the devices of this config: not checking them.')" "$C_YEL"
    return 0
  fi
  say "$(t "Dispositivi: cattura $(fmt_device "$ct" "$cd"), riproduzione $(fmt_device "$pt" "$pd")" "Devices: capture $(fmt_device "$ct" "$cd"), playback $(fmt_device "$pt" "$pd")")"
  local miss_cap=0 miss_play=0 unverified=0 rc
  rc=0; device_listed Capture "$ct" "$cd" || rc=$?
  case $rc in 1) miss_cap=1 ;; 2) unverified=1 ;; esac
  rc=0; device_listed Playback "$pt" "$pd" || rc=$?
  case $rc in 1) miss_play=1 ;; 2) unverified=1 ;; esac
  if [ "$miss_cap$miss_play" = 00 ]; then
    if [ "$unverified" = 1 ]; then say "$(t 'Dispositivi non verificati (elenco non disponibile o tipo non confrontabile).' 'Devices not verified (list not available or type not comparable).')" "$C_YEL"
    else say "$(t 'Dispositivi presenti su questo computer: OK' 'Devices present on this computer: OK')" "$C_GRN"; fi
    return 0
  fi
  local cap_label play_label
  cap_label=$(t cattura capture); play_label=$(t riproduzione playback)
  [ "$miss_cap" = 1 ] && say "$(t "ATTENZIONE: il dispositivo di $cap_label $(fmt_device "$ct" "$cd") non c'è su questo computer." "WARNING: the $cap_label device $(fmt_device "$ct" "$cd") is not present on this computer.")" "$C_RED"
  [ "$miss_play" = 1 ] && say "$(t "ATTENZIONE: il dispositivo di $play_label $(fmt_device "$pt" "$pd") non c'è su questo computer." "WARNING: the $play_label device $(fmt_device "$pt" "$pd") is not present on this computer.")" "$C_RED"
  say "$(t 'Con questa config CamillaDSP si fermerebbe subito (dispositivo non trovato).' 'With this config CamillaDSP would stop right away (device not found).')" "$C_RED"
  local warn
  warn=$(t "ATTENZIONE: dispositivo audio mancante in $CHOSEN (sceglilo in Studio o rilancia l'installer)" "WARNING: audio device missing in $CHOSEN (pick it in Studio or run the installer again)")
  if [ "$UNATTENDED" = 1 ]; then
    say "$(t "Modalità non presidiata: lascio la config com'è." 'Unattended mode: leaving the config as it is.')" "$C_YEL"
    add_summary "$warn"; return 0
  fi
  local editable=1 def=2 a
  { [ "$miss_cap" = 1 ] && [ "$cl" = 0 ]; } && editable=0
  { [ "$miss_play" = 1 ] && [ "$pl" = 0 ]; } && editable=0
  if [ "$editable" = 1 ]; then
    def=1
    say "$(t '  [1] scegli un altro dispositivo dello stesso tipo (cambia solo la riga device:, prima una copia .bak)' '  [1] pick another device of the same type (only the device: line changes, a .bak copy first)')"
  fi
  say "$(t "  [2] genera una nuova config minima e usa quella (questa resta com'è)" '  [2] generate a new minimal config and use it (this one stays as it is)')"
  say "$(t "  [3] lascia la config com'è" '  [3] leave the config as it is')"
  while true; do
    read -r -p "$(t "Scelta [$def] " "Choice [$def] ")" a </dev/tty || a=
    [ -z "$a" ] && a=$def
    case "$a" in
      1) [ "$editable" = 1 ] || continue
        local args=() new
        if [ "$miss_cap" = 1 ]; then
          new=$(select_device Capture "$ct" 0 "" "$cap_label")
          if device_required "$ct" && [ -z "$new" ]; then say "$(t 'Nome del dispositivo obbligatorio: lascio questo com'"'"'è.' 'A device name is required: leaving this one as it is.')" "$C_YEL"
          else args+=("$cl" "$new"); fi
        fi
        if [ "$miss_play" = 1 ]; then
          new=$(select_device Playback "$pt" 0 "" "$play_label")
          if device_required "$pt" && [ -z "$new" ]; then say "$(t 'Nome del dispositivo obbligatorio: lascio questo com'"'"'è.' 'A device name is required: leaving this one as it is.')" "$C_YEL"
          else args+=("$pl" "$new"); fi
        fi
        [ ${#args[@]} -gt 0 ] && set_config_device_lines "$CHOSEN" "${args[@]}"
        [ $(( ${#args[@]} / 2 )) -lt $((miss_cap + miss_play)) ] && add_summary "$warn"
        return 0 ;;
      2) local target=$INSTALL_DIR/configs/default.yml
        [ -e "$target" ] && target=$INSTALL_DIR/configs/default-$STAMP.yml
        generate_config "$target"; CHOSEN=$target; GENERATED=1
        return 0 ;;
      3) add_summary "$warn"; return 0 ;;
    esac
  done
}

CONFIG_PATH=
prepare_config() {
  title "$(t '4. Config e dispositivi' '4. Config and devices')"
  find_config_candidates
  if [ ${#CAND_PATH[@]} -gt 0 ]; then
    rename_extensionless_configs
    select_config_candidate
    GENERATED=0
    confirm_config_devices
    if [ "$GENERATED" = 0 ]; then
      say "$(t 'Non genero nessuna config nuova.' 'No new config will be generated.')"
      check_config "$CHOSEN" 0
      add_summary "$(t "Config: esistente ($CHOSEN)" "Config: existing ($CHOSEN)")"
    fi
    write_statefile "$CHOSEN"; CONFIG_PATH=$CHOSEN; return
  fi
  local target=$INSTALL_DIR/configs/default.yml
  if [ -f "$target" ]; then
    say "$(t "configs/default.yml esiste già: lo lascio com'è." 'configs/default.yml already exists: leaving it as is.')"
    write_statefile "$target"; CONFIG_PATH=$target; return
  fi
  generate_config "$target"
  write_statefile "$target"
  CONFIG_PATH=$target
}

# Old autostart entries from a manual setup (CamillaGUI, volume_sync, camilladsp launchers).
# READ ONLY: changes nothing, warns in the summary.
find_old_autostart() {
  local dirs=() d f name found=0
  if [ "$OS" = macos ]; then dirs=("$HOME/Library/LaunchAgents")
  else dirs=("${XDG_CONFIG_HOME:-$HOME/.config}/autostart" "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"); fi
  for d in "${dirs[@]}"; do
    [ -d "$d" ] || continue
    for f in "$d"/*; do
      [ -f "$f" ] || continue
      name=$(basename -- "$f")
      case "$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')" in *camilla-studio*|*camilla_studio*) continue ;; esac
      if printf '%s\n' "$name" | grep -qiE 'camillagui|camilladsp|volume_sync' || grep -qiE 'camillagui|camilladsp|volume_sync' "$f" 2>/dev/null; then
        if [ "$found" = 0 ]; then say "$(t "ATTENZIONE: questi programmi della vecchia configurazione partono ancora da soli:" 'WARNING: these programs from the old setup still start automatically:')" "$C_YEL"; fi
        found=1
        say "  $f" "$C_YEL"
        add_summary "$(t "ATTENZIONE: avvio automatico della vecchia configurazione ancora attivo: $f" "WARNING: autostart from the old setup still active: $f")"
      fi
    done
  done
  [ "$found" = 1 ] && say "$(t "  Toglili a mano: girerebbero insieme a Studio. L'installer non li modifica." '  Remove them by hand: they would run alongside Studio. The installer does not change them.')" "$C_YEL"
  return 0
}

# Generates a minimal (passthrough) config choosing types and devices; leaves the statefile alone.
generate_config() { # $1 target
  local target=$1
  local cap_label play_label cap_type cap_dev play_type play_dev
  cap_label=$(t 'cattura (ingresso)' 'capture (input)')
  play_label=$(t 'riproduzione (uscita)' 'playback (output)')
  cap_type=$(select_type "$CAPTURE_TYPE" "$cap_label")
  cap_dev=$(select_device Capture "$cap_type" "$CAPTURE_DEVICE_SET" "$CAPTURE_DEVICE" "$cap_label")
  play_type=$(select_type "$PLAYBACK_TYPE" "$play_label")
  play_dev=$(select_device Playback "$play_type" "$PLAYBACK_DEVICE_SET" "$PLAYBACK_DEVICE" "$play_label")
  if [ "$UNATTENDED" = 0 ]; then
    [ "$SET_SR" = 1 ] || SAMPLERATE=$(ask "$(t 'Frequenza di campionamento (Hz)' 'Sample rate (Hz)')" "$SAMPLERATE")
    [ "$SET_CI" = 1 ] || CHANNELS_IN=$(ask "$(t 'Canali in ingresso' 'Input channels')" "$CHANNELS_IN")
    [ "$SET_CO" = 1 ] || CHANNELS_OUT=$(ask "$(t 'Canali in uscita' 'Output channels')" "$CHANNELS_OUT")
    [ "$SET_CS" = 1 ] || CHUNKSIZE=$(ask "$(t 'Chunksize (campioni)' 'Chunksize (samples)')" "$CHUNKSIZE")
  fi
  local n
  for n in "$SAMPLERATE" "$CHANNELS_IN" "$CHANNELS_OUT" "$CHUNKSIZE" "$CAMILLA_PORT"; do
    is_uint "$n" && [ "$n" -gt 0 ] || fail "$(t "valore non valido: $n (serve un intero positivo)" "invalid value: $n (a positive integer is required)")"
  done
  if { device_required "$cap_type" && [ -z "$cap_dev" ]; } || { device_required "$play_type" && [ -z "$play_dev" ]; }; then
    fail "$(t 'Con Alsa e Pulse il nome del dispositivo è obbligatorio.' 'With Alsa and Pulse the device name is required.')"
  fi
  local text; text=$(config_text "$cap_type" "$cap_dev" "$play_type" "$play_dev")
  if [ "$DRY" = 1 ]; then
    plan "$(t "scrivi $target:" "write $target:")"
    printf '%s\n' "$text" | sed "s/^/    /" | while IFS= read -r l; do say "$l" "$C_DIM"; done
    return 0
  fi
  printf '%s\n' "$text" > "$target"
  say "$(t "Config scritta: $target" "Config written: $target")" "$C_GRN"
  check_config "$target" 1
  add_summary "$(t "Config generata: $target ($cap_type '$cap_dev' -> $play_type '$play_dev')" "Config generated: $target ($cap_type '$cap_dev' -> $play_type '$play_dev')")"
}

# ---------------------------------------------------------------- 5. studio.yml
studio_yml_text() {
  # Volume sync: Linux with pactl (PipeWire / PulseAudio). Off on macOS, where BlackHole already
  # applies the Mac volume to the audio: with the sync on too, the two would add up.
  local sync=false
  [ "$OS" = linux ] && command -v pactl >/dev/null 2>&1 && sync=true
  D=$INSTALL_DIR CFG=$CONFIG_PATH PORT=$CAMILLA_PORT SYNC=$sync awk '
    function q(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); return "\"" s "\"" }
    BEGIN { d = ENVIRON["D"]; cfg = ENVIRON["CFG"]; port = ENVIRON["PORT"]; sync = ENVIRON["SYNC"] }
    /^camilla_port:/      { print "camilla_port: " port; next }
    /^config_dir:/        { print "config_dir: " q(d "/configs"); next }
    /^coeff_dir:/         { print "coeff_dir: " q(d "/coeffs"); next }
    /^statefile_path:/    { print "statefile_path: " q(d "/statefile.yml"); next }
    /^log_file:/          { print "log_file: " q(d "/camilladsp.log"); next }
    /^  enabled:/         { print "  enabled: " sync; next }
    /^  mute_until_synced:/ { print "  mute_until_synced: true"; next }
    /^  manage:/          { print "  manage: true"; next }
    /^  exe:/             { print "  exe: " q(d "/camilladsp"); next }
    /^  args:/            { print "  args: [\"-p\", \"" port "\", \"-a\", \"127.0.0.1\", \"-s\", " q(d "/statefile.yml") ", " q(cfg) "]"; next }
    { print }
  ' "$REPO/studio.example.yml"
}

write_studio_yml() {
  title '5. studio.yml'
  local example=$REPO/studio.example.yml dest=$REPO/studio.yml text
  [ -f "$example" ] || fail "$(t "Manca $example" "Missing $example")"
  text=$(studio_yml_text)
  if [ -f "$dest" ]; then
    if [ "$(cat "$dest")" = "$text" ]; then say "$(t 'studio.yml è già aggiornato.' 'studio.yml is already up to date.')"; return; fi
    say "$(t 'studio.yml esiste già.' 'studio.yml already exists.')" "$C_YEL"
    if ! ask_yes_no "$(t 'Sostituirlo (ne faccio prima una copia di sicurezza)?' 'Replace it (I will make a backup first)?')" 0; then
      say "$(t "studio.yml lasciato com'è. Controlla a mano percorsi e camilladsp.manage." 'studio.yml left as is. Check paths and camilladsp.manage by hand.')"
      add_summary "$(t 'studio.yml: esistente, non modificato' 'studio.yml: existing, not modified')"
      return
    fi
    if [ "$DRY" = 1 ]; then plan "$(t "copia studio.yml in studio.yml.bak-$STAMP" "copy studio.yml to studio.yml.bak-$STAMP")"
    else cp -p "$dest" "$dest.bak-$STAMP"; fi
  fi
  if [ "$DRY" = 1 ]; then
    plan "$(t "scrivi $dest:" "write $dest:")"
    printf '%s\n' "$text" | grep -E '^(camilla_port|config_dir|coeff_dir|statefile_path|log_file):|^  (enabled|manage|exe|args):' | sed 's/^/    /'
    return
  fi
  printf '%s\n' "$text" > "$dest"
  say "$(t "studio.yml scritto: $dest" "studio.yml written: $dest")" "$C_GRN"
  add_summary "$(t 'studio.yml scritto (CamillaDSP gestito da Studio)' 'studio.yml written (CamillaDSP managed by Studio)')"
}

# ---------------------------------------------------------------- 6. build
build_studio() {
  title "$(t '6. Dipendenze e compilazione' '6. Dependencies and build')"
  if [ "$DRY" = 1 ]; then plan 'npm ci'; plan 'npm run build'; return; fi
  say "$(t "npm ci (può richiedere qualche minuto, su un Raspberry anche di più)..." 'npm ci (this may take a few minutes, longer on a Raspberry Pi)...')"
  (cd "$REPO" && npm ci) || fail "$(t 'npm ci non è riuscito.' 'npm ci failed.')"
  say 'npm run build...'
  (cd "$REPO" && npm run build) || fail "$(t 'La compilazione non è riuscita.' 'The build failed.')"
  say "$(t 'Camilla Studio compilato.' 'Camilla Studio built.')" "$C_GRN"
  add_summary "$(t 'Studio compilato (npm ci + build)' 'Studio built (npm ci + build)')"
}

# ---------------------------------------------------------------- 7. autostart / start
STUDIO_PORT=5010
finish_setup() {
  title "$(t '7. Avvio' '7. Start')"
  local p
  if [ -f "$REPO/studio.yml" ]; then
    p=$(sed -n 's/^port:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$REPO/studio.yml" | head -n 1)
    [ -n "$p" ] && STUDIO_PORT=$p
  fi
  local forced=; [ "$AUTOSTART" = 1 ] && forced=1
  local autostarted=0
  if ask_yes_no "$(t "Avviare Camilla Studio automaticamente all'accesso?" 'Start Camilla Studio automatically when you log in?')" 0 "$forced"; then
    local args=()
    [ "$DRY" = 1 ] && args+=(--dry-run)
    if [ "$OS" = linux ]; then
      local fb=; [ "$BOOT" = 1 ] && fb=1
      ask_yes_no "$(t "Anche all'accensione, senza accedere (Raspberry Pi senza schermo)?" 'Also at boot, without logging in (headless Raspberry Pi)?')" 0 "$fb" && args+=(--boot)
    fi
    local fn=; [ "$START_NOW" = 1 ] && fn=1
    if ask_yes_no "$(t 'Avviarlo subito come servizio?' 'Start it right away as a service?')" 1 "$fn"; then args+=(--now); autostarted=1; fi
    if sh "$REPO/scripts/install-autostart.sh" ${args[@]+"${args[@]}"}; then
      add_summary "$(t 'Avvio automatico: attivo (disattiva con sh scripts/uninstall-autostart.sh)' 'Autostart: on (turn off with sh scripts/uninstall-autostart.sh)')"
    else
      say "$(t "Avvio automatico non attivato (vedi sopra)." 'Autostart not enabled (see above).')" "$C_YEL"; autostarted=0
    fi
  else
    add_summary "$(t 'Avvio automatico: non attivato' 'Autostart: not enabled')"
  fi

  if [ "$autostarted" = 0 ]; then
    local fs=; [ "$START_NOW" = 1 ] && fs=1
    if ask_yes_no "$(t 'Avviare Camilla Studio adesso?' 'Start Camilla Studio now?')" 1 "$fs"; then
      local a=(--background); [ "$UNATTENDED" = 1 ] && a+=(--no-browser)
      if [ "$DRY" = 1 ]; then plan "./start-studio.sh ${a[*]}"
      else sh "$REPO/start-studio.sh" "${a[@]}" && add_summary "$(t "Studio avviato: http://localhost:$STUDIO_PORT" "Studio started: http://localhost:$STUDIO_PORT")"; fi
    fi
  fi
}

# ---------------------------------------------------------------- main
echo
say "$(t 'Camilla Studio + CamillaDSP - installazione guidata' 'Camilla Studio + CamillaDSP - guided installation')"
[ "$DRY" = 1 ] && say "$(t 'MODALITÀ SIMULAZIONE: non viene modificato nulla.' 'DRY RUN MODE: nothing will be changed.')" "$C_YEL"
log_line "$(t "Avvio installazione (dry-run=$DRY unattended=$UNATTENDED)" "Starting installation (dry-run=$DRY unattended=$UNATTENDED)")"

check_prerequisites
prepare_dir
install_camilla
prepare_config
find_old_autostart
write_studio_yml
build_studio
finish_setup

title "$(t Riepilogo Summary)"
for s in ${SUMMARY[@]+"${SUMMARY[@]}"}; do say "  - $s"; done
say "$(t "  - Cartella CamillaDSP: $INSTALL_DIR" "  - CamillaDSP folder: $INSTALL_DIR")"
say "$(t "  - Log dell'installazione: $LOG_FILE" "  - Installation log: $LOG_FILE")"
say "$(t "  - Interfaccia: http://localhost:$STUDIO_PORT  (avvio manuale: ./start-studio.sh)" "  - Interface: http://localhost:$STUDIO_PORT  (manual start: ./start-studio.sh)")"
say "$(t '  - Sicurezza: il sistema parte in MUTE e a -30 dB; alza il volume solo dopo aver verificato i collegamenti.' '  - Safety: the system starts MUTED at -30 dB; raise the volume only after checking the connections.')"
if [ "$DRY" = 1 ]; then say "$(t 'Simulazione terminata: nessuna modifica effettuata.' 'Dry run finished: no changes were made.')" "$C_YEL"
else say "$(t 'Installazione completata.' 'Installation completed.')" "$C_GRN"; fi
