#!/bin/sh
# Démarre (ou retrouve) le cœur Lumio du serveur, détaché de la session SSH : les sessions continuent quand l'app
# se déconnecte. Écoute sur 127.0.0.1 uniquement (accès par tunnel SSH). Affiche {"pid":…,"port":…}.
#   sh start.sh <chemin de node>
set -eu
NODE="$1"
DIR=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(cat "$DIR/VERSION")
DATA="$HOME/.lumio-server/data"
STATE="$DATA/server.json"
mkdir -p "$DATA"
chmod 700 "$DATA"
pid_of() { sed -n 's/.*"pid":[ ]*\([0-9]*\).*/\1/p' "$STATE" 2>/dev/null; }

if [ -f "$STATE" ]; then
  pid=$(pid_of)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    if [ "$(cat "$DATA/server.version" 2>/dev/null)" = "$VERSION" ]; then
      cat "$STATE"; echo; exit 0
    fi
    # Autre version (mise à jour de l'app) : on remplace le cœur.
    kill "$pid" 2>/dev/null || true
    i=0
    while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
  fi
  rm -f "$STATE"
fi

echo "$VERSION" > "$DATA/server.version"
cd "$DATA"
DETACH=""
command -v setsid >/dev/null 2>&1 && DETACH="setsid"
PATH="$(dirname "$NODE"):$PATH" nohup $DETACH "$NODE" "$DIR/dist/bin.js" --server --data-dir "$DATA" \
  --state-file "$STATE" >> "$DATA/server.log" 2>&1 < /dev/null &
i=0
while [ ! -s "$STATE" ] && [ "$i" -lt 100 ]; do sleep 0.2; i=$((i + 1)); done
[ -s "$STATE" ] || { tail -n 5 "$DATA/server.log" >&2; exit 1; }
cat "$STATE"; echo
