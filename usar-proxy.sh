#!/usr/bin/env bash
# Activa el modo "modelos por la VPN del PC".
#
# Uso:
#   bash usar-proxy.sh 192.168.1.100
#   bash usar-proxy.sh 192.168.1.100 8888
#   bash usar-proxy.sh 192.168.1.100 8888 miClave
#
# Deja el relay local (127.0.0.1:8898) y apunta OpenCode a el. El relay
# reenvia al proxy del PC, que sale por PIA. Si el PC no esta, va directo.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/proxy-modelos.json"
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
  echo "  Uso: bash usar-proxy.sh 192.168.1.100 [puerto] [clave]"
  echo "  La IP la muestra el propio programa del PC al arrancar."
  echo "$LINEA"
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

# 1. Configuracion del relay.
"$NODE" -e '
  const fs = require("fs");
  const [ruta, pc, puerto, clave] = process.argv.slice(1);
  fs.writeFileSync(ruta, JSON.stringify({
    activo: true,
    pc: `http://${pc}:${puerto}`,
    clave: clave || "",
    puertoLocal: 8898
  }, null, 2) + "\n");
' "$CONFIG" "$PC" "$PUERTO" "$CLAVE" || exit 1

echo "  PC:     http://$PC:$PUERTO"

# 2. Comprobar que el proxy del PC responde ya. /__proxyinfo pide la clave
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

# 3. Variable de entorno para el agente (una sola vez).
PERFIL="$HOME/.zprofile"
MARCA_INI="# >>> AntiGem proxy de modelos >>>"
MARCA_FIN="# <<< AntiGem proxy de modelos <<<"
# El bloque se reescribe siempre para que una actualizacion del conector
# corrija tambien los perfiles que ya lo tenian de una version anterior.
if [ -f "$PERFIL" ]; then
  awk -v ini="$MARCA_INI" -v fin="$MARCA_FIN" '
    $0 == ini { dentro = 1; next }
    $0 == fin { dentro = 0; next }
    !dentro { print }
  ' "$PERFIL" >"$PERFIL.nuevo" && mv "$PERFIL.nuevo" "$PERFIL"
fi
{
  echo ""
  echo "$MARCA_INI"
  echo "export HTTPS_PROXY=http://127.0.0.1:8898"
  echo "export HTTP_PROXY=http://127.0.0.1:8898"
  echo "export https_proxy=http://127.0.0.1:8898"
  echo "export http_proxy=http://127.0.0.1:8898"
  echo "export NO_PROXY=127.0.0.1,localhost,::1"
  echo "export no_proxy=127.0.0.1,localhost,::1"
  echo "# Arranca el relay si no esta: el agente lo necesita desde el inicio."
  echo "if ! curl -s --noproxy '*' -m 1 http://127.0.0.1:8898/__estado >/dev/null 2>&1; then"
  echo "  ( setsid nohup \"$NODE\" \"$DIR/proxy-modelos.mjs\" >>\"$DIR/proxy-modelos.log\" 2>&1 </dev/null & )"
  echo "fi"
  echo "$MARCA_FIN"
} >>"$PERFIL"
echo "  Variable HTTPS_PROXY actualizada en ~/.zprofile"

# 4. El relay relee la configuracion sola; no hay que reiniciar el conector.
#    Solo se arranca si no estaba ya corriendo.
echo ""
RELAY="$(curl -s --noproxy '*' -m 3 "http://127.0.0.1:8898/__estado" 2>/dev/null || true)"
if [ -z "$RELAY" ]; then
  echo "  El relay local no estaba corriendo; lo arranco..."
  setsid nohup "$NODE" "$DIR/proxy-modelos.mjs" >>"$DIR/proxy-modelos.log" 2>&1 </dev/null &
  sleep 1
  RELAY="$(curl -s --noproxy '*' -m 3 "http://127.0.0.1:8898/__estado" 2>/dev/null || true)"
fi

# 5. Comprobar el relay local.
if [ -z "$RELAY" ]; then
  echo ""
  echo "  El relay local no responde. Arranca el conector con:"
  echo "    bash iniciar.sh"
  echo "  y vuelve a ejecutar este comando. Mira tambien:"
  echo "    tail -n 20 proxy-modelos.log"
  echo "$LINEA"
  exit 1
fi

echo "  Relay local:  $RELAY"
CONECTOR_PUERTO="$("$NODE" -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(c.puerto||4096)}catch{console.log(4096)}' "$DIR/config.json" 2>/dev/null)"
[ -n "$CONECTOR_PUERTO" ] || CONECTOR_PUERTO=4096
if ! curl -s --noproxy '*' -m 2 "http://127.0.0.1:$CONECTOR_PUERTO/__health" >/dev/null 2>&1; then
  echo "  AVISO: el conector no esta corriendo. Arrancalo con: bash iniciar.sh"
fi

# 6. Comprobar si el agente ya tiene la variable (si no, hay que reiniciar AntiGem).
AGENTE_LISTO=0
for d in /proc/[0-9]*; do
  [ -r "$d/cmdline" ] || continue
  cm="$(tr '\0' ' ' <"$d/cmdline" 2>/dev/null || true)"
  case "$cm" in
    *opencode*serve*) ;;
    *) continue ;;
  esac
  if tr '\0' '\n' <"$d/environ" 2>/dev/null | grep -q '^HTTPS_PROXY='; then
    AGENTE_LISTO=1
    break
  fi
done

echo ""
if [ "$AGENTE_LISTO" -eq 1 ]; then
  echo "  El agente ya usa el proxy. Comprueba con:"
else
  echo "  FALTA UN PASO: cierra AntiGem del todo y vuelve a abrirlo."
  echo "  (solo hace falta esta vez; el agente lee la variable al arrancar)"
  echo ""
  echo "  Despues, comprueba con:"
fi
echo "    bash probar-proxy.sh"
echo ""
echo "  Y desde el otro equipo sigue entrando por la Wi-Fi de siempre."
echo "$LINEA"
