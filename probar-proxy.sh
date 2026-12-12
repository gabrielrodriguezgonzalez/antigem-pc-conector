#!/usr/bin/env bash
# Comprueba si los modelos salen por la VPN del PC.
#
# Uso: bash probar-proxy.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/proxy-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

LINEA="=============================================="

echo "$LINEA"
echo "  Prueba del proxy de modelos (VPN del PC)"
echo "$LINEA"
echo ""

if [ ! -f "$CONFIG" ]; then
  echo "  No esta configurado. Ejecuta primero:"
  echo "    bash usar-proxy.sh IP-DEL-PC"
  echo "$LINEA"
  exit 1
fi

DATOS="$("$NODE" -e '
  try {
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log((c.activo ? "1" : "0") + " " + (c.pc || "") + " " + (c.clave || ""));
  } catch { console.log("0  "); }
' "$CONFIG" 2>/dev/null)"
ACTIVO="$(echo "$DATOS" | cut -d' ' -f1)"
PCURL="$(echo "$DATOS" | cut -d' ' -f2)"
CLAVE="$(echo "$DATOS" | cut -d' ' -f3-)"

echo "  Modo:    $([ "$ACTIVO" = "1" ] && echo activo || echo desactivado)"
echo "  PC:      ${PCURL:-sin configurar}"
echo "  Relay:   http://127.0.0.1:8898"
echo ""

if [ -z "$PCURL" ]; then
  echo "  Configura el PC primero: bash usar-proxy.sh IP-DEL-PC"
  echo "$LINEA"
  exit 1
fi

# 1. Relay local.
RELAY="$(curl -s --noproxy '*' -m 3 "http://127.0.0.1:8898/__estado" 2>/dev/null || true)"
if [ -z "$RELAY" ]; then
  echo "  RESULTADO: el relay local no esta corriendo."
  echo "  Arrancalo con: bash iniciar.sh"
  echo "$LINEA"
  exit 1
fi
PC_OK="$(printf '%s' "$RELAY" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).pcOk?"si":"no")}catch{console.log("no")}})')"
echo "  Relays:  $RELAY"
echo "  PC alcanzable desde el telefono: $PC_OK"
echo ""

# 2. IP directa del telefono (sin proxy).
DIRECTA="$(curl -s --noproxy '*' -m 10 https://api.ipify.org 2>/dev/null || true)"
echo "  IP directa del telefono:  ${DIRECTA:-no disponible}"

# 3. IP saliendo por el relay (y por tanto por el PC, si esta activo).
VIA="$(curl -s -x http://127.0.0.1:8898 -m 20 https://api.ipify.org 2>/dev/null || true)"
echo "  IP a traves del relay:    ${VIA:-no disponible}"

# 4. IP que declara el propio PC (su salida con VPN). Desde la LAN hace falta
#    la clave; los scripts del propio PC entran por loopback sin clave.
PCIP=""
if [ -n "$CLAVE" ]; then
  INFO="$(curl -s --noproxy '*' -m 5 -u "antigem:$CLAVE" "$PCURL/__proxyinfo" 2>/dev/null || true)"
else
  INFO="$(curl -s --noproxy '*' -m 5 "$PCURL/__proxyinfo" 2>/dev/null || true)"
fi
if [ -n "$INFO" ]; then
  PCIP="$(printf '%s' "$INFO" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).salida||"")}catch{}})')"
fi
echo "  IP publica del PC:        ${PCIP:-no disponible}"

echo ""
if [ -z "$VIA" ]; then
  echo "  RESULTADO: no se pudo salir por el relay."
  echo "  Revisa la ventana del proxy en el PC y el firewall."
  echo "$LINEA"
  exit 2
fi

if [ "$ACTIVO" != "1" ]; then
  echo "  RESULTADO: el modo esta DESACTIVADO; el trafico va directo."
  echo "  Actívalo con: bash usar-proxy.sh IP-DEL-PC"
  echo "$LINEA"
  exit 3
fi

# Si la IP de salida es la misma que la del telefono, o el relay fue directo
# o el PC no esta usando la VPN. En ambos casos el modo no sirve.
if [ -n "$DIRECTA" ] && [ "$VIA" = "$DIRECTA" ]; then
  echo "  RESULTADO: la salida es la IP del telefono, no la de la VPN del PC."
  echo "  O el relay fue directo, o el PC no esta usando PIA."
  echo "  Revisa el proxy del PC con Comprobar-PIA-Proxy.bat."
  echo "$LINEA"
  exit 4
fi

if [ -n "$PCIP" ] && [ "$PCIP" != "?" ] && [ "$VIA" = "$PCIP" ]; then
  echo "  RESULTADO: OK. Los modelos salen por el PC y su VPN."
  echo "  IP de salida: $VIA"
  echo ""
  echo "  Prueba final: bash probar-modelo.sh  (debe responder OK)"
  echo "$LINEA"
  exit 0
fi

echo "  RESULTADO: el relay responde, pero no coincide con el PC."
echo "    telefono: ${DIRECTA:-?}"
echo "    relay:    ${VIA:-?}"
echo "    PC:       ${PCIP:-?}"
echo "  Comprueba que el PC esta en la misma Wi-Fi y con PIA conectada."
echo "$LINEA"
exit 5
