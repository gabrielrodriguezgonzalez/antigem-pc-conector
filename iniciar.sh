#!/usr/bin/env bash
# Inicia el AntiGem PC Connector en segundo plano.
# Uso: bash iniciar.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOGFILE="$DIR/pc-conector.log"

# Node de AntiGem; si ya esta en PATH se usa ese.
NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi
if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js. Abre el terminal de AntiGem y vuelve a intentarlo."
  exit 1
fi

# Puerto configurado (se usa para comprobar si ya esta corriendo).
PUERTO="$("$NODE" -e 'try{console.log(require("fs").readFileSync(process.argv[1],"utf8").match(/"puerto"\s*:\s*(\d+)/)[1])}catch(e){console.log(4096)}' "$DIR/config.json" 2>/dev/null || echo 4096)"

# Si ya responde, no arrancar otro (aunque falte el archivo de PID).
if command -v curl >/dev/null 2>&1 && curl -s -m 2 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null | grep -q '"conector":true'; then
  echo "El conector ya esta corriendo."
  bash "$DIR/estado.sh"
  exit 0
fi

# Si ya esta corriendo, no arrancar otro.
if [ -f "$PIDFILE" ]; then
  PID="$(cat "$PIDFILE" 2>/dev/null || true)"
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    echo "El conector ya esta corriendo (PID $PID)."
    bash "$DIR/estado.sh"
    exit 0
  fi
  rm -f "$PIDFILE"
fi

cd "$DIR" || exit 1

nohup "$NODE" "$DIR/server.mjs" >>"$LOGFILE" 2>&1 &
PID=$!
echo "$PID" >"$PIDFILE"

# Esperar a que responda (maximo 5 segundos).
LISTO=0
i=0
while [ "$i" -lt 25 ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  if command -v curl >/dev/null 2>&1 && curl -s -m 1 "http://127.0.0.1:$PUERTO/__health" >/dev/null 2>&1; then
    LISTO=1
    break
  fi
  i=$((i + 1))
  sleep 0.2
done

if [ "$LISTO" -eq 1 ]; then
  bash "$DIR/estado.sh"
else
  echo ""
  echo "El conector no pudo arrancar. Ultimas lineas del registro:"
  echo "---------------------------------------------------------"
  tail -n 20 "$LOGFILE" 2>/dev/null
  echo "---------------------------------------------------------"
  rm -f "$PIDFILE"
  exit 1
fi
