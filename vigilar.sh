#!/usr/bin/env bash
# Supervisor UNICO del conector.
#
# - Mantiene vivo server.mjs mientras AntiGem este abierto.
# - No arranca dos veces: usa .vigilante.pid como candado.
# - Respeta la parada manual (.detenido): si existe, termina.
#
# Lo lanza iniciar.sh; no lo ejecutes a mano salvo para depurar.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOCKFILE="$DIR/.vigilante.pid"
STOPFILE="$DIR/.detenido"
LOGFILE="$DIR/pc-conector.log"

NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi

PUERTO=""
while [ $# -gt 0 ]; do
  case "$1" in
    --puerto) PUERTO="${2:-}"; shift 2 ;;
    --puerto=*) PUERTO="${1#--puerto=}"; shift ;;
    *) shift ;;
  esac
done
if [ -z "$PUERTO" ]; then
  PUERTO="$("$NODE" -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      if (Number.isInteger(c.puerto)) console.log(c.puerto);
    } catch {}
  ' "$DIR/config.json" 2>/dev/null)"
fi
[ -n "$PUERTO" ] || PUERTO=4096

registro() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" >>"$LOGFILE"
}

# Un solo supervisor por carpeta.
if [ -f "$LOCKFILE" ]; then
  OTRO="$(cat "$LOCKFILE" 2>/dev/null || true)"
  if [ -n "$OTRO" ] && [ "$OTRO" != "$$" ] && kill -0 "$OTRO" 2>/dev/null; then
    exit 0
  fi
fi
echo "$$" >"$LOCKFILE"
trap 'rm -f "$LOCKFILE"' EXIT

salud_ok() {
  if command -v curl >/dev/null 2>&1; then
    curl -s -m 1 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null | grep -q '"conector":true'
    return $?
  fi
  # Sin curl: basta con que el PID siga vivo.
  PID="$(cat "$PIDFILE" 2>/dev/null || true)"
  [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null
}

arrancar_servidor() {
  registro "Arrancando server.mjs en el puerto $PUERTO"
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup "$NODE" "$DIR/server.mjs" --puerto "$PUERTO" >>"$LOGFILE" 2>&1 </dev/null &
  else
    nohup "$NODE" "$DIR/server.mjs" --puerto "$PUERTO" >>"$LOGFILE" 2>&1 </dev/null &
  fi
  echo "$!" >"$PIDFILE"

  # Esperar a que responda antes de volver al bucle: evita arrancar un
  # segundo servidor mientras el primero todavia esta iniciando.
  local i=0 pid
  pid="$!"
  while [ "$i" -lt 20 ]; do
    salud_ok && return 0
    kill -0 "$pid" 2>/dev/null || return 1
    i=$((i + 1))
    sleep 0.2
  done
  return 1
}

registro "Supervisor iniciado (PID $$, puerto $PUERTO)"

while true; do
  [ -f "$STOPFILE" ] && { registro "Parada manual: termino."; break; }

  if salud_ok; then
    sleep 4
    continue
  fi

  PID="$(cat "$PIDFILE" 2>/dev/null || true)"
  if [ -n "$PID" ] && ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PIDFILE"
  fi

  arrancar_servidor
  sleep 0.5
done

# Al salir, no dejar el servidor huerfano.
PID="$(cat "$PIDFILE" 2>/dev/null || true)"
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
  kill "$PID" 2>/dev/null || true
fi
rm -f "$PIDFILE"
