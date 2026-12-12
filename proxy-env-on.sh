# Activa el proxy de modelos SOLO en esta sesion/terminal (reversible).
#
# USO (importante, con source para que afecte a esta sesion):
#   source "/storage/emulated/0/Download/proyecto/proxy-env-on.sh"
#
# NO modifica ~/.zprofile ni nada global. Para revertir:
#   source "/storage/emulated/0/Download/proyecto/proxy-env-off.sh"

export HTTPS_PROXY="http://127.0.0.1:8899"
export HTTP_PROXY="http://127.0.0.1:8899"
export https_proxy="http://127.0.0.1:8899"
export http_proxy="http://127.0.0.1:8899"
export NO_PROXY="127.0.0.1,localhost,::1"
export no_proxy="127.0.0.1,localhost,::1"

_DIR_PROXY="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)"
echo "[proxy] ACTIVADO solo en esta sesion -> http://127.0.0.1:8899 (PC)."
if [ -n "$_DIR_PROXY" ]; then
  echo "[proxy] Para revertir: source \"$_DIR_PROXY/proxy-env-off.sh\" (o cierra esta terminal)"
fi
unset _DIR_PROXY
