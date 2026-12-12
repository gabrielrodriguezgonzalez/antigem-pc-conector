#!/usr/bin/env bash
# Pide una respuesta minima al modelo y dice si funciona.
# Sirve para comprobar la georrestriccion: sin VPN en el telefono el
# proveedor responde 403 "This model is not available in your country".
# Uso: bash probar-modelo.sh

set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/config.json"

NODE="$(command -v node 2>/dev/null || true)"
[ -n "$NODE" ] || NODE="/data/user/0/ai.antigem/files/usr/bin/node"

leer_campo() {
  "$NODE" -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      console.log(c[process.argv[2]] ?? "");
    } catch { console.log(""); }
  ' "$CONFIG" "$1" 2>/dev/null
}

PUERTO="$(leer_campo puerto)"
[ -n "$PUERTO" ] || PUERTO=4096
CLAVE="$(leer_campo clave)"
MODELO="$(leer_campo modelo)"
CARPETA="$(leer_campo carpetas)"
# La primera carpeta de la lista, como texto plano.
PRIMERA="$("$NODE" -e '
  try {
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log((c.carpetas || [])[0] || "");
  } catch { console.log(""); }
' "$CONFIG" 2>/dev/null)"

BASE="http://127.0.0.1:$PUERTO"
TMP="${TMPDIR:-/data/user/0/ai.antigem/files/usr/tmp/opencode}"
mkdir -p "$TMP" 2>/dev/null || true
COOKIE="$TMP/modelo-cookie.txt"
rm -f "$COOKIE"

LINEA="=============================================="
echo "$LINEA"
echo "  Prueba de modelos"
echo "$LINEA"
echo ""
echo "  Servidor: $BASE"
echo "  Modelo:   ${MODELO:-el de la sesion}"

# 1. El conector responde?
if ! curl -s --noproxy '*' -m 4 -o /dev/null "$BASE/__health"; then
  echo ""
  echo "  El conector no responde. Arrancalo con: bash iniciar.sh"
  echo "$LINEA"
  exit 1
fi

# 2. Entrar y crear una sesion de prueba.
DESTINO="$(printf '%s' "$PRIMERA" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(encodeURIComponent(d)))')"
curl -s --noproxy '*' -m 6 -c "$COOKIE" -d "clave=$CLAVE&destino=$DESTINO" "$BASE/__login" -o /dev/null

SESION="$("$NODE" -e 'process.stdout.write("")')"
RESPUESTA="$(curl -s --noproxy '*' -m 20 -b "$COOKIE" -H 'content-type: application/json' \
  -d '{"title":"prueba-modelo-cli"}' "$BASE/api/session" 2>/dev/null)"
SESION="$(printf '%s' "$RESPUESTA" | "$NODE" -e '
  let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
    try { console.log(JSON.parse(d).data.id || ""); } catch { console.log(""); }
  });')"

if [ -z "$SESION" ]; then
  echo ""
  echo "  No se pudo crear la sesion de prueba."
  echo "  Respuesta: $(printf '%s' "$RESPUESTA" | head -c 200)"
  rm -f "$COOKIE"
  echo "$LINEA"
  exit 1
fi

echo "  Sesion:   $SESION"
echo ""
echo "  Enviando \"Responde solo: OK\"..."

curl -s --noproxy '*' -m 120 -b "$COOKIE" -H 'content-type: application/json' \
  -d '{"text":"Responde solo: OK"}' \
  "$BASE/api/session/$SESION/prompt" -o /dev/null 2>/dev/null

# 3. Esperar la respuesta del modelo.
TEXTO=""
ERROR=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  sleep 2
  DATOS="$(curl -s --noproxy '*' -m 10 -b "$COOKIE" "$BASE/api/session/$SESION/message?limit=10&order=asc" 2>/dev/null)"
  ANALISIS="$(printf '%s' "$DATOS" | "$NODE" -e '
    let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
      try {
        const j = JSON.parse(d);
        let texto = "";
        let error = "";
        for (const m of j.data || []) {
          if (m.type === "assistant" && Array.isArray(m.content)) {
            for (const p of m.content) {
              if (p.type === "text" && p.text) texto += p.text;
            }
          }
          if (m.error && m.error.message) error = m.error.message;
        }
        console.log(JSON.stringify({ texto, error }));
      } catch { console.log(JSON.stringify({ texto: "", error: "" })); }
    });')"
  TEXTO="$(printf '%s' "$ANALISIS" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).texto||"")}catch{}})')"
  ERROR="$(printf '%s' "$ANALISIS" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).error||"")}catch{}})')"
  [ -n "$TEXTO" ] && break
  [ -n "$ERROR" ] && break
done

# Limpiar la sesion de prueba.
curl -s --noproxy '*' -m 8 -b "$COOKIE" -X DELETE "$BASE/api/session/$SESION" -o /dev/null 2>/dev/null
rm -f "$COOKIE"

echo ""
if [ -n "$TEXTO" ]; then
  echo "  Respuesta del modelo: $(printf '%s' "$TEXTO" | tr '\n' ' ' | head -c 200)"
  echo ""
  echo "  RESULTADO: el modelo FUNCIONA."
  echo "$LINEA"
  exit 0
fi

if [ -n "$ERROR" ]; then
  echo "  El modelo respondio con error:"
  echo "    $ERROR"
  echo ""
  echo "  RESULTADO: el modelo NO funciona."
  if printf '%s' "$ERROR" | grep -qi "not available in your country"; then
    echo ""
    echo "  Es la restriccion por pais: el proveedor mira la IP con la que sale"
    echo "  OpenCode. Hay dos arreglos:"
    echo ""
    echo "  1) VPN en el telefono, con la red local fuera de ella"
    echo "     (Ajustes -> Avanzado -> Opciones de bajo nivel:"
    echo "     \"Incluir puerta de enlace Wi-Fi en rutas VPN\" desactivado)."
    echo ""
    echo "  2) Modelos por la VPN del PC (telefono sin VPN):"
    echo "       bash usar-proxy.sh IP-DEL-PC 8888"
    echo "     y reinicia AntiGem una vez. Comprueba con: bash probar-proxy.sh"
  fi
  echo "$LINEA"
  exit 2
fi

echo "  RESULTADO: sin respuesta del modelo (tiempo agotado)."
echo "  Mira el chat en la interfaz para ver el detalle."
echo "$LINEA"
exit 3
