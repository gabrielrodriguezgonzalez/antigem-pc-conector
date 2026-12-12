#!/usr/bin/env bash
# Comprueba si la red local puede llegar al conector.
# Sirve para la prueba basica: con la VPN apagada en el telefono, otro
# dispositivo de la misma Wi-Fi tiene que poder abrir la pagina.
# Uso: bash probar-lan.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/config.json"

NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

leer_campo() {
  "$NODE" -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      console.log(c[process.argv[2]] ?? "");
    } catch { console.log(""); }
  ' "$CONFIG" "$1" 2>/dev/null
}

PUERTO="$(leer_campo puerto)"
[ -n "$PUERTO" ] || PUERTO=4096

LINEA="=============================================="
echo "$LINEA"
echo "  Prueba de red local"
echo "$LINEA"

# 1. Interfaz de la Wi-Fi y su direccion.
IFACE=""
IP=""
while read -r n a; do
  case "$n" in
    wlan*|eth*|ap*|rndis*|usb*) ;;
    *) continue ;;
  esac
  case "$a" in
    ""|*:*) continue ;;
  esac
  IFACE="$n"
  IP="${a%%/*}"
  break
done <<EOF
$(ip -4 -o addr show 2>/dev/null | awk '{print $2, $4}')
EOF

if [ -z "$IP" ]; then
  echo ""
  echo "  No hay Wi-Fi ni red local activa."
  echo "  Conecta el telefono a la misma red que el otro dispositivo."
  echo "$LINEA"
  exit 1
fi

echo ""
echo "  Red local: $IFACE  $IP"
echo "  Puerto:    $PUERTO"

# 2. VPN activa?
VPN=""
while read -r n a; do
  case "$n" in
    tun*|tap*|wg*|ppp*|utun*) ;;
    *) continue ;;
  esac
  case "$a" in
    ""|*:*) continue ;;
  esac
  VPN="$n ${a%%/*}"
  break
done <<EOF
$(ip -4 -o addr show 2>/dev/null | awk '{print $2, $4}')
EOF
if [ -n "$VPN" ]; then
  echo "  VPN:       $VPN"
else
  echo "  VPN:       ninguna"
fi

# 3. Destino de prueba: un vecino de la red o la puerta de enlace.
DESTINO=""
for linea in $(ip -4 neigh show dev "$IFACE" 2>/dev/null | awk '{print $1}'); do
  case "$linea" in
    "$IP") continue ;;
  esac
  if [ "$linea" != "${IP%.*}.1" ]; then
    DESTINO="$linea"
    break
  fi
done
[ -n "$DESTINO" ] || DESTINO="${IP%.*}.1"
GATEWAY="${IP%.*}.1"

# 4. Por donde sale el trafico hacia el vecino y hacia el router.
RUTA_VECINO="$(ip route get "$DESTINO" 2>/dev/null | head -1)"
RUTA_GW="$(ip route get "$GATEWAY" 2>/dev/null | head -1)"

echo ""
echo "  Ruta hacia $GATEWAY (router):"
echo "    ${RUTA_GW:-sin ruta}"
echo "  Ruta hacia $DESTINO (otro equipo):"
echo "    ${RUTA_VECINO:-sin ruta}"

# 5. Ping real al router y al vecino.
PING_GW="$(ping -c 2 -W 2 "$GATEWAY" 2>&1 | tail -2 | tr '\n' ' ')"
PING_VEC="$(ping -c 2 -W 2 "$DESTINO" 2>&1 | tail -2 | tr '\n' ' ')"
echo ""
echo "  Ping al router:   $PING_GW"
echo "  Ping al vecino:   $PING_VEC"

# 6. El conector responde en su propia IP de red?
SALUD="$(curl -s --noproxy '*' -m 3 "http://$IP:$PUERTO/__health" 2>/dev/null)"

echo ""
if [ -z "$SALUD" ]; then
  echo "  RESULTADO: el conector no responde ni en $IP."
  echo "  Arrancalo con: bash iniciar.sh"
  echo "$LINEA"
  exit 1
fi
echo "  El conector responde en http://$IP:$PUERTO"
echo "  $SALUD"

# 7. Veredicto: la ruta hacia la red local debe salir por la Wi-Fi.
BLOQUEADO=0
case "$RUTA_GW" in
  *" dev tun"*|*" dev tap"*|*" dev wg"*|*" dev ppp"*|*" dev utun"*) BLOQUEADO=1 ;;
esac
case "$PING_GW" in
  *" 0% packet loss"*) ;;
  *) BLOQUEADO=1 ;;
esac

echo ""
if [ "$BLOQUEADO" -eq 1 ]; then
  echo "  RESULTADO: BLOQUEADO. La VPN se lleva el trafico de la red local."
  echo "  Apaga la VPN del telefono y repite esta prueba."
  echo "  Si con la VPN apagada funciona, el unico ajuste que falta es"
  echo "  excluir la red local en la VPN (README, seccion 6)."
  echo "$LINEA"
  exit 2
fi

echo "  RESULTADO: LISTO. La red local funciona y el conector responde."
echo "  En el otro dispositivo, conectado a la misma Wi-Fi, abre:"
echo "    http://$IP:$PUERTO"
echo "  Clave: $(leer_campo clave)"
echo "$LINEA"
