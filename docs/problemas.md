# Seguridad y solucion de problemas

Que protege el conector y como salir de los fallos mas comunes.

## Seguridad

- La clave protege el acceso. Cualquiera que la tenga y esté en tu Wi-Fi puede
  controlar OpenCode.
- **No abras el puerto al internet** ni hagas redirección de puertos en el
  router. Es solo para tu red local.
- El tráfico va por **HTTP** dentro de tu Wi-Fi (no HTTPS). No lo uses en una
  Wi-Fi pública o compartida con desconocidos.
- El túnel del PC escucha **solo en `127.0.0.1`**: no se puede alcanzar desde
  fuera del PC. Reenvía al teléfono; no guarda nada.
- El **proxy VPN** del PC escucha solo en `127.0.0.1` y en la IP de tu red
  local (no en todas las interfaces). Si lo usas en una Wi-Fi compartida,
  ponle clave con `Iniciar-Proxy-VPN.bat -Clave auto`; sin clave muestra un
  aviso en rojo.
- El proxy limita a **200 conexiones** simultáneas y **15 s** para enviar la
  cabecera, y bloquea una IP **60 s** tras **8 claves incorrectas**. La clave
  automática se genera con el RNG criptográfico de Windows (20 caracteres).
- `-Hosts` permite limitar el proxy a los dominios de las APIs de modelos.
- `/__proxyinfo` no revela la IP de salida a cualquiera de la Wi-Fi: desde la
  LAN pide la clave.
- El repositorio de GitHub es **público** por diseño. No subas secretos: usa
  `.env` y asegúrate de que está en `.gitignore`.
- Para cambiar la clave: edita `config.json`, pon otra en `"clave"`, y reinicia
  con `bash detener.sh && bash iniciar.sh`. Se cierran las sesiones del PC.
- Para cambiar el puerto: edita `"puerto"` en `config.json`, reinicia, y
  actualiza `pc-windows/puerto.txt` (o vuelve a abrir el lanzador con
  `-Ip IP:PUERTO`).
- Para cerrar la sesión del PC: abre `http://IP:4096/__logout`.

---

## Solución de problemas

### “No se pudo conectar con el teléfono”

- Comprueba que el PC y el teléfono están en la **misma Wi-Fi** (no en una red
  de invitados).
- El router puede tener **aislamiento de clientes** (“AP isolation”).
  Desactívalo.
- AntiGem debe seguir abierto y el conector iniciado (`bash estado.sh`).
- Comprueba la IP actual con `bash estado.sh`; si cambió, actualízala.

### El auto-descubrimiento no encuentra el teléfono

- Abre **`Descubrir-PC.bat`** para ver si aparece; si aparece, conecta con
  `Conectar-PC.bat -Ip IP-ENCONTRADA`.
- El escaneo rápido mira el gateway y los rangos `.2-.40` y `.200-.254`. Si tu
  router reparte IPs fuera de esos rangos, escribe la IP a mano.
- En una red grande o con muchos dispositivos, el escaneo puede tardar; el
  lanzador sigue funcionando si escribes la IP directamente.
- Si hay **VPN**, mira la guía [VPN y modelos](vpn.md): el teléfono y el PC
  deben poder verse (misma Wi-Fi o misma VPN), y la VPN del PC no debe
  bloquear la red local.
- Si hay **VPN en el teléfono**, comprueba que no esté desviando las respuestas
  a la red local: `bash estado.sh` lo avisa, y la guía [VPN y modelos](vpn.md)
  explica cómo excluir AntiGem de la VPN.
- El firewall del PC normalmente no molesta (el PC solo hace conexiones
  salientes). Si hace falta, permite Chrome/Edge y PowerShell en redes
  privadas.

### La pestaña PC dice que el navegador no permite elegir carpetas

- Usa **Chrome o Edge** actualizado.
- Abre la página con **`Conectar-PC.bat`**, no escribiendo `http://IP:4096` a
  mano. La API de carpetas solo funciona en `127.0.0.1`/`localhost` o HTTPS.
- Si el túnel no arrancó, mira la ventana del lanzador: prueba con otro puerto y
  comprueba que `Tunel-PC.ps1` está junto a `Conectar-PC.ps1`.

### “OpenCode no esta disponible”

Abre **OpenCode dentro de AntiGem** y deja la app abierta. El conector detecta
el servidor solo cuando está corriendo. Luego recarga la página.

### “La clave no es correcta”

Mira la clave con `bash estado.sh` o en `config.json`. No distingue
mayúsculas/minúsculas: se guarda en mayúsculas.

### El agente responde “This model is not available in your country”

El modelo elegido no funciona desde el país de la **IP del teléfono** (no
importa la VPN del dispositivo que abre la página). Para comprobarlo:
`bash probar-modelo.sh`. Arreglo: enciende la VPN del teléfono y deja la red
local fuera de ella, como explica la guía [VPN y modelos](vpn.md); o, si
prefieres el teléfono sin VPN, activa **Modelos por la VPN del PC** (misma
guía). También
puedes abrir el selector de modelo de la barra superior y elegir **Big Pickle**
(o otro que te funcione); ese modelo se recuerda para las próximas sesiones del
proyecto. Si quieres cambiar el modelo con el que empiezan todas las sesiones
nuevas, edita `"modelo"` en `config.json` (formato `proveedor/modelo`) y
reinicia el conector.

### El repositorio no se crea

- Comprueba en el teléfono que `gh auth status` funciona. Si no, ejecuta
  `gh auth login`.
- Si el nombre está ocupado, el conector prueba `<nombre>-2`, `<nombre>-3`,
  etc., sin cambiar el nombre base.
- Si ya había un `.git` con otro remoto, se respeta ese remoto en vez de crear
  otro repositorio.
- Si la carpeta ya tenía commits locales (por un intento anterior), pulsa otra
  vez **Crear repositorio público**: ahora reutiliza ese commit y solo crea y
  sube el repositorio que falte.

### La página carga pero no responde

- Recarga con **Ctrl + F5**.
- Comprueba que el teléfono no se haya quedado sin Wi-Fi o con otra IP.
- Reinicia el conector en el teléfono.

### La carpeta del PC no muestra los cambios

- Mantén la pestaña de AntiGem abierta: la sincronización vive en el navegador.
- Si Chrome pide **Reconectar carpeta**, púlsalo para renovar el permiso.
- Los archivos de más de 8 MB no se sincronizan; usa el botón **Descargar** o
  el repositorio.

### “El puerto 4096 ya esta ocupado”

El lanzador prueba automáticamente los puertos 4096 a 4110 y usa el primero
libre. Si todos están ocupados, cierra el programa que los usa y reintenta.

### Windows bloquea el archivo .bat

Es normal en archivos descargados. Pulsa **Más información → Ejecutar de todas
formas**, o abre `Conectar-PC.ps1` con el botón derecho → **Ejecutar con
PowerShell**.
