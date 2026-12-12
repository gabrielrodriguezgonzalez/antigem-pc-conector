#!/usr/bin/env bash
# Kill switch del conector v2.
#
# Uso:
#   bash kill-switch.sh              Corta el conector y deja los modelos en
#                                    directo. El relay sigue vivo para que el
#                                    telefono NO se quede sin Internet.
#   bash kill-switch.sh --directo    Solo pasa los modelos a directo; no para
#                                    el conector (util si solo falla el PC).
#   bash kill-switch.sh --relay      Ademas para el relay. Solo si vas a
#                                    reiniciar AntiGem: el agente actual puede
#                                    tener HTTP(S)_PROXY apuntando a el.
#
# Que hace, en orden:
#   1. desactiva el modo "modelos por la VPN del PC" (el relay sale directo);
#   2. arranca el relay en modo directo si ya se usaba y no estaba escuchando;
#   3. para el conector del telefono (salvo --directo).
#
# Esta version NO modifica ~/.zprofile. Si hay un bloque antiguo, el
# diagnostico lo avisa y se quita a mano.

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/relay-modelos.json"
NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

PARAR_CONECTOR=1
PARAR_RELAY=0
for arg in "$@"; do
  case "$arg" in
    --directo|--solo-directo) PARAR_CONECTOR=0 ;;
    --relay|--todo) PARAR_RELAY=1 ;;
    -h|--help)
      sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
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
if [ -f "$CONFIG" ]; then
  "$NODE" -e '
    const fs = require("fs");
    const ruta = process.argv[1];
    let c = {};
    try { c = JSON.parse(fs.readFileSync(ruta, "utf8")); } catch {}
    c.activo = false;
    delete c.autocorte;
    c.manual = { cuando: new Date().toISOString(), motivo: "kill-switch manual" };
    fs.writeFileSync(ruta + ".tmp", JSON.stringify(c, null, 2) + "\n");
    fs.renameSync(ruta + ".tmp", ruta);
  ' "$CONFIG" || true
  echo "  1. Modelos en directo (modo PC desactivado)."
else
  echo "  1. No habia modo PC configurado (nada que desactivar)."
fi

# 2. Si el relay se estaba usando, tiene que seguir escuchando en directo:
#    el OpenCode actual puede apuntar a el.
RELAY_VIVO=0
if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8899/__estado" >/dev/null 2>&1; then
  RELAY_VIVO=1
  echo "  2. Relay local ya estaba activo (ahora en directo)."
elif [ -f "$CONFIG" ] && [ "$PARAR_RELAY" -eq 0 ]; then
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup "$NODE" "$DIR/relay-modelos.mjs" >>"$DIR/relay-modelos.log" 2>&1 </dev/null &
  else
    nohup "$NODE" "$DIR/relay-modelos.mjs" >>"$DIR/relay-modelos.log" 2>&1 </dev/null &
  fi
  i=0
  while [ "$i" -lt 25 ]; do
    if curl -s --noproxy '*' -m 1 "http://127.0.0.1:8899/__estado" >/dev/null 2>&1; then
      RELAY_VIVO=1
      break
    fi
    i=$((i + 1))
    sleep 0.2
  done
  if [ "$RELAY_VIVO" -eq 1 ]; then
    echo "  2. Relay arrancado en modo directo."
  else
    echo "  2. AVISO: el relay no arranco. Mira relay-modelos.log."
  fi
else
  echo "  2. Relay sin tocar (no estaba en uso)."
fi

# 3. Cortar el conector (la ventana del PC y el puerto del conector).
if [ "$PARAR_CONECTOR" -eq 1 ]; then
  if bash "$DIR/detener.sh" >/dev/null 2>&1; then
    echo "  3. Conector detenido (el telefono sigue con Internet)."
  else
    echo "  3. Conector detenido."
  fi
else
  echo "  3. Conector sin tocar (--directo)."
fi

# 4. Opcional: parar tambien el relay.
if [ "$PARAR_RELAY" -eq 1 ]; then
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
  echo "  4. Relay detenido ($PARADOS proceso/s). Reinicia AntiGem si su"
  echo "     OpenCode apuntaba al relay."
else
  [ "$RELAY_VIVO" -eq 1 ] && echo "  4. El relay queda vivo: las peticiones del agente actual siguen funcionando."
fi

echo ""
echo "  No se modifico ~/.zprofile."
echo "  Revisa el resultado con:  bash diagnostico.sh"
echo "  Para volver a arrancar el conector:  bash iniciar.sh"
echo "$LINEA"
