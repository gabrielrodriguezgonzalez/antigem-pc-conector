# AntiGem PC Connector

Controla **OpenCode**, que corre dentro de **AntiGem en tu teléfono**, desde el
navegador de tu **PC con Windows**, usando la misma Wi-Fi.

Sin VS Code. Sin SSH. Sin instalar OpenCode en el PC. Solo el navegador.

[Repositorio en GitHub](https://github.com/Yandrox/antigem-pc-conector) · Licencia MIT

```
PC (Chrome / Edge)  --- Wi-Fi --->  Teléfono: conector (puerto 4096)  --->  OpenCode de AntiGem
```

El conector encuentra solo el servidor de OpenCode que ya está corriendo, pide
una clave antes de dejar entrar y reenvía todo (incluido el streaming). Las
sesiones son las mismas que ves en el teléfono.

---

## Requisitos

- Teléfono Android con **AntiGem** y **OpenCode** funcionando.
- PC con **Windows 10 u 11** y Chrome o Edge.
- Teléfono y PC en la **misma Wi-Fi**.
- **AntiGem abierto** en el teléfono mientras uses el PC.
- No hace falta internet: todo va por tu red local.

---

## 1. Iniciar en el teléfono

Abre el terminal de AntiGem, entra en la carpeta del conector y ejecuta
(si la guardaste en otro sitio, usa esa ruta):

```bash
cd /storage/emulated/0/Download/antigem-pc-conector
bash iniciar.sh
```

La primera vez se crea `config.json` con una clave. Verás algo así:

```
==============================================
  AntiGem PC Connector - ESTADO
==============================================
  Proceso:  activo (PID 12345)
  Puerto:   4096
  Clave:    A7K2M9QX
  Salud:    {"conector":true,"opencode":true,"version":1}

  PC:       http://192.168.1.50:4096   (wlan0)
==============================================
```

Apunta la **IP** y la **clave**. Deja AntiGem abierto.

| Acción | Comando |
| --- | --- |
| Iniciar | `bash iniciar.sh` |
| Ver estado / IP / clave | `bash estado.sh` |
| Detener | `bash detener.sh` |

> Si reinicias el teléfono o cierras AntiGem, vuelve a ejecutar
> `bash iniciar.sh`. El conector no arranca solo.

---

## 2. Preparar el PC (solo la primera vez)

Copia **solo la carpeta `pc-windows`** al PC (por USB, correo, nube, etc.).
No copies `config.json`: contiene la clave y no se necesita en el PC.

Abre **`Conectar-PC.bat`** con doble clic.

- La primera vez te pide la **IP del teléfono** y la guarda en `telefono.txt`.
- Comprueba que el teléfono responde y abre el navegador.
- Si Windows muestra un aviso de SmartScreen, pulsa **Más información →
  Ejecutar de todas formas**. Son dos archivos de texto; puedes abrirlos con
  Notepad para ver lo que hacen.

En el navegador aparece **“Entrar a OpenCode”**. Escribe la clave del teléfono.
La sesión dura **30 días**, así que no la pide cada vez.

---

## 3. Uso diario

1. En el teléfono: abre AntiGem y ejecuta `bash iniciar.sh` (si no está ya).
2. En el PC: abre `Conectar-PC.bat`.
3. Trabaja en el navegador como si estuvieras en el teléfono.

Verás los mismos proyectos y sesiones. Puedes crear sesiones, escribir,
revisar cambios, etc.

Si el teléfono cambia de IP (por ejemplo, al reiniciar el router), ejecuta
`bash estado.sh`, borra `pc-windows/telefono.txt` y vuelve a abrir el lanzador
para escribir la IP nueva.

---

## Seguridad

- La clave protege el acceso. Cualquiera que la tenga y esté en tu Wi-Fi puede
  controlar OpenCode.
- **No abras el puerto al internet** ni hagas redirección de puertos en el
  router. Es solo para tu red local.
- El tráfico va por **HTTP** dentro de tu Wi-Fi (no HTTPS). No lo uses en una
  Wi-Fi pública o compartida con desconocidos.
- Para cambiar la clave: edita `config.json`, pon otra en `"clave"`, y reinicia
  con `bash detener.sh && bash iniciar.sh`. Se cierran las sesiones del PC.
- Para cambiar el puerto: edita `"puerto"` en `config.json`, reinicia, y
  actualiza `pc-windows/puerto.txt` (o borra `telefono.txt` y vuelve a abrir el
  lanzador).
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
- Si el teléfono usa una **VPN**, puede bloquear la red local. Desactívala
  mientras uses el conector. El conector prioriza la interfaz `wlan0`.
- El firewall del PC normalmente no molesta (el PC solo hace conexiones
  salientes). Si hace falta, permite Chrome/Edge y PowerShell en redes
  privadas.

### “OpenCode no esta disponible”

Abre **OpenCode dentro de AntiGem** y deja la app abierta. El conector detecta
el servidor solo cuando está corriendo. Luego recarga la página.

### “La clave no es correcta”

Mira la clave con `bash estado.sh` o en `config.json`. No distingue
mayúsculas/minúsculas: se guarda en mayúsculas.

### La página carga pero no responde

- Recarga con **Ctrl + F5**.
- Comprueba que el teléfono no se haya quedado sin Wi-Fi o con otra IP.
- Reinicia el conector en el teléfono.

### “El puerto 4096 ya esta ocupado”

Cambia el puerto en `config.json` (por ejemplo, `5000`) y reinicia. Actualiza
`pc-windows/puerto.txt` con el nuevo número.

### Windows bloquea el archivo .bat

Es normal en archivos descargados. Pulsa **Más información → Ejecutar de todas
formas**, o abre `Conectar-PC.ps1` con el botón derecho → **Ejecutar con
PowerShell**.

---

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `server.mjs` | Conector en el teléfono (Node.js). |
| `iniciar.sh` | Arranca el conector en segundo plano. |
| `estado.sh` | Muestra IP, puerto, clave y salud. |
| `detener.sh` | Apaga el conector. |
| `config.json` | Se crea solo: puerto y clave. **No compartir.** |
| `pc-windows/Conectar-PC.bat` | Lanzador para Windows. |
| `pc-windows/Conectar-PC.ps1` | Comprueba la conexión y abre el navegador. |
| `pc-windows/telefono.txt` | IP guardada (se crea en el PC). |
| `pc-windows/puerto.txt` | Puerto guardado (se crea en el PC). |

---

## Cómo funciona (para curiosos)

1. Busca en `/proc` el proceso `opencode serve` que AntiGem tiene corriendo y
   lee su puerto y su contraseña interna.
2. Escucha en `0.0.0.0:4096`, es decir, en toda la red local.
3. Muestra una página de entrada. Si la clave es correcta, guarda una cookie
   `HttpOnly` de 30 días.
4. Añade la autenticación que espera OpenCode y reenvía las peticiones,
   incluidas las respuestas SSE y los WebSocket.
5. Inyecta un reemplazo mínimo de `crypto.randomUUID`, porque los navegadores
   solo lo ofrecen en HTTPS o en `localhost`, no en `http://IP`.
6. No modifica ni reinicia OpenCode: solo lo publica en la LAN.

### ¿Por qué no el modo “Conectar a PC” de AntiGem?

Ese modo está pensado para VS Code + SSH + un puente (`agy_ide_bridge`). Este
conector usa directamente el servidor web que OpenCode ya incluye, así que no
necesita nada de eso en el PC.

---

## Desinstalar

1. En el teléfono: `bash detener.sh`.
2. Borra la carpeta del conector en el teléfono y la carpeta `pc-windows` del
   PC.
3. Si quieres, borra la cookie del navegador para `http://IP:4096`.
