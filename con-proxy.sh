#!/usr/bin/env bash
# Ejecuta UN SOLO comando usando el proxy de modelos (bajo demanda).
# No deja nada activado en tu sesion y no toca ~/.zprofile.
#
# Uso:
#   bash con-proxy.sh curl -s https://api.ipify.org
#   bash con-proxy.sh node mi-script.js
#
# Requiere que el relay este activo (bash usar-vpn-pc.sh IP PUERTO [clave]).

set -u
DIR="$(cd "$(dirname "$0")" && pwd)"

if [ $# -eq 0 ]; then
  echo "Uso: bash con-proxy.sh <comando> [args...]"
  echo "Ej:  bash con-proxy.sh curl -s https://api.ipify.org"
  exit 2
fi

# Comprobar relay (sin usar el propio proxy para la comprobacion).
if ! curl -s --noproxy '*' -m 1 http://127.0.0.1:8899/__estado >/dev/null 2>&1; then
  echo "El relay no esta corriendo. Activalo primero:" >&2
  echo "  bash \"$DIR/usar-vpn-pc.sh\" <IP-PC> 8888 [clave]" >&2
  exit 1
fi

export HTTPS_PROXY="http://127.0.0.1:8899"
export HTTP_PROXY="http://127.0.0.1:8899"
export https_proxy="http://127.0.0.1:8899"
export http_proxy="http://127.0.0.1:8899"
export NO_PROXY="127.0.0.1,localhost,::1"
export no_proxy="127.0.0.1,localhost,::1"

exec "$@"
