#!/usr/bin/env bash
# Muestra el estado del conector: proceso, puerto, clave, salud e IPs.
#
#   bash estado.sh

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
    } catch {}
  ' "$CONFIG" "$1" 2>/dev/null
}

PUERTO="$(leer_campo puerto)"
[ -n "$PUERTO" ] || PUERTO=4096
CLAVE="$(leer_campo clave)"

# Salud: si el puerto responde, el conector esta activo aunque no tengamos PID.
SALUD=""
if command -v curl >/dev/null 2>&1; then
  SALUD="$(curl -s -m 2 "http://127.0.0.1:$PUERTO/__health" 2>/dev/null || true)"
fi

PID=""
if [ -f "$PIDFILE" ]; then
  PID="$(cat "$PIDFILE" 2>/dev/null || true)"
fi
PID_VIVO=0
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
  PID_VIVO=1
fi

if [ "$PID_VIVO" -eq 0 ] && ! printf '%s' "$SALUD" | grep -q '"conector":true'; then
  echo "Estado: DETENIDO"
  [ -f "$PIDFILE" ] && rm -f "$PIDFILE"
  echo "Inicia con: bash \"$DIR/iniciar.sh\""
  exit 0
fi

echo ""
echo "=============================================="
echo "  AntiGem PC Connector - ESTADO"
echo "=============================================="
if [ "$PID_VIVO" -eq 1 ]; then
  echo "  Proceso:  activo (PID $PID)"
elif printf '%s' "$SALUD" | grep -q '"conector":true'; then
  echo "  Proceso:  activo (arrancado por otro proceso)"
else
  echo "  Proceso:  sin respuesta"
fi
echo "  Puerto:   $PUERTO"
echo "  Clave:    $CLAVE"
if [ -n "$SALUD" ]; then
  echo "  Salud:    $SALUD"
else
  echo "  Salud:    sin respuesta"
fi
echo ""

"$NODE" -e '
  const salud = process.argv[1];
  const puerto = process.argv[2];
  let lista = [];
  try {
    const datos = JSON.parse(salud);
    lista = (datos.ips || []).filter((x) => x.tipo === "red");
    if (lista.length === 0) lista = datos.ips || [];
  } catch {
    const os = require("os");
    for (const [nombre, ifaces] of Object.entries(os.networkInterfaces())) {
      for (const i of ifaces || []) {
        if (i.family === "IPv4" && !i.internal) lista.push({ nombre, ip: i.address, tipo: "red" });
      }
    }
  }
  if (lista.length === 0) {
    console.log("  No hay Wi-Fi activa. Conecta el telefono a la red del PC.");
  } else {
    for (const { nombre, ip, tipo } of lista) {
      const etiqueta = tipo === "vpn" ? "VPN" : nombre;
      console.log(`  PC:       http://${ip}:${puerto}   (${etiqueta})`);
    }
    console.log(`  Panel:    http://${lista[0].ip}:${puerto}/__panel`);
  }
' "$SALUD" "$PUERTO"
echo "=============================================="
echo ""
