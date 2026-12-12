#!/usr/bin/env bash
# Comprueba que el conector funciona con VPN activa o sin ella.
# Uso: bash probar-vpn.sh
#
# Revisa:
#   1. El conector en el propio telefono.
#   2. Todas las direcciones (Wi-Fi, punto de acceso y VPN).
#   3. Que las respuestas a la red local no se vayan por la VPN.
#   4. La salida a Internet y a GitHub (que es lo que usa la sincronizacion).
#   5. Los repositorios configurados.
# Al final dice que hacer si algo falla.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/config.json"

NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  NODE="/data/user/0/ai.antigem/files/usr/bin/node"
fi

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

echo ""
echo "=============================================="
echo "  AntiGem PC Connector - PRUEBA DE VPN"
echo "=============================================="
echo ""

# ---------------------------------------------------------------------------
# 1. Conector en el propio telefono
# ---------------------------------------------------------------------------
SALUD="$(curl -s --noproxy '*' -m 4 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null || true)"
case "$SALUD" in
  *'"conector":true'*)
    echo "  [OK]    Conector activo en el telefono (puerto $PUERTO)."
    ;;
  *)
    echo "  [FALLA] El conector no responde en el telefono."
    echo "          Inicia con: bash \"$DIR/iniciar.sh\""
    echo ""
    exit 1
    ;;
esac

# ---------------------------------------------------------------------------
# 2. Direcciones alcanzables (Wi-Fi / punto de acceso / VPN)
# ---------------------------------------------------------------------------
echo ""
echo "  Direcciones de este telefono:"
"$NODE" -e '
  const os = require("os");
  const puerto = process.argv[1];
  const tipo = (n) => /^(wlan|eth|ap|rndis|usb|wifi)/i.test(n) ? "red"
    : /^(tun|tap|wg|ppp|utun|vpn)/i.test(n) ? "vpn" : "otra";
  const todas = [];
  for (const [nombre, ifaces] of Object.entries(os.networkInterfaces())) {
    // Los datos moviles (rmnet) no son alcanzables desde otros equipos.
    if (/^(dummy|p2p|ip6tnl|lo|rmnet|ccmni|pdp|clat|v4-)/i.test(nombre)) continue;
    for (const i of ifaces || []) {
      if (i.family === "IPv4" && !i.internal) todas.push({ nombre, ip: i.address, tipo: tipo(nombre) });
    }
  }
  const orden = { red: 0, vpn: 1, otra: 2 };
  const pr = (n) => { const m = n.match(/^(wlan|eth|ap|rndis|usb)/i); return m ? ["wlan","eth","ap","rndis","usb"].indexOf(m[1].toLowerCase()) : 9; };
  todas.sort((a, b) => orden[a.tipo] - orden[b.tipo] || pr(a.nombre) - pr(b.nombre) ||
    a.nombre.localeCompare(b.nombre) || a.ip.localeCompare(b.ip));
  for (const { nombre, ip, tipo } of todas) {
    console.log(`${ip}\t${tipo}\t${nombre}`);
  }
' "$PUERTO" 2>/dev/null | while IFS=$'\t' read -r ip tipo nombre; do
  [ -n "$ip" ] || continue
  if [ "$tipo" = "vpn" ]; then
    etiqueta="VPN"
  elif [ "$tipo" = "red" ]; then
    etiqueta="Wi-Fi/LAN"
  else
    etiqueta="otra"
  fi
  codigo="$(curl -s --noproxy '*' -m 4 -o /dev/null -w "%{http_code}" "http://$ip:$PUERTO/__health" 2>/dev/null || true)"
  [ -n "$codigo" ] || codigo="000"
  if [ "$codigo" = "200" ]; then
    echo "    [OK]    http://$ip:$PUERTO  ($etiqueta, $nombre)"
  else
    echo "    [FALLA] http://$ip:$PUERTO  ($etiqueta, $nombre)  -> HTTP $codigo"
  fi
done

