#!/usr/bin/env bash
# Informe de diagnostico del conector y del relay de modelos.
#
# Uso:
#   bash diagnostico.sh           informe legible
#   bash diagnostico.sh --json    JSON completo
#
# Responde a "¿por que el agente dice que no tiene acceso a la URL?".
# Comprueba el conector, los procesos, el relay, el entorno, el perfil, el
# proceso del agente, la salida directa y el proxy del PC. No cambia nada.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js. Abre el terminal de AntiGem y vuelve a intentarlo."
  exit 1
fi

exec "$NODE" "$DIR/diagnostico.mjs" "$@"
