#!/bin/sh
# Installation du serveur Lumio, lancée par l'app après extraction du paquet : récupère le binaire de Claude Code
# (paquet npm officiel du SDK, version épinglée) pour ne pas l'envoyer depuis le PC (plusieurs centaines de Mo).
#   sh install.sh <chemin de node>
set -eu
NODE="$1"
DIR=$(cd "$(dirname "$0")/.." && pwd)
SDK=$(cat "$DIR/CLAUDE_SDK_VERSION")
NPM="$(dirname "$NODE")/npm"
[ -x "$NPM" ] || NPM=$(command -v npm) || { echo "npm introuvable sur le serveur" >&2; exit 1; }
TMP="$DIR/.claude-bin"
rm -rf "$TMP"
mkdir -p "$TMP"
PATH="$(dirname "$NODE"):$PATH" "$NPM" install --prefix "$TMP" --no-audit --no-fund --no-save \
  --loglevel=error "@anthropic-ai/claude-agent-sdk-linux-x64@$SDK" >&2
mkdir -p "$DIR/node_modules/@anthropic-ai"
rm -rf "$DIR/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64"
mv "$TMP/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64" "$DIR/node_modules/@anthropic-ai/"
rm -rf "$TMP"
touch "$DIR/.installed"
echo ok
