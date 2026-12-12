#!/usr/bin/env bash
# Inicia el AntiGem PC Connector en segundo plano.
# Uso: bash iniciar.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOGFILE="$DIR/pc-conector.log"

# Evita dos arranques a la vez: el servidor MCP, el arranque de ~/.zprofile y
# el terminal pueden pedirlo casi al mismo tiempo al abrir AntiGem.
# Se usa una carpeta como cerrojo porque flock no funciona en la carpeta de
# descargas de Android ("Function not implemented").
LOCKDIR="$DIR/.iniciar.lock"
if ! mkdir "$LOCKDIR" 2>/dev/null; then
  LOCKPID=""
  [ -f "$LOCKDIR/pid" ] && LOCKPID="$(cat "$LOCKDIR/pid" 2>/dev/null)"
  if [ -n "$LOCKPID" ] && kill -0 "$LOCKPID" 2>/dev/null; then
    echo "El conector ya se esta iniciando en otro proceso."
    exit 0
  fi
  rm -rf "$LOCKDIR" 2>/dev/null || true
  if ! mkdir "$LOCKDIR" 2>/dev/null; then
    echo "El conector ya se esta iniciando en otro proceso."
    exit 0
  fi
fi
echo $$ >"$LOCKDIR/pid"
trap 'rm -rf "$LOCKDIR" 2>/dev/null || true' EXIT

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
if command -v curl >/dev/null 2>&1 && curl -s --noproxy '*' -m 2 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null | grep -q '"conector":true'; then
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

# El vigilante arranca el servidor y lo reinicia si se cae (por ejemplo, al
# cambiar de Wi-Fi a punto de acceso). Queda despegado del terminal.
rm -f "$PIDFILE"
setsid nohup bash "$DIR/vigilar.sh" >>"$LOGFILE" 2>&1 </dev/null &

# Esperar a que responda (maximo 10 segundos). El PID lo escribe el vigilante.
LISTO=0
if command -v curl >/dev/null 2>&1; then
  PUERTO="$PUERTO" bash -c '
    for i in $(seq 1 50); do
      if [ -s "$1" ] && curl -s --noproxy "*" -m 1 "http://127.0.0.1:$2/__health" >/dev/null 2>&1; then
        exit 0
      fi
      sleep 0.2
    done
    exit 1
  ' _ "$PIDFILE" "$PUERTO" && LISTO=1
else
  sleep 3
  [ -s "$PIDFILE" ] && LISTO=1
fi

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
