#!/usr/bin/env bash
# Desactiva el modo "modelos por la VPN del PC".
#
# Uso:
#   bash quitar-vpn-pc.sh            El relay sigue vivo, pero va directo.
#   bash quitar-vpn-pc.sh --todo     Ademas para el relay.
#
# El cambio es inmediato: el relay relee la configuracion. No hace falta
# reiniciar AntiGem. No modifica ~/.zprofile ni la conexion telefono<->PC.
#
# Si el OpenCode actual se inicio con HTTPS_PROXY apuntando al relay, dejalo
# vivo (sin --todo) hasta reiniciar AntiGem; si lo paras, ese proceso se queda
# sin salida a Internet.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/relay-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

TODO=0
for arg in "$@"; do
  case "$arg" in
    --todo|--relay) TODO=1 ;;
    -h|--help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Opcion desconocida: $arg"
      echo "Uso: bash quitar-vpn-pc.sh [--todo]"
      exit 1
      ;;
  esac
done

LINEA="=============================================="

echo "$LINEA"
echo "  Desactivar modelos por la VPN del PC"
echo "$LINEA"
echo ""

if [ -f "$CONFIG" ]; then
  "$NODE" -e '
    const fs = require("fs");
    try {
      const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      c.activo = false;
      delete c.autocorte;
      c.manual = { cuando: new Date().toISOString(), motivo: "desactivado a mano" };
      fs.writeFileSync(process.argv[1] + ".tmp", JSON.stringify(c, null, 2) + "\n");
      fs.renameSync(process.argv[1] + ".tmp", process.argv[1]);
    } catch {}
  ' "$CONFIG" || true
  echo "  Modo PC desactivado. El relay (si sigue vivo) va directo."
else
  echo "  No estaba configurado."
fi

if [ "$TODO" -eq 1 ]; then
  PARADOS=0
  for d in /proc/[0-9]*; do
    p="${d#/proc/}"
    [ "$p" = "$$" ] && continue
    [ -r "$d/cmdline" ] || continue
    args=()
    while IFS= read -r -d '' a; do args+=("$a"); done 2>/dev/null <"$d/cmdline" || continue
    [ "${#args[@]}" -ge 2 ] || continue
    case "$(basename "${args[0]}")" in node|nodejs) ;; *) continue ;; esac
    case "${args[1]}" in relay-modelos.mjs|"$DIR/relay-modelos.mjs") ;; *) continue ;; esac
    if [ "$(readlink "$d/cwd" 2>/dev/null || true)" = "$DIR" ]; then
      kill "$p" 2>/dev/null || true
      PARADOS=$((PARADOS + 1))
    fi
  done
  if [ "$PARADOS" -gt 0 ]; then
    echo "  Relay detenido ($PARADOS proceso/s)."
  else
    echo "  El relay no estaba corriendo."
  fi
  echo ""
  echo "  Si AntiGem sigue abierto y su OpenCode apuntaba al relay, reinicia"
  echo "  la app para que vuelva a salir directo."
else
  echo ""
  echo "  Los modelos vuelven a salir por la red del telefono."
  echo "  Para parar tambien el relay:"
  echo "    bash quitar-vpn-pc.sh --todo"
fi
echo ""
echo "  Diagnostico:  bash diagnostico.sh"
echo "$LINEA"
