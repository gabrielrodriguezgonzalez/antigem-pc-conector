#!/usr/bin/env bash
# Muestra el estado y los datos para conectar desde el PC.
# Uso: bash estado.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"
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
CLAVE="$(leer_campo clave)"
MODELO="$(leer_campo modelo)"
[ -n "$MODELO" ] || MODELO="opencode/big-pickle"

SALUD=""
if command -v curl >/dev/null 2>&1; then
  SALUD="$(curl -s -m 2 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null || echo "")"
fi

PID=""
if [ -f "$PIDFILE" ]; then
  PID="$(cat "$PIDFILE" 2>/dev/null || true)"
  if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PIDFILE"
    PID=""
  fi
fi

case "$SALUD" in
  *'"conector":true'*) ;;
  *)
    echo "Estado: DETENIDO"
    echo "Inicia con: bash \"$DIR/iniciar.sh\""
    exit 0
    ;;
esac

if [ -z "$PID" ]; then
  # Corre sin archivo PID (por ejemplo, iniciado a mano en el terminal).
  for d in /proc/[0-9]*; do
    p="${d#/proc/}"
    [ "$p" = "$$" ] && continue
    args=()
    while IFS= read -r -d '' a; do args+=("$a"); done 2>/dev/null <"$d/cmdline" || continue
    [ "${#args[@]}" -ge 2 ] || continue
    case "$(basename "${args[0]}")" in node | nodejs) ;; *) continue ;; esac
    case "${args[1]}" in server.mjs | "$DIR/server.mjs") ;; *) continue ;; esac
    if [ "$(readlink "$d/cwd" 2>/dev/null || true)" = "$DIR" ]; then
      PID="$p"
      break
    fi
  done
fi

echo ""
echo "=============================================="
echo "  AntiGem PC Connector - ESTADO"
echo "=============================================="
echo "  Proceso:  activo${PID:+ (PID $PID)}"
echo "  Puerto:   $PUERTO"
echo "  Clave:    $CLAVE"
echo "  Modelo:   $MODELO"
echo "  Salud:    $SALUD"
echo ""

# Ultimas carpetas elegidas desde el PC (donde se crean los archivos).
"$NODE" -e '
  try {
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const lista = Array.isArray(c.carpetas) ? c.carpetas : [];
    if (lista.length) {
      console.log("  Carpetas de trabajo (PC):");
      for (const p of lista.slice(0, 5)) console.log("    - " + p);
      console.log("");
    }
    const repos = c.repos && typeof c.repos === "object" ? Object.entries(c.repos) : [];
    if (repos.length) {
      console.log("  Repositorios de GitHub:");
      for (const [carpeta, repo] of repos.slice(0, 5)) {
        const auto = repo && repo.auto === false ? "manual" : "auto";
        console.log("    - " + (repo && repo.url ? repo.url : carpeta) + "  (" + auto + ")");
      }
      console.log("");
    }
  } catch {}
' "$CONFIG" 2>/dev/null

# Mostrar las IP de la red local (y la de la VPN, si hay).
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
  const lista = todas.sort((a, b) =>
    orden[a.tipo] - orden[b.tipo] || pr(a.nombre) - pr(b.nombre) ||
    a.nombre.localeCompare(b.nombre) || a.ip.localeCompare(b.ip));
  if (lista.length === 0) {
    console.log("  No hay Wi-Fi activa. Conecta el telefono a la misma red del PC.");
  } else {
    for (const { nombre, ip, tipo } of lista) {
      const etiqueta = tipo === "vpn" ? "  (VPN)" : tipo === "otra" ? "  (otra red)" : "";
      console.log(`  PC:       http://${ip}:${puerto}${etiqueta}`);
      console.log(`            (interfaz ${nombre})`);
    }
    if (lista.some((x) => x.tipo === "vpn")) {
      console.log("");
      console.log("  VPN activa: la direccion (VPN) solo sirve si el PC tambien");
      console.log("  esta dentro de esa VPN. Si no, usa la de la interfaz wlan.");
    }
  }
' "$PUERTO"

# Aviso: con algunas VPN, las respuestas a la red local salen por el tunel y
# los demas dispositivos no llegan a cargar la pagina.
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
          echo "  AVISO: la VPN desvia el trafico hacia $VECINO ($INTERFAZ)."
          echo "         Asi, otros dispositivos no podran entrar al conector."
          echo "         Excluye AntiGem de la VPN o desactiva la VPN."
          echo "         Detalle en README, seccion 6 (Con VPN)."
          echo ""
          ;;
      esac
    fi
  fi
fi

# Modo "modelos por la VPN del PC".
if [ -f "$DIR/proxy-modelos.json" ]; then
  PXY="$("$NODE" -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      console.log((c.activo ? "1" : "0") + " " + (c.pc || ""));
    } catch { console.log("0 "); }
  ' "$DIR/proxy-modelos.json" 2>/dev/null)"
  PACTIVO="$(echo "$PXY" | cut -d' ' -f1)"
  PPC="$(echo "$PXY" | cut -d' ' -f2)"
  if [ "$PACTIVO" = "1" ]; then
    echo "  Modelos:  por el proxy del PC ($PPC)"
    echo "            relay local 127.0.0.1:8898"
  else
    echo "  Modelos:  directos (proxy del PC desactivado)"
  fi
  echo ""
fi
echo "=============================================="
echo ""
