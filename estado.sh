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
    c=$(tr '\0' ' ' < "$d/cmdline" 2>/dev/null || true)
    case "$c" in
      *server.mjs*)
        if [ "$(readlink "$d/cwd" 2>/dev/null || true)" = "$DIR" ]; then
          PID="$p"
          break
        fi
        ;;
    esac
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
    if (/^(dummy|p2p|ip6tnl|lo)/i.test(nombre)) continue;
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
echo "=============================================="
echo ""
