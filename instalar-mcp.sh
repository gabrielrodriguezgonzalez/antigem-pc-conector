#!/usr/bin/env bash
# Registra el conector como servidor MCP de AntiGem (una sola vez).
#
# Con esto AntiGem arranca el conector y el relay solos al abrir la app, sin
# pasar por el terminal. Se puede repetir sin problema: actualiza la ruta si
# mueves la carpeta.
#
# Uso:
#   bash instalar-mcp.sh            instala (o actualiza) el registro
#   bash instalar-mcp.sh --quitar   lo quita
#   bash instalar-mcp.sh --estado   dice si esta registrado

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
BASE="${HOME:-/data/user/0/ai.antigem/files/home}/.antigem_bridge/opencode"
NOMBRE="antigem_pc_conector"

NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"
if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js." >&2
  exit 1
fi

if [ ! -d "$BASE" ]; then
  echo "No existe la carpeta de configuracion de AntiGem:" >&2
  echo "  $BASE" >&2
  echo "Abre AntiGem una vez y vuelve a intentarlo." >&2
  exit 1
fi

case "${1:-}" in
  --quitar) ACCION="quitar" ;;
  --estado) ACCION="estado" ;;
  "") ACCION="instalar" ;;
  *)
    echo "Uso: bash instalar-mcp.sh [--quitar|--estado]" >&2
    exit 2
    ;;
esac

"$NODE" - "$BASE" "$DIR" "$NOMBRE" "$ACCION" "$NODE" <<'JS'
const fs = require("fs");
const path = require("path");

const [base, dir, nombre, accion, node] = process.argv.slice(2);
const entrada = {
  type: "local",
  command: [node, path.join(dir, "mcp-conector.mjs")],
};

function leer(archivo) {
  try {
    return JSON.parse(fs.readFileSync(archivo, "utf8"));
  } catch {
    return null;
  }
}

function guardar(archivo, datos) {
  try {
    fs.copyFileSync(archivo, archivo + ".bak");
  } catch { }
  fs.writeFileSync(archivo, JSON.stringify(datos, null, 2) + "\n");
}

function tocar(archivo, dentroDeServers) {
  const datos = leer(archivo);
  if (!datos) return "sin archivo";
  if (dentroDeServers) {
    datos.mcp = datos.mcp || {};
    datos.mcp.servers = datos.mcp.servers || {};
    if (accion === "quitar") {
      if (!datos.mcp.servers[nombre]) return "ya estaba fuera";
      delete datos.mcp.servers[nombre];
    } else if (accion === "estado") {
      return datos.mcp.servers[nombre] ? "registrado" : "no registrado";
    } else {
      const actual = datos.mcp.servers[nombre];
      if (JSON.stringify(actual) === JSON.stringify(entrada)) return "ya estaba";
      datos.mcp.servers[nombre] = entrada;
    }
  } else {
    if (accion === "quitar") {
      if (!datos[nombre]) return "ya estaba fuera";
      delete datos[nombre];
    } else if (accion === "estado") {
      return datos[nombre] ? "registrado" : "no registrado";
    } else {
      const actual = datos[nombre];
      if (JSON.stringify(actual) === JSON.stringify(entrada)) return "ya estaba";
      datos[nombre] = entrada;
    }
  }
  guardar(archivo, datos);
  return accion === "estado" ? "registrado" : "ok";
}

const lista = path.join(base, "mcp_servers.json");
const opencode = path.join(base, "opencode.json");

const r1 = tocar(lista, false);
const r2 = tocar(opencode, true);

console.log("  mcp_servers.json: " + r1);
console.log("  opencode.json:    " + r2);
JS

echo ""
case "$ACCION" in
  estado)
    echo "Consulta hecha. Si dice 'registrado', AntiGem arrancara el conector solo."
    ;;
  quitar)
    echo "Registro MCP quitado. Reinicia AntiGem para que desaparezca de la lista."
    ;;
  *)
    echo "Listo. Cierra AntiGem del todo y vuelve a abrirlo una vez."
    echo "A partir de ahi el conector se inicia solo (servidor MCP $NOMBRE)."
    ;;
esac