# ---------------------------------------------------------------------------
# 2b. Respuestas hacia la red local (el fallo tipico con VPN)
# ---------------------------------------------------------------------------
if command -v ip >/dev/null 2>&1; then
  INTERFAZ="$(ip -4 -o addr show 2>/dev/null | awk '$2 ~ /^(wlan|ap|eth|rndis|usb)/ {print $2; exit}')"
  if [ -n "$INTERFAZ" ]; then
    VECINO="$(ip -4 neigh show dev "$INTERFAZ" 2>/dev/null | awk '$NF == "REACHABLE" || $NF == "STALE" {print $1; exit}')"
    if [ -z "$VECINO" ]; then
      VECINO="$(ip -4 -o addr show dev "$INTERFAZ" 2>/dev/null |
        awk '{split($4, a, "/"); split(a[1], b, "."); print b[1] "." b[2] "." b[3] ".1"; exit}')"
    fi
    if [ -n "$VECINO" ]; then
      RUTA="$(ip route get "$VECINO" 2>/dev/null | head -n 1)"
      case "$RUTA" in
        *"dev tun"* | *"dev wg"* | *"dev ppp"*)
          echo ""
          echo "  [AVISO] La VPN desvia las respuestas hacia $VECINO ($INTERFAZ)."
          echo "          Otros dispositivos no podran cargar el conector."
          echo "          Excluye AntiGem de la VPN o desactiva la VPN."
          ;;
        *)
          echo ""
          echo "  [OK]    Las respuestas a la red local salen por $INTERFAZ."
          ;;
      esac
    fi
  fi
fi

# ---------------------------------------------------------------------------
# 3. Salida a Internet y a GitHub
# ---------------------------------------------------------------------------
echo ""
echo "  Salida a Internet y GitHub:"
if command -v curl >/dev/null 2>&1; then
  codigo="$(curl -s -m 10 -o /dev/null -w "%{http_code}" https://api.github.com 2>/dev/null || echo 000)"
  if [ "$codigo" = "200" ]; then
    echo "    [OK]    api.github.com responde (HTTP 200)."
  else
    echo "    [FALLA] api.github.com no responde bien (HTTP $codigo)."
  fi
  ip_publica="$(curl -s -m 8 https://api.ipify.org 2>/dev/null || true)"
  if [ -n "$ip_publica" ]; then
    echo "    [INFO]  IP publica: $ip_publica"
  fi
fi

if command -v gh >/dev/null 2>&1; then
  usuario="$(gh api user --jq .login 2>/dev/null || true)"
  if [ -n "$usuario" ]; then
    echo "    [OK]    GitHub autenticado como $usuario."
  else
    echo "    [FALLA] GitHub no tiene sesion. Ejecuta: gh auth login"
  fi
else
  echo "    [FALLA] No esta instalado 'gh'. La sincronizacion no puede subir."
fi

# ---------------------------------------------------------------------------
# 4. Repositorios configurados
# ---------------------------------------------------------------------------
echo ""
echo "  Repositorios de los proyectos:"
"$NODE" -e '
  const fs = require("fs");
  try {
    const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    for (const [carpeta, repo] of Object.entries(c.repos || {})) {
      if (repo && repo.url) console.log(repo.url + "\t" + carpeta);
    }
  } catch {}
' "$CONFIG" 2>/dev/null | while IFS=$'\t' read -r url carpeta; do
  [ -n "$url" ] || continue
  remoto="$(cd "$carpeta" 2>/dev/null && timeout 20 git ls-remote "$url" HEAD 2>/dev/null | head -n1 | cut -f1)"
  if [ -n "$remoto" ]; then
    echo "    [OK]    $url"
  else
    echo "    [FALLA] $url (no se pudo consultar)"
  fi
done

# ---------------------------------------------------------------------------
# Resumen y ayuda
# ---------------------------------------------------------------------------
echo ""
echo "  Si la VPN esta en el telefono:"
echo "    - El PC debe usar la IP (VPN) si esta dentro de esa VPN; si no, la Wi-Fi."
echo "    - Los modelos gratuitos pueden bloquearse por pais: cambia a Big Pickle."
echo ""
echo "  Si la VPN esta en el PC:"
echo "    - Activa el acceso a la red local (split tunneling) en la VPN, o"
echo "      apagala mientras usas el conector."
echo "    - Puedes pasar la IP a mano: Conectar-PC.bat -Ip 10.0.0.5"
echo ""
echo "  Si un modelo responde 'not available in your country', elige Big Pickle"
echo "  en el selector de la barra superior."
echo ""
echo "=============================================="
echo ""
