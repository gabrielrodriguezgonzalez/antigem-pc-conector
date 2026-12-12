#!/usr/bin/env bash
# Activa el modo "modelos por la VPN del PC" (opt-in, bajo demanda).
#
# Uso:
#   bash usar-vpn-pc.sh 192.168.1.100
#   bash usar-vpn-pc.sh 192.168.1.100 8888
#   bash usar-vpn-pc.sh 192.168.1.100 8888 miClave
#
# Deja el relay local (127.0.0.1:8899) listo para reenviar al proxy del PC
# (que sale por su VPN). Si el PC no esta, el relay va directo.
#
# IMPORTANTE: NO modifica ~/.zprofile ni activa ningun proxy global.
# El uso es por sesion (source proxy-env-on.sh) o por comando (con-proxy.sh).
# Para que el propio OpenCode lo use, hay que reiniciar AntiGem con esas
# variables en el entorno; el conector y la conexion con el PC no dependen de
# esto.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/relay-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

PC="${1:-}"
PUERTO="${2:-8888}"
CLAVE="${3:-}"

LINEA="=============================================="

if [ -z "$PC" ]; then
  echo "$LINEA"
  echo "  Falta la IP del PC."
  echo ""
  echo "  Uso: bash usar-vpn-pc.sh 192.168.1.100 [puerto] [clave]"
  echo "  La IP la muestra el programa del proxy en el PC al arrancar."
  echo "$LINEA"
  exit 1
fi

if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js. Abre el terminal de AntiGem y vuelve a intentarlo."
  exit 1
fi

# Acepta "http://ip:puerto" y se queda con lo importante.
PC="${PC#http://}"
PC="${PC#https://}"
PC="${PC%%/*}"
case "$PC" in
  *:*)
    PUERTO="${PC##*:}"
    PC="${PC%%:*}"
    ;;
esac

case "$PUERTO" in
  ""|*[!0-9]*)
    echo "Puerto no valido: $PUERTO"
    exit 1
    ;;
esac

echo "$LINEA"
echo "  Modelos por la VPN del PC"
echo "$LINEA"
echo ""

# 1. Configuracion del relay. El relay la relee sola.
"$NODE" -e '
  const fs = require("fs");
  const [ruta, pc, puerto, clave] = process.argv.slice(1);
  fs.writeFileSync(ruta, JSON.stringify({
    activo: true,
    pc: `http://${pc}:${puerto}`,
    clave: clave || "",
    puertoLocal: 8899
  }, null, 2) + "\n");
' "$CONFIG" "$PC" "$PUERTO" "$CLAVE" || exit 1

echo "  PC:     http://$PC:$PUERTO"

# 2. Comprobar si el proxy del PC responde ya. /__proxyinfo pide la clave
#    cuando se consulta desde la LAN (desde el propio PC no hace falta).
if [ -n "$CLAVE" ]; then
  INFO="$(curl -s --noproxy '*' -m 4 -u "antigem:$CLAVE" "http://$PC:$PUERTO/__proxyinfo" 2>/dev/null || true)"
else
  INFO="$(curl -s --noproxy '*' -m 4 "http://$PC:$PUERTO/__proxyinfo" 2>/dev/null || true)"
fi
if [ -n "$INFO" ]; then
  SALIDA="$(printf '%s' "$INFO" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).salida||"?")}catch{console.log("?")}})')"
  echo "  Salida: $SALIDA  (IP publica del PC con su VPN)"
else
  echo "  AVISO: el proxy del PC no responde todavia."
  echo "         Revisa que este abierta su ventana y el firewall (README)."
fi

echo "  Perfil: NO se modifico ~/.zprofile (a proposito)."

# 3. Arrancar el relay solo si no estaba ya escuchando.
echo ""
RELAY="$(curl -s --noproxy '*' -m 3 "http://127.0.0.1:8899/__estado" 2>/dev/null || true)"
if [ -z "$RELAY" ]; then
  echo "  El relay local no estaba corriendo; lo arranco..."
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup "$NODE" "$DIR/relay-modelos.mjs" >>"$DIR/relay-modelos.log" 2>&1 </dev/null &
  else
    nohup "$NODE" "$DIR/relay-modelos.mjs" >>"$DIR/relay-modelos.log" 2>&1 </dev/null &
  fi
  i=0
  while [ "$i" -lt 25 ]; do
    RELAY="$(curl -s --noproxy '*' -m 1 "http://127.0.0.1:8899/__estado" 2>/dev/null || true)"
    [ -n "$RELAY" ] && break
    i=$((i + 1))
    sleep 0.2
  done
fi

if [ -z "$RELAY" ]; then
  echo ""
  echo "  El relay local no responde. Mira:"
  echo "    tail -n 20 \"$DIR/relay-modelos.log\""
  echo "$LINEA"
  exit 1
fi

echo "  Relay:  $RELAY"

CONECTOR_PUERTO="$("$NODE" -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(c.puerto||4096)}catch{console.log(4096)}' "$DIR/config.json" 2>/dev/null)"
[ -n "$CONECTOR_PUERTO" ] || CONECTOR_PUERTO=4096
if ! curl -s --noproxy '*' -m 2 "http://127.0.0.1:$CONECTOR_PUERTO/__health" >/dev/null 2>&1; then
  echo "  AVISO: el conector no esta corriendo. Arrancalo con: bash iniciar.sh"
fi

# 4. Como usarlo, siempre sin tocar nada global.
echo ""
echo "  COMO USARLO (bajo demanda, sin tocar nada global):"
echo "  - Solo esta terminal/sesion (reversible):"
echo "      source \"$DIR/proxy-env-on.sh\"     # activa en esta sesion"
echo "      source \"$DIR/proxy-env-off.sh\"    # revierte en esta sesion"
echo "  - Un solo comando (no deja nada activado):"
echo "      bash \"$DIR/con-proxy.sh\" curl -s https://api.ipify.org"
echo "  - Estado:"
echo "      bash \"$DIR/estado-vpn.sh\""
echo ""
echo "  Para que el propio OpenCode use el PC, ejecuta proxy-env-on.sh en la"
echo "  terminal desde la que se inicia AntiGem y reinicia la app. Es un paso"
echo "  aparte: sin reiniciar, solo lo usan los comandos que lances tu."
echo ""
echo "  REVERTIR / APAGAR:"
echo "      bash \"$DIR/quitar-vpn-pc.sh\"          # el relay vuelve a directo"
echo "      bash \"$DIR/quitar-vpn-pc.sh\" --todo   # ademas para el relay"
echo "      bash \"$DIR/kill-switch.sh\"            # todo + detiene el conector"
echo ""
echo "  NOTA: no se modifico ~/.zprofile. La conexion telefono<->PC no"
echo "  depende de este modo."
echo "$LINEA"
