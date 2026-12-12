#!/usr/bin/env bash
# Detiene el AntiGem PC Connector.
# Uso: bash detener.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/pc-conector.pid"

# Marca de parada manual: el vigilante MCP no lo reinicia hasta un inicio explicito.
: >"$DIR/.detenido-manual"

if [ ! -f "$PIDFILE" ]; then
  echo "El conector no esta corriendo."
  exit 0
fi

PID="$(cat "$PIDFILE" 2>/dev/null || true)"
if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
  echo "El conector ya estaba detenido."
  rm -f "$PIDFILE"
  exit 0
fi

# Marca de parada manual: el vigilante MCP no lo reinicia hasta un inicio explicito.
: >"$DIR/.detenido-manual"

# El vigilante cierra el servidor al recibir la senal.
kill "$PID" 2>/dev/null || true
i=0
while [ "$i" -lt 30 ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  i=$((i + 1))
  sleep 0.1
done

if kill -0 "$PID" 2>/dev/null; then
  kill -9 "$PID" 2>/dev/null || true
fi

# Por si quedo un servidor suelto de una version anterior. El relay NO se
# toca: el perfil puede estar apuntando a el y cerrarlo dejaria al agente sin
# Internet (ver vigilar.sh y kill-switch.sh).
for d in /proc/[0-9]*; do
  p="${d#/proc/}"
  [ "$p" = "$$" ] && continue
  args=()
  while IFS= read -r -d '' a; do args+=("$a"); done 2>/dev/null <"$d/cmdline" || continue
  [ "${#args[@]}" -ge 2 ] || continue
  case "$(basename "${args[0]}")" in node | nodejs) ;; *) continue ;; esac
  case "${args[1]}" in server.mjs | "$DIR/server.mjs") ;; *) continue ;; esac
  if [ "$(readlink "$d/cwd" 2>/dev/null || true)" = "$DIR" ]; then
    kill "$p" 2>/dev/null || true
  fi
done

rm -f "$PIDFILE"
echo "Conector detenido."
if [ -f "$HOME/.zprofile" ] && grep -qF "# >>> AntiGem proxy de modelos >>>" "$HOME/.zprofile" 2>/dev/null; then
  echo "El relay de modelos sigue vivo (modo directo si el PC no esta) para no"
  echo "dejar al agente sin Internet. Para quitarlo: bash quitar-proxy.sh --todo"
  echo "y reinicia AntiGem. Para cortar todo de golpe: bash kill-switch.sh --relay"
fi
