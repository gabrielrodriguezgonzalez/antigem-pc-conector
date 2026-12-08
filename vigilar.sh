#!/usr/bin/env bash
# Mantiene el conector vivo: si el proceso se cae, lo vuelve a arrancar.
# Uso: bash vigilar.sh
#
# Normalmente no se ejecuta a mano: iniciar.sh lo lanza en segundo plano.
# Deja el motivo de cada caida en pc-conector.log.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOGFILE="$DIR/pc-conector.log"

NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi
if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js." >&2
  exit 1
fi

cd "$DIR" || exit 1

# Este proceso es el que se guarda en pc-conector.pid; detener.sh lo para
# y el trap se encarga de cerrar tambien el servidor.
echo $$ >"$PIDFILE"

HIJO=""
PARANDO=0

parar() {
  PARANDO=1
  if [ -n "$HIJO" ] && kill -0 "$HIJO" 2>/dev/null; then
    kill "$HIJO" 2>/dev/null || true
    wait "$HIJO" 2>/dev/null || true
  fi
  rm -f "$PIDFILE"
  exit 0
}

trap parar TERM INT HUP

while [ "$PARANDO" -eq 0 ]; do
  "$NODE" "$DIR/server.mjs" >>"$LOGFILE" 2>&1 &
  HIJO=$!

  wait "$HIJO"
  CODIGO=$?

  [ "$PARANDO" -eq 1 ] && break

  echo "" >>"$LOGFILE"
  echo "  [$(date '+%Y-%m-%d %H:%M:%S')] El conector termino (codigo $CODIGO)." >>"$LOGFILE"
  echo "  Reiniciando en 2 segundos..." >>"$LOGFILE"
  echo "" >>"$LOGFILE"
  sleep 2
done
