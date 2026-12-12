#!/usr/bin/env bash
# Detiene el AntiGem PC Connector y su supervisor.
#
#   bash detener.sh
#
# Deja la marca .detenido: el supervisor y el arranque automatico no lo
# vuelven a levantar hasta que ejecutes `bash iniciar.sh`.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOCKFILE="$DIR/.vigilante.pid"

# Marca primero: evita que el supervisor lo reviva mientras lo apagamos.
touch "$DIR/.detenido"

es_nuestro() {
  local pid="$1" patron="$2" cmd
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  case "$cmd" in
    *"$DIR/$patron"*) return 0 ;;
  esac
  return 1
}

parar() {
  local pid="$1" nombre="$2" i=0
  [ -n "$pid" ] || return 0
  kill "$pid" 2>/dev/null || true
  while [ "$i" -lt 25 ]; do
    kill -0 "$pid" 2>/dev/null || return 0
    i=$((i + 1))
    sleep 0.1
  done
  kill -9 "$pid" 2>/dev/null || true
}

# Servidor primero, supervisor despues.
PID="$(cat "$PIDFILE" 2>/dev/null || true)"
if es_nuestro "$PID" "server.mjs"; then
  parar "$PID" "servidor"
fi
rm -f "$PIDFILE"

SUP="$(cat "$LOCKFILE" 2>/dev/null || true)"
if es_nuestro "$SUP" "vigilar.sh"; then
  parar "$SUP" "supervisor"
fi
rm -f "$LOCKFILE"

# Por si quedo un servidor huerfano de esta misma carpeta.
for p in /proc/[0-9]*; do
  pid="${p#/proc/}"
  [ -r "$p/cmdline" ] || continue
  cmd="$(tr '\0' ' ' < "$p/cmdline" 2>/dev/null || true)"
  case "$cmd" in
    *"$DIR/server.mjs"*) kill "$pid" 2>/dev/null || true ;;
  esac
done

echo "Conector detenido."
