#!/usr/bin/env bash
# Mantiene vivos el conector y el relay de modelos.
# Uso: bash vigilar.sh
#
# Normalmente no se ejecuta a mano: iniciar.sh lo lanza en segundo plano.
# Deja el motivo de cada caida en pc-conector.log y proxy-modelos.log.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
LOGFILE="$DIR/pc-conector.log"
LOGPROXY="$DIR/proxy-modelos.log"

NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi
if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js." >&2
  exit 1
fi

cd "$DIR" || exit 1

# Este proceso se guarda en pc-conector.pid; detener.sh lo para y el trap
# cierra tambien los dos hijos.
echo $$ >"$PIDFILE"

H_CONECTOR=""
H_PROXY=""
PARANDO=0

parar() {
  PARANDO=1
  trap - TERM INT HUP

  # Si el perfil exporta HTTP(S)_PROXY al relay, cerrarlo dejaria al agente
  # sin Internet (ECONNREFUSED). En ese caso el relay se queda vivo y solo se
  # para el conector; sale directo si el PC no esta.
  CONSERVAR=0
  if [ -f "$HOME/.zprofile" ] && grep -qF "# >>> AntiGem proxy de modelos >>>" "$HOME/.zprofile" 2>/dev/null; then
    CONSERVAR=1
  fi

  if [ -n "$H_CONECTOR" ]; then
    kill "$H_CONECTOR" 2>/dev/null || true
  fi
  if [ "$CONSERVAR" -eq 1 ]; then
    echo "" >>"$LOGPROXY"
    echo "  [$(date '+%Y-%m-%d %H:%M:%S')] Conector detenido; el relay sigue vivo porque ~/.zprofile lo usa." >>"$LOGPROXY"
  elif [ -n "$H_PROXY" ]; then
    kill "$H_PROXY" 2>/dev/null || true
  fi

  # Sin wait: si se conserva el relay, wait esperaria indefinidamente.
  sleep 0.2
  rm -f "$PIDFILE"
  exit 0
}

trap parar TERM INT HUP

arrancar_conector() {
  "$NODE" "$DIR/server.mjs" >>"$LOGFILE" 2>&1 &
  H_CONECTOR=$!
}

arrancar_proxy() {
  "$NODE" "$DIR/proxy-modelos.mjs" >>"$LOGPROXY" 2>&1 &
  H_PROXY=$!
}

arrancar_conector
arrancar_proxy

while [ "$PARANDO" -eq 0 ]; do
  wait -n 2>/dev/null
  CODIGO=$?
  [ "$PARANDO" -eq 1 ] && break

  if [ -n "$H_CONECTOR" ] && ! kill -0 "$H_CONECTOR" 2>/dev/null; then
    echo "" >>"$LOGFILE"
    echo "  [$(date '+%Y-%m-%d %H:%M:%S')] El conector termino (codigo $CODIGO)." >>"$LOGFILE"
    echo "  Reiniciando en 2 segundos..." >>"$LOGFILE"
    echo "" >>"$LOGFILE"
    sleep 2
    [ "$PARANDO" -eq 1 ] && break
    arrancar_conector
  fi

  if [ -n "$H_PROXY" ] && ! kill -0 "$H_PROXY" 2>/dev/null; then
    # Si ya hay otro relay respondiendo (lo arranco el MCP o el login), no se
    # duplica: antes se reiniciaba cada 2 s y llenaba el registro.
    if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8898/__estado" >/dev/null 2>&1; then
      H_PROXY=""
    else
      echo "" >>"$LOGPROXY"
      echo "  [$(date '+%Y-%m-%d %H:%M:%S')] El relay termino (codigo $CODIGO)." >>"$LOGPROXY"
      echo "  Reiniciando en 2 segundos..." >>"$LOGPROXY"
      echo "" >>"$LOGPROXY"
      sleep 2
      [ "$PARANDO" -eq 1 ] && break
      arrancar_proxy
    fi
  fi
done
