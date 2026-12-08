#!/usr/bin/env bash
# Desactiva el modo "modelos por la VPN del PC".
#
# Uso:
#   bash quitar-proxy.sh            Desactiva ya (el relay va directo).
#   bash quitar-proxy.sh --todo     Ademas quita la variable y para el relay.
#
# Con --todo hay que reiniciar AntiGem para que el agente deje de usar el
# relay. Sin --todo, el cambio es inmediato y no hay que reiniciar nada.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/proxy-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

TODO=0
[ "${1:-}" = "--todo" ] && TODO=1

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
      fs.writeFileSync(process.argv[1], JSON.stringify(c, null, 2) + "\n");
    } catch {}
  ' "$CONFIG" || true
  echo "  Modo proxy desactivado. El agente sale directo."
else
  echo "  No estaba configurado."
fi

if [ "$TODO" -eq 1 ]; then
  PERFIL="$HOME/.zprofile"
  if grep -qF "# >>> AntiGem proxy de modelos >>>" "$PERFIL" 2>/dev/null; then
    "$NODE" -e '
      const fs = require("fs");
      const ruta = process.argv[1];
      const ini = "# >>> AntiGem proxy de modelos >>>";
      const fin = "# <<< AntiGem proxy de modelos <<<";
      let texto = fs.readFileSync(ruta, "utf8");
      const i = texto.indexOf(ini);
      const j = texto.indexOf(fin);
      if (i >= 0 && j > i) {
        texto = texto.slice(0, i) + texto.slice(j + fin.length).replace(/^\s*\n/, "");
        fs.writeFileSync(ruta, texto);
      }
    ' "$PERFIL" || true
    echo "  Variable HTTPS_PROXY quitada de ~/.zprofile"
  fi

  echo ""
  echo "  Reinicia AntiGem para que el agente deje de usar el relay."
  echo "  Mientras tanto todo funciona: el relay sale directo."
  echo "  El conector y el relay pueden seguir arrancados."
else
  echo ""
  echo "  Los modelos vuelven a salir por la red del telefono."
  echo "  Para quitarlo del todo (y parar el relay):"
  echo "    bash quitar-proxy.sh --todo"
fi
echo "$LINEA"
