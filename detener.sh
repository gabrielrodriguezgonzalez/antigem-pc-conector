#!/usr/bin/env bash
# Detiene el AntiGem PC Connector.
# Uso: bash detener.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"

if [ ! -f "$PIDFILE" ]; then
  echo "El conector no esta corriendo."
  exit 0
fi

PID="$(cat "$PIDFILE" 2>/dev/null || true)"
if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
  echo "El conector ya estaba detenido."
  rm -f "$PIDFILE"
  exit 0
fi

kill "$PID" 2>/dev/null || true
i=0
while [ "$i" -lt 20 ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  i=$((i + 1))
  sleep 0.1
done

if kill -0 "$PID" 2>/dev/null; then
  kill -9 "$PID" 2>/dev/null || true
fi

rm -f "$PIDFILE"
echo "Conector detenido."
