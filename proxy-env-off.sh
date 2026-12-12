# Revierte el proxy de modelos en ESTA sesion/terminal.
#
# USO:
#   source "/storage/emulated/0/Download/proyecto/proxy-env-off.sh"
#
# NO modifica ~/.zprofile. Solo limpia las variables de esta sesion.

unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy ALL_PROXY all_proxy
export NO_PROXY="127.0.0.1,localhost,::1"
export no_proxy="127.0.0.1,localhost,::1"

echo "[proxy] DESACTIVADO en esta sesion. Las peticiones vuelven a salir directo."
