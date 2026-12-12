#!/usr/bin/env bash
# Kill switch del conector.
#
# Uso:
#   bash kill-switch.sh              Corta el conector y deja los modelos en
#                                    directo. El relay sigue vivo para que el
#                                    telefono NO se quede sin Internet.
#   bash kill-switch.sh --directo    Solo pasa los modelos a directo; no para
#                                    el conector (util si solo falla el PC).
#   bash kill-switch.sh --relay      Ademas para el relay. Solo si vas a
#                                    reiniciar AntiGem: el agente actual tiene
#                                    HTTP(S)_PROXY apuntando a el y se queda
#                                    sin red hasta que reinicies.
#
# Que hace, en orden:
#   1. desactiva el modo "modelos por la VPN del PC" (el relay sale directo);
#   2. quita el bloque de proxy de ~/.zprofile (los terminales nuevos no
#      dependen del relay);
#   3. arranca el relay en modo directo si no estaba escuchando;
#   4. para el conector del telefono (salvo --directo).

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/proxy-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

PARAR_CONECTOR=1
PARAR_RELAY=0
for arg in "$@"; do
  case "$arg" in
    --directo | --solo-directo) PARAR_CONECTOR=0 ;;
    --relay) PARAR_RELAY=1 ;;
    -h | --help)
      sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Opcion desconocida: $arg"
      echo "Uso: bash kill-switch.sh [--directo] [--relay]"
      exit 1
      ;;
  esac
done

LINEA="=============================================="

if [ ! -x "$NODE" ]; then
  echo "No se encontro Node.js. Abre el terminal de AntiGem y vuelve a intentarlo."
  exit 1
fi

echo "$LINEA"
echo "  AntiGem - Kill switch del conector"
echo "$LINEA"
echo ""

# 1. El relay deja de depender del PC.
"$NODE" -e '
  const fs = require("fs");
  const ruta = process.argv[1];
  let c = {};
  try { c = JSON.parse(fs.readFileSync(ruta, "utf8")); } catch {}
  c.activo = false;
  c.autocorte = { cuando: new Date().toISOString(), motivo: "kill-switch manual" };
  fs.writeFileSync(ruta + ".tmp", JSON.stringify(c, null, 2) + "\n");
  fs.renameSync(ruta + ".tmp", ruta);
' "$CONFIG" || true
echo "  1. Modelos en directo (modo PC desactivado)."

# 2. Quitar el proxy del perfil para que un terminal nuevo no dependa del relay.
PERFIL="$HOME/.zprofile"
if [ -f "$PERFIL" ] && grep -qF "# >>> AntiGem proxy de modelos >>>" "$PERFIL"; then
  "$NODE" -e '
    const fs = require("fs");
    const ruta = process.argv[1];
    const ini = "# >>> AntiGem proxy de modelos >>>";
    const fin = "# <<< AntiGem proxy de modelos <<<";
    let texto = fs.readFileSync(ruta, "utf8");
    const i = texto.indexOf(ini);
    const j = texto.indexOf(fin);
    if (i >= 0 && j > i) {
      texto = (texto.slice(0, i) + texto.slice(j + fin.length)).replace(/^\s*\n/, "");
      fs.writeFileSync(ruta, texto);
    }
  ' "$PERFIL" || true
  echo "  2. Proxy quitado de ~/.zprofile."
else
  echo "  2. ~/.zprofile ya estaba limpio."
fi

# 3. El relay tiene que seguir escuchando: el AntiGem abierto apunta a el.
if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8898/__estado" >/dev/null 2>&1; then
  echo "  3. Relay local ya estaba activo (directo)."
else
  setsid nohup "$NODE" "$DIR/proxy-modelos.mjs" >>"$DIR/proxy-modelos.log" 2>&1 </dev/null &
  for _ in $(seq 1 20); do
    if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8898/__estado" >/dev/null 2>&1; then break; fi
    sleep 0.2
  done
  if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8898/__estado" >/dev/null 2>&1; then
    echo "  3. Relay arrancado en modo directo."
  else
    echo "  3. AVISO: el relay no arranco. Mira proxy-modelos.log."
  fi
fi

# 4. Cortar el conector (la ventana del PC y el puerto 4096).
if [ "$PARAR_CONECTOR" -eq 1 ]; then
  if bash "$DIR/detener.sh" >/dev/null 2>&1; then
    echo "  4. Conector detenido (el telefono sigue con Internet por el relay)."
  else
    echo "  4. El conector ya estaba detenido."
  fi
else
  echo "  4. Conector sin tocar (--directo)."
fi

# 5. Opcional: parar tambien el relay.
if [ "$PARAR_RELAY" -eq 1 ]; then
  for d in /proc/[0-9]*; do
    p="${d#/proc/}"
    [ "$p" = "$$" ] && continue
    [ -r "$d/cmdline" ] || continue
    args=()
    while IFS= read -r -d '' a; do args+=("$a"); done 2>/dev/null <"$d/cmdline" || continue
    [ "${#args[@]}" -ge 2 ] || continue
    case "$(basename "${args[0]}")" in node | nodejs) ;; *) continue ;; esac
    case "${args[1]}" in proxy-modelos.mjs | "$DIR/proxy-modelos.mjs") ;; *) continue ;; esac
    if [ "$(readlink "$d/cwd" 2>/dev/null || true)" = "$DIR" ]; then
      kill "$p" 2>/dev/null || true
    fi
  done
  echo "  5. Relay detenido. Cierra AntiGem del todo y vuelve a abrirlo: el"
  echo "     agente actual aun apunta al relay y no tiene salida."
else
  echo ""
  echo "  El relay queda vivo en modo directo: las peticiones del agente"
  echo "  actual siguen funcionando y ya no pasan por el PC."
fi

echo ""
echo "  Revisa el resultado con:  bash diagnostico.sh"
echo "  Para volver a arrancar el conector:  bash iniciar.sh"
echo "$LINEA"
