# AntiGem PC Connector

Usa **AntiGem** (y su OpenCode) desde el navegador de tu **PC con Windows**,
por la misma Wi-Fi. Sin SSH, sin VS Code y sin instalar nada en el PC.

```
PC (Chrome / Edge)  ── Wi-Fi ──▶  Teléfono: conector :4097  ──▶  OpenCode de AntiGem
```

El conector encuentra solo el OpenCode que ya corre dentro de AntiGem, pide una
clave propia y reenvía toda la interfaz web (incluido el streaming SSE y los
WebSocket). Son las mismas sesiones que ves en el teléfono.

[Repositorio en GitHub](https://github.com/Yandrox/antigem-pc-conector) · Licencia MIT

---

## Requisitos

- Teléfono Android con **AntiGem** y **OpenCode** funcionando.
- PC con **Windows 10 u 11** y Chrome o Edge.
- Teléfono y PC en la **misma Wi-Fi**.
- **AntiGem abierto** en el teléfono mientras usas el PC.
- No hace falta internet: todo va por tu red local.

---

## 1. Iniciar en el teléfono

```bash
cd /storage/emulated/0/Download/proyecto
bash iniciar.sh
```

La primera vez se crea `config.json` con una clave. Verás algo así:

```
==============================================
  AntiGem PC Connector - ESTADO
==============================================
  Proceso:  activo (PID 12345)
  Puerto:   4097
  Clave:    A7K2M9QX
  Salud:    {"conector":true,"opencode":true,...}

  PC:       http://192.168.1.50:4097   (wlan0)
==============================================
```

Apunta la **IP** y la **clave**. Deja AntiGem abierto.

| Acción | Comando |
| --- | --- |
| Iniciar | `bash iniciar.sh` |
| Ver estado / IP / clave | `bash estado.sh` |
| Detener | `bash detener.sh` |
| Diagnóstico completo | `bash diagnostico.sh` |
| Kill switch | `bash kill-switch.sh` |
| Probar en otro puerto | `bash iniciar.sh --puerto 5000` |
| Arranque automático con AntiGem | `bash instalar-mcp.sh` |

`iniciar.sh` deja un **único supervisor** (`vigilar.sh`) que mantiene el
conector vivo y lo reinicia si se cae. `detener.sh` lo apaga de verdad: no se
vuelve a levantar hasta que ejecutes `iniciar.sh` (o abras AntiGem, si
instalaste el MCP).

> **Puerto:** este teléfono usa el **4097** porque el conector anterior ocupa el
> 4096. Si no tienes otro conector, cambia `"puerto": 4097` por `4096` en
> `config.json` y reinicia.

### Arranque automático (opcional, recomendado)

```bash
bash instalar-mcp.sh
```

Registra el conector como servidor MCP de AntiGem. Al abrir la app, AntiGem
arranca el conector solo, sin abrir el terminal. Quitarlo:

```bash
bash instalar-mcp.sh --quitar
```

---

## 2. Abrir desde el PC

Copia **solo la carpeta `pc-windows`** al PC (por USB, correo, nube, etc.).
No copies `config.json`: contiene la clave y no se necesita en el PC.

Abre **`Conectar-PC.bat`** con doble clic:

1. Usa la IP guardada de la última vez, si sigue funcionando.
2. Si no, **busca el teléfono solo** en la Wi-Fi (escaneo rápido del /24).
3. Comprueba `/__health` antes de abrir el navegador.
4. Guarda la IP y el puerto en `telefono.txt` y `puerto.txt`.

En el navegador aparece la interfaz de OpenCode. Escribe la clave del teléfono.
La sesión dura **30 días**, así que no la pide cada vez.

Si Windows muestra el aviso de SmartScreen: **Más información → Ejecutar de
todas formas**. Son dos archivos de texto; puedes abrirlos con Notepad.

Para cerrar la sesión del PC: `http://IP:PUERTO/__logout`.

---

## 3. Uso diario

1. Abre AntiGem en el teléfono (si instalaste el MCP, el conector arranca solo).
2. En el PC, abre `Conectar-PC.bat`.
3. Trabaja como si estuvieras en el teléfono.

Si el teléfono cambia de IP (por ejemplo, al reiniciar el router), el lanzador
lo detecta y vuelve a buscar. También puedes verla con `bash estado.sh`.

---

## 4. Panel, diagnóstico y kill switch

Con la sesión iniciada, abre:

```
http://IP:PUERTO/__panel
```

Verás el estado del conector, de OpenCode, del supervisor, del relay y de las
IPs; el diagnóstico completo con un veredicto; y los registros. Desde ahí
puedes:

- **Modelos directos:** quita el modo «VPN del PC» sin cortar el conector.
- **Kill switch:** detiene el conector y deja los modelos en directo.

Por terminal:

```bash
bash diagnostico.sh           # informe legible
bash diagnostico.sh --json    # JSON
bash kill-switch.sh           # corta el conector y deja los modelos directos
bash kill-switch.sh --directo # solo modelos directos
```

El kill switch **no modifica `~/.zprofile`**. Si el OpenCode actual apunta al
relay, lo deja vivo en modo directo para no dejarlo sin Internet. Detalle:
[`docs/diagnostico-panel.md`](docs/diagnostico-panel.md).

---

## 5. Modelos por la VPN del PC (opcional)

Este modo es **opt-in** y **por sesión o por comando**. No se activa solo ni
toca el perfil del shell.

**En el PC:** conecta la VPN de escritorio y abre
`pc-windows/Iniciar-Proxy-VPN.bat` (opcionalmente `-Clave auto`). Deja esa
ventana abierta; el proxy escucha en `:8888` y sale por la VPN.

**En el teléfono:**

```bash
bash usar-vpn-pc.sh 192.168.1.100        # IP del PC, puerto 8888 por defecto
bash con-proxy.sh curl -s https://api.ipify.org   # un solo comando
source proxy-env-on.sh                   # o solo esta terminal
source proxy-env-off.sh                  # revertir
bash quitar-vpn-pc.sh                    # volver a directo
```

El navegador del PC solo muestra la interfaz: las peticiones a los modelos las
hace OpenCode en el teléfono, por eso hay que activar el modo también aquí.

El relay local escucha solo en `127.0.0.1:8899`, intenta el PC durante 4 s y,
si falla, sale directo. Tras 3 fallos seguidos se desactiva solo. Para que el
propio OpenCode lo use hay que reiniciar AntiGem con `HTTPS_PROXY` en el
entorno; está explicado en [`docs/modelos-vpn-pc.md`](docs/modelos-vpn-pc.md).

---

## Seguridad

- La clave protege el acceso. Cualquiera que la tenga y esté en tu Wi-Fi puede
  controlar OpenCode.
- **No abras el puerto a internet** ni hagas redirección de puertos en el
  router. Es solo para tu red local.
- El tráfico va por **HTTP** dentro de tu Wi-Fi (no HTTPS). No lo uses en una
  Wi-Fi pública o compartida con desconocidos.
- Para cambiar la clave: edita `config.json`, cambia `"clave"` y reinicia con
  `bash detener.sh && bash iniciar.sh`. Se cierran las sesiones del PC.
- Hay límite de 10 intentos de clave por minuto y por equipo.

---

## Solución de problemas

### “No se pudo conectar con el teléfono”

- Comprueba que el PC y el teléfono están en la **misma Wi-Fi** (no en una red
  de invitados).
- El router puede tener **aislamiento de clientes** (“AP isolation”).
  Desactívalo.
- AntiGem debe seguir abierto y el conector iniciado (`bash estado.sh`).
- Comprueba la IP actual con `bash estado.sh`; si cambió, usa la nueva.
- Si el teléfono usa una **VPN**, puede bloquear la red local. Desactívala
  mientras usas el conector.
- El firewall del PC normalmente no molesta (el PC solo hace conexiones
  salientes).

### “OpenCode no está disponible”

Abre **OpenCode dentro de AntiGem** y deja la app abierta. El conector detecta
el servidor solo cuando está corriendo. Luego recarga la página.

### “La clave no es correcta”

Mira la clave con `bash estado.sh` o en `config.json`. No distingue
mayúsculas/minúsculas: se guarda en mayúsculas.

### La página carga pero no responde

- Recarga con **Ctrl + F5**.
- Comprueba que el teléfono no se haya quedado sin Wi-Fi o con otra IP.
- Reinicia el conector: `bash detener.sh && bash iniciar.sh`.

### “El puerto ya está ocupado”

Cambia el puerto en `config.json` (por ejemplo, `5000`) y reinicia. O usa
`bash iniciar.sh --puerto 5000`.

---

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `server.mjs` | Conector en el teléfono (Node.js, sin dependencias). |
| `vigilar.sh` | Supervisor único: mantiene vivo el servidor. |
| `iniciar.sh` | Arranca el conector en segundo plano. |
| `estado.sh` | Muestra IP, puerto, clave y salud. |
| `detener.sh` | Apaga el conector y el supervisor. |
| `mcp-conector.mjs` | Servidor MCP: arranque con AntiGem y herramientas. |
| `instalar-mcp.sh` | Registra el MCP en AntiGem. |
| `lib/diagnostico.mjs` | Comprobaciones del diagnóstico. |
| `diagnostico.mjs` / `.sh` | Informe de diagnóstico. |
| `lib/panel.mjs` | Panel web `/__panel`. |
| `kill-switch.sh` | Corta el conector y deja los modelos en directo. |
| `relay-modelos.mjs` | Relay local de modelos (127.0.0.1:8899). |
| `usar-vpn-pc.sh` / `quitar-vpn-pc.sh` | Activa/desactiva el modo VPN del PC. |
| `proxy-env-on.sh` / `proxy-env-off.sh` | Proxy solo en la sesión actual. |
| `con-proxy.sh` | Proxy para un solo comando. |
| `estado-vpn.sh` | Estado del modo VPN. |
| `config.json` | Se crea solo: puerto y clave. **No compartir.** |
| `relay-modelos.json` | Configuración del relay. **No compartir.** |
| `pc-windows/Conectar-PC.bat` | Lanzador para Windows. |
| `pc-windows/Conectar-PC.ps1` | Busca el teléfono y abre el navegador. |
| `pc-windows/Iniciar-Proxy-VPN.bat` | Proxy VPN en el PC (`:8888`). |
| `pc-windows/Proxy-VPN.ps1` | Proxy HTTP/HTTPS que sale por la VPN del PC. |
| `pc-windows/Comprobar-PIA-Proxy.bat` | Comprueba que el proxy sale por la VPN. |

---

## Cómo funciona (para curiosos)

1. Busca en `/proc` el proceso `opencode serve` que AntiGem tiene corriendo y
   lee su puerto y su contraseña interna.
2. Escucha en `0.0.0.0:PUERTO`, es decir, en toda la red local.
3. Muestra una página de entrada. Si la clave es correcta, guarda una cookie
   `HttpOnly` de 30 días.
4. Añade la autenticación que espera OpenCode y reenvía las peticiones,
   incluidas las respuestas SSE y los WebSocket.
5. Inyecta un reemplazo mínimo de `crypto.randomUUID`, porque los navegadores
   solo lo ofrecen en HTTPS o en `localhost`, no en `http://IP`.
6. Sirve el panel y la API de diagnóstico en `/__panel` y `/__api/*`, siempre
   detrás de la cookie de sesión.
7. No modifica ni reinicia OpenCode: solo lo publica en la LAN. Tampoco toca
   `~/.zprofile` ni activa proxies globales.
