#!/usr/bin/env bash
# Inicia el AntiGem PC Connector en segundo plano.
#
#   bash iniciar.sh                 usa el puerto de config.json
#   bash iniciar.sh --puerto 4097   usa otro puerto (para pruebas)
#
# Deja un unico supervisor (vigilar.sh) que mantiene el servidor vivo
# mientras AntiGem este abierto y lo reinicia si se cae.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOCKFILE="$DIR/.vigilante.pid"
LOGFILE="$DIR/pc-conector.log"

NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi
if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js. Abre el terminal de AntiGem y vuelve a intentarlo."
  exit 1
fi

# Puerto: argumento --puerto, variable de entorno o config.json.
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

# Inicio explicito: se cancela una parada manual anterior.
rm -f "$DIR/.detenido"

# Si ya responde, no arrancar otro.
if command -v curl >/dev/null 2>&1; then
  if curl -s -m 1 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null | grep -q '"conector":true'; then
    echo "El conector ya esta activo en el puerto $PUERTO."
    bash "$DIR/estado.sh"
    exit 0
  fi
fi

# Rotar el registro si crecio demasiado.
if [ -f "$LOGFILE" ]; then
  TAM="$(wc -c < "$LOGFILE" 2>/dev/null || echo 0)"
  if [ "${TAM:-0}" -gt 1048576 ]; then
    mv -f "$LOGFILE" "$LOGFILE.1"
  fi
fi

# Supervisor unico (si ya hay uno, no se duplica).
SUPERVISOR=""
if [ -f "$LOCKFILE" ]; then
  SUPERVISOR="$(cat "$LOCKFILE" 2>/dev/null || true)"
fi
if [ -z "$SUPERVISOR" ] || ! kill -0 "$SUPERVISOR" 2>/dev/null; then
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup bash "$DIR/vigilar.sh" --puerto "$PUERTO" >>"$LOGFILE" 2>&1 </dev/null &
  else
    nohup bash "$DIR/vigilar.sh" --puerto "$PUERTO" >>"$LOGFILE" 2>&1 </dev/null &
  fi
fi

# Esperar a que el servidor responda (maximo 10 segundos).
LISTO=0
i=0
while [ "$i" -lt 50 ]; do
  if command -v curl >/dev/null 2>&1; then
    if curl -s -m 1 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null | grep -q '"conector":true'; then
      LISTO=1
      break
    fi
  else
    PID="$(cat "$PIDFILE" 2>/dev/null || true)"
    if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
      LISTO=1
      break
    fi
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
  tail -n 25 "$LOGFILE" 2>/dev/null
  echo "---------------------------------------------------------"
  exit 1
fi
