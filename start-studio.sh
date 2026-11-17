#!/bin/sh
# Camilla Studio - launcher for Linux and macOS (counterpart of start-studio.bat / start-studio-hidden.vbs).
#
#   ./start-studio.sh                 run in this terminal, open the browser when ready (Ctrl+C stops it)
#   ./start-studio.sh --background    run detached, messages in data/studio.log
#   ./start-studio.sh --no-browser    do not open the browser (combinable with --background)
#
# First run: installs the dependencies (npm ci) and builds the interface.
# If Studio is already running it only opens the browser.
# To stop a background Studio: System view > "Shut down Studio".
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$ROOT"

BACKGROUND=0
BROWSER=1
for arg in "$@"; do
  case "$arg" in
    --background|-b) BACKGROUND=1 ;;
    --no-browser|--nobrowser) BROWSER=0 ;;
    --quiet) BROWSER=0 ;;
    -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option / opzione sconosciuta: $arg (--help)" >&2; exit 2 ;;
  esac
done

# Language: Italian if the locale is Italian, English otherwise.
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in it*) IT=1 ;; *) IT=0 ;; esac
t() { if [ "$IT" = 1 ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }

MAX_LOG_BYTES=1048576
WAIT_SECONDS=40

fail() {
  echo "" >&2
  t "Camilla Studio non è partito: $1" "Camilla Studio did not start: $2" >&2
  exit 1
}

# "port:" / "bind_address:" from studio.yml, else studio.example.yml (same rule as the .vbs launcher).
settings_file() {
  if [ -f studio.yml ]; then echo studio.yml
  elif [ -f studio.example.yml ]; then echo studio.example.yml
  fi
}
read_key() {
  file=$(settings_file)
  [ -n "$file" ] || return 0
  sed -n "s/^$1[[:space:]]*:[[:space:]]*[\"']\{0,1\}\([^\"'[:space:]#]*\).*/\1/p" "$file" | head -n 1
}
PORT=$(read_key port)
case "$PORT" in ''|*[!0-9]*) PORT=5010 ;; esac
HOST=$(read_key bind_address)
case "$HOST" in ''|0.0.0.0|::) HOST=127.0.0.1 ;; esac
URL="http://$HOST:$PORT"

command -v node >/dev/null 2>&1 || fail "Node.js non trovato. Installa Node.js 22.18 o più recente (https://nodejs.org o il gestore pacchetti) e riprova." \
  "Node.js not found. Install Node.js 22.18 or newer (https://nodejs.org or your package manager) and try again."

healthy() {
  node -e '
    fetch(process.argv[1] + "/api/health", { signal: AbortSignal.timeout(1500) })
      .then(async (r) => process.exit(r.ok && (await r.text()).includes("camilla-studio") ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$URL" >/dev/null 2>&1
}

open_browser() {
  [ "$BROWSER" = 1 ] || return 0
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then open "$URL" >/dev/null 2>&1 &
  else t "Apri $URL nel browser." "Open $URL in your browser."
  fi
}

wait_healthy() {
  i=0
  while [ "$i" -lt $((WAIT_SECONDS * 2)) ]; do
    if healthy; then return 0; fi
    sleep 0.5 2>/dev/null || sleep 1
    i=$((i + 1))
  done
  return 1
}

if healthy; then
  t "Camilla Studio è già acceso su $URL" "Camilla Studio is already running on $URL"
  open_browser
  exit 0
fi

if [ ! -d node_modules ]; then
  t "Prima installazione: scarico le dipendenze..." "First run: downloading the dependencies..."
  npm ci || fail "npm ci non è riuscito (leggi i messaggi qui sopra)." "npm ci failed (see the messages above)."
fi
if [ ! -f dist/index.html ]; then
  t "Compilo l'interfaccia..." "Building the interface..."
  npm run build || fail "la compilazione non è riuscita (leggi i messaggi qui sopra)." "the build failed (see the messages above)."
fi
[ -f studio.yml ] || t "Nota: studio.yml non trovato, uso studio.example.yml." "Note: studio.yml not found, using studio.example.yml."

mkdir -p data

if [ "$BACKGROUND" = 1 ]; then
  LOG=data/studio.log
  if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt "$MAX_LOG_BYTES" ]; then mv -f "$LOG" "$LOG.1"; fi
  nohup node server/index.ts >> "$LOG" 2>&1 < /dev/null &
  if wait_healthy; then
    t "Camilla Studio è acceso in background su $URL (messaggi in $ROOT/$LOG)" \
      "Camilla Studio is running in the background on $URL (messages in $ROOT/$LOG)"
    open_browser
    exit 0
  fi
  fail "non ha risposto entro $WAIT_SECONDS secondi. Guarda $ROOT/$LOG" \
    "it did not answer within $WAIT_SECONDS seconds. Check $ROOT/$LOG"
fi

# Foreground: the browser opens as soon as the server answers.
( wait_healthy && open_browser ) &
t "Camilla Studio in esecuzione su $URL" "Camilla Studio running on $URL"
t "Premi Ctrl+C per fermarlo." "Press Ctrl+C to stop it."
exec node server/index.ts
