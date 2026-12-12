#!/usr/bin/env bash
# Arranque automatico del conector al abrir AntiGem.
#
# Anade un bloque a ~/.zprofile: AntiGem lanza un shell de inicio al abrirse,
# asi que el conector queda levantado sin tocar el terminal.
#
# Uso:
#   bash autoarranque.sh            instala (o actualiza) el arranque
#   bash autoarranque.sh --quitar   lo quita
#   bash autoarranque.sh --estado   dice si esta puesto

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PERFIL="$HOME/.zprofile"
INICIO="# >>> AntiGem conector >>>"
FIN="# <<< AntiGem conector <<<"

NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

PUERTO="$("$NODE" -e '
  try {
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log(c.puerto || 4096);
  } catch { console.log(4096); }
' "$DIR/config.json" 2>/dev/null)"
[ -n "$PUERTO" ] || PUERTO=4096

quitar() {
  [ -f "$PERFIL" ] || return 0
  awk -v ini="$INICIO" -v fin="$FIN" '
    $0 == ini { dentro = 1; next }
    $0 == fin { dentro = 0; next }
    !dentro { print }
  ' "$PERFIL" >"$PERFIL.nuevo" && mv "$PERFIL.nuevo" "$PERFIL"
}

puesto() {
  [ -f "$PERFIL" ] && grep -qF "$INICIO" "$PERFIL"
}

case "${1:-}" in
  --quitar)
    quitar
    echo "Arranque automatico quitado de $PERFIL"
    exit 0
    ;;
  --estado)
    if puesto; then echo "Arranque automatico: SI ($PERFIL)"; else echo "Arranque automatico: NO"; fi
    exit 0
    ;;
  "" )
    ;;
  *)
    echo "Uso: bash autoarranque.sh [--quitar|--estado]" >&2
    exit 2
    ;;
esac

quitar

{
  echo ""
  echo "$INICIO"
  echo "# Arranca el conector del telefono al abrir AntiGem, sin terminal."
  echo "if ! curl -s --noproxy '*' -m 1 \"http://127.0.0.1:$PUERTO/__health\" >/dev/null 2>&1; then"
  echo "  ( setsid nohup bash \"$DIR/iniciar.sh\" >>\"$DIR/pc-conector.log\" 2>&1 </dev/null & )"
  echo "fi"
  echo "$FIN"
} >>"$PERFIL"

echo ""
echo "Listo. Arranque automatico instalado en:"
echo "  $PERFIL"
echo ""
echo "  Puerto del conector: $PUERTO"
echo "  Se ejecuta: bash iniciar.sh  (si aun no esta corriendo)"
echo ""
echo "Comprueba con: bash iniciar.sh    (debe decir que ya esta corriendo)"
echo "Para quitarlo: bash autoarranque.sh --quitar"
