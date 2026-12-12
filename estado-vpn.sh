#!/usr/bin/env bash
# Estado del modo "modelos por la VPN del PC".
#
# Uso: bash estado-vpn.sh
#
# Muestra la configuracion, el relay y el proxy de esta sesion. No cambia nada.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/relay-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

LINEA="=============================================="

echo "$LINEA"
echo "  AntiGem - Modelos por la VPN del PC"
echo "$LINEA"
echo ""

if [ -f "$CONFIG" ]; then
  echo "  Configuracion ($CONFIG):"
  "$NODE" -e '
    const fs = require("fs");
    try {
      const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      console.log("    activo:  " + (c.activo ? "si" : "no"));
      console.log("    PC:      " + (c.pc || "(sin configurar)"));
      console.log("    clave:   " + (c.clave ? "configurada" : "sin clave"));
      console.log("    relay:   127.0.0.1:" + (c.puertoLocal || 8899));
      if (c.autocorte) {
        console.log("    autocorte: " + (c.autocorte.motivo || "") +
          (c.autocorte.cuando ? " (" + c.autocorte.cuando + ")" : ""));
      }
      if (c.manual) {
        console.log("    desactivado a mano: " + (c.manual.motivo || "") +
          (c.manual.cuando ? " (" + c.manual.cuando + ")" : ""));
      }
    } catch (e) {
      console.log("    (no se pudo leer: " + e.message + ")");
    }
  ' "$CONFIG"
else
  echo "  Sin configurar: los modelos salen directo por el telefono."
fi

echo ""
RELAY="$(curl -s --noproxy '*' -m 2 "http://127.0.0.1:8899/__estado" 2>/dev/null || true)"
if [ -n "$RELAY" ]; then
  echo "  Relay: $RELAY"
else
  echo "  Relay: no esta corriendo (no hace falta si no usas el modo PC)."
fi

echo ""
if [ -n "${HTTPS_PROXY:-}${HTTP_PROXY:-}${https_proxy:-}${http_proxy:-}" ]; then
  echo "  Esta sesion: proxy ACTIVO (${HTTPS_PROXY:-${HTTP_PROXY:-${https_proxy:-${http_proxy:-}}}})."
else
  echo "  Esta sesion: sin proxy (sale directo)."
fi

echo ""
echo "  Activar:    bash usar-vpn-pc.sh IP [puerto] [clave]"
echo "  Un comando: bash con-proxy.sh <comando...>"
echo "  Desactivar: bash quitar-vpn-pc.sh [--todo]"
echo "  Diagnostico: bash diagnostico.sh"
echo "$LINEA"
