# AntiGem PC Connector

Trabaja con **OpenCode** (el agente que corre dentro de **AntiGem en tu
teléfono**) desde una **interfaz de escritorio** en el navegador de tu **PC con
Windows**, usando la misma Wi-Fi.

Sin VS Code. Sin SSH. Sin instalar nada en el PC. Solo el navegador.

[Repositorio en GitHub](https://github.com/gabrielrodriguezgonzalez/antigem-pc-conector) ·
Licencia MIT · © Gabriel Rodríguez González

```mermaid
flowchart LR
    subgraph PC["🖥️ PC con Windows"]
        direction TB
        Chrome["Chrome / Edge"]
        Tunnel["Túnel local<br/>127.0.0.1:4096"]
        Folder["Carpeta del PC<br/>(File System Access)"]
        Proxy["Proxy VPN<br/>:8888"]
    end

    subgraph Phone["📱 Teléfono con AntiGem"]
        direction TB
        Connector["Conector AntiGem<br/>:4096"]
        OpenCode["OpenCode<br/>(agente)"]
        PhoneFolder["Carpeta del teléfono"]
        Relay["Relay de modelos<br/>127.0.0.1:8898"]
    end

    VPN["🔒 VPN del PC"]
    Provider["Proveedor del modelo"]
    GitHub["🐙 GitHub<br/>repositorio público"]

    Chrome -->|"Wi-Fi + clave"| Tunnel
    Tunnel -->|"HTTP"| Connector
    Chrome <-->|"API de archivos"| Folder
    Connector --> OpenCode
    Connector --> PhoneFolder
    OpenCode -->|"git push"| GitHub
    OpenCode --> Relay
    Relay -->|"HTTPS CONNECT"| Proxy
    Proxy --> VPN
    VPN --> Provider
```

En una sola pasada:

1. El **navegador del PC** habla con el **túnel local** (`127.0.0.1`), que
   reenvía por Wi-Fi al **conector del teléfono**.
2. El conector publica el **OpenCode** que ya corre dentro de AntiGem y le da
   acceso a la **carpeta del teléfono**.
3. El **PC** puede vincular una carpeta real de Windows: el navegador la
   sincroniza con el proyecto del teléfono.
4. Para los modelos, OpenCode usa el **relay local**, que sale por el
   **proxy VPN del PC** (y de ahí por la VPN) cuando está activo; si no, sale
   directo.
5. Los cambios se suben solos a **GitHub** (repositorio público del proyecto).

### Arranque automático, paso a paso

```mermaid
sequenceDiagram
    autonumber
    participant U as Usuario
    participant A as AntiGem
    participant M as MCP antigem_pc_conector
    participant C as Conector :4096
    participant R as Relay :8898
    participant P as Conectar-PC.bat
    participant X as Proxy VPN :8888

    U->>A: Abre AntiGem
    A->>M: Inicia el servidor MCP
    M->>C: Arranca el conector si no estaba
    M->>R: Arranca el relay si no estaba
    U->>P: Abre Conectar-PC.bat
    P->>P: Auto-descubre el teléfono en la Wi-Fi
    P->>X: Arranca el proxy VPN si no estaba
    P->>U: Abre el navegador en 127.0.0.1
    U->>C: Escribe la clave de acceso
    C-->>U: Interfaz de escritorio lista
```

El conector encuentra solo el servidor de OpenCode que ya está corriendo, pide
una clave antes de dejar entrar y ofrece una interfaz propia con:

- **Chat** con el agente, con streaming, herramientas, permisos y modelos.
- **Archivos**: árbol, visor y editor del proyecto (Ctrl+S guarda).
- **Repo**: repositorio público en GitHub creado solo, con el nombre del
  proyecto, y subida automática.
- **PC**: vincula una carpeta real de Windows y sincroniza en ambos sentidos.
- **Arranque automático**: se registra como MCP y se inicia solo al abrir
  AntiGem, sin pasar por el terminal.
- **Auto-descubrimiento**: el lanzador del PC busca el teléfono en la Wi-Fi y,
  si lo encuentra, no hay que escribir la IP.

---

## Requisitos

- Teléfono Android con **AntiGem** y **OpenCode** funcionando.
- PC con **Windows 10 u 11** y **Chrome o Edge**.
- Teléfono y PC en la **misma Wi-Fi**.
- **AntiGem abierto** en el teléfono mientras uses el PC.
- Para GitHub: sesión iniciada en el teléfono con `gh auth login` (el conector
  usa esa cuenta).
- No hace falta internet para trabajar: todo va por tu red local. Solo la
  subida a GitHub necesita conexión.

---

## 1. Iniciar en el teléfono

**Ya no hace falta abrir el terminal.** El conector se registra como servidor
MCP (`antigem_pc_conector`) y AntiGem lo arranca solo al abrir la app. Ese
servidor levanta el conector (`127.0.0.1:4096`) y el relay de modelos
(`127.0.0.1:8898`) si no estaban, y además ofrece estas herramientas al agente:

| Herramienta MCP | Para qué sirve |
| --- | --- |
| `conector_estado` | Estado del conector, del relay y del modo proxy. |
| `conector_iniciar` / `conector_detener` | Arrancar o parar sin tocar el terminal. |
| `probar_modelo` | Comprobar que el modelo responde. |
| `usar_proxy` | Activar los modelos por la VPN del PC con `ip`, `puerto` y `clave`. |

El registro está en `~/.antigem_bridge/opencode/mcp_servers.json`. Lo deja
puesto `bash instalar-mcp.sh` (repetirlo solo actualiza la ruta si mueves la
carpeta; `--estado` lo consulta y `--quitar` lo retira). Tras instalarlo, cierra
AntiGem del todo y vuelve a abrirlo una vez.

Como refuerzo, `bash autoarranque.sh` añade un bloque a `~/.zprofile` que
arranca el conector al abrir AntiGem o cualquier terminal (y `--quitar` lo
retira, `--estado` lo consulta). Normalmente no hay que ejecutarlo: el MCP ya
lo hace.

Si quieres arrancarlo a mano, sigue existiendo:

```bash
cd "/storage/emulated/0/Download/AntiGem/PC conector"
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
  Modelo:   opencode/big-pickle
  Salud:    {"conector":true,"opencode":true,"version":3,"interfaz":"escritorio"}

  Carpetas de trabajo (PC):
    - /storage/emulated/0/Download/AntiGem

  PC:       http://192.168.1.50:4096   (wlan0)
==============================================
```

Apunta la **IP** y la **clave**. Deja AntiGem abierto.

| Acción | Comando |
| --- | --- |
| Iniciar | `bash iniciar.sh` |
| Ver estado / IP / clave / repos | `bash estado.sh` |
| Detener | `bash detener.sh` |

> Si reinicias el teléfono o cierras AntiGem, al volver a abrir la app el
> conector se inicia solo. No hace falta ejecutar nada.

---

## 2. Preparar el PC (solo la primera vez)

Copia **solo la carpeta `pc-windows`** al PC (por USB, correo, nube, etc.).
No copies `config.json`: contiene la clave y no se necesita en el PC.

Abre **`Conectar-PC.bat`** con doble clic.

- **Auto-descubrimiento:** busca el teléfono solo en la Wi-Fi (puerto `4096`).
  Si lo encuentra, usa su IP automáticamente. Si no, te pide la **IP del
  teléfono** y la guarda en `telefono.txt`.
- Comprueba que el teléfono responde.
- **Arranca solo `Iniciar-Proxy-VPN.bat`** si el proxy no estaba ya activo, y
  espera a que responda en el puerto `8888`. Deja esa ventana abierta: es la
  que saca los modelos por la VPN del PC.
- Abre un **túnel local** en `127.0.0.1` y lanza el navegador en
  `http://127.0.0.1:4096/?preguntar=1`. Ese túnel es necesario para que Chrome
  permita elegir una carpeta real del PC (la API de archivos solo existe en
  `localhost`/`127.0.0.1` o HTTPS).
- Si Windows muestra un aviso de SmartScreen, pulsa **Más información →
  Ejecutar de todas formas**. Son archivos de texto; puedes abrirlos con
  Notepad para ver lo que hacen.

Si quieres ver qué dispositivos hay en la red antes de conectar, abre
**`Descubrir-PC.bat`**: escanea la Wi-Fi y lista los teléfonos con el conector
activo. Para ver el estado de todo (túnel, conector, proxy e IP de salida), abre
**`Estado-PC.bat`**.

En el navegador aparece la pantalla de entrada. Escribe la clave del teléfono.
La sesión dura **30 días**, así que no la pide cada vez.

El túnel queda abierto aunque cierres la ventana del lanzador. Para cerrarlo,
abre **`Desconectar-PC.bat`**.

---

## 3. Elegir el proyecto

Cada vez que abres el lanzador se pregunta **dónde quieres trabajar hoy**:

- **Nuevo proyecto**: crea una carpeta en
  `/storage/emulated/0/Download/AntiGem/Proyectos` (configurable con
  `proyectosRaiz` en `config.json`), la registra y crea un repositorio público
  en tu cuenta de GitHub **con el mismo nombre que escribiste** (por ejemplo
  `mi-app`, sin prefijos).
- **Carpetas recientes**: las últimas que usaste, a un clic.
- **Explorar el teléfono**: navega por las carpetas y pulsa **Usar esta
  carpeta**.
- **Nueva carpeta aquí**: crea una subcarpeta dentro de la que estés viendo.

La carpeta elegida queda registrada como proyecto de OpenCode y todo lo que
cree el agente aparece ahí.

> Se pregunta **cada vez** que abres el lanzador (la cookie de carpeta es de
> sesión). Si quieres cambiar de carpeta mientras trabajas, pulsa
> **Cambiar de proyecto** en la barra lateral.

---

## 4. La interfaz

### Chat

- Escribe y pulsa **Enter** (Shift+Enter salta de línea).
- Los bloques de pensamiento, las herramientas y sus resultados aparecen
  plegables.
- Si el agente pide permiso, sale una barra para permitir una vez, siempre o
  denegar.
- El selector de la barra superior cambia el modelo de la sesión. El modelo que
  elijas se recuerda para las sesiones nuevas de ese proyecto.
- Las sesiones nuevas empiezan con el modelo indicado en `"modelo"` de
  `config.json` (por defecto `opencode/big-pickle`), no con el primero de la
  lista, que puede no estar disponible en tu país.
- **Detener** interrumpe la tarea en curso.

### Archivos

- Árbol del proyecto con tamaño de cada archivo.
- Clic en un archivo para verlo o editarlo. **Ctrl+S** guarda.
- **+ Archivo** crea uno nuevo; **Borrar** lo elimina del proyecto.
- Los cambios guardados aquí también se suben al repositorio.

### Repo

- Si el proyecto no está vinculado, **Crear repositorio público** hace todo:
  git init, commit, repositorio con el nombre del proyecto en GitHub y push.
- Con el vínculo activo, cada cambio se confirma y sube solo unos segundos
  después (debounce de ~6 s). Puedes desactivarlo con el interruptor o usar
  **Sincronizar ahora**.
- La tarjeta muestra rama, cambios pendientes y último commit.
- **Olvidar vínculo** deja de subir, pero no borra el repositorio.

> El repositorio se crea en la cuenta de GitHub configurada en el teléfono con
> `gh auth login`. Todos los repositorios nuevos son **públicos**.

### PC

Permite que el proyecto viva **también en una carpeta real de Windows**.

1. Pulsa **Elegir carpeta del PC** y selecciona una carpeta (mejor una nueva y
   vacía, por ejemplo `Documentos\AntiGem\mi-app`).
2. Chrome pide permiso; acéptalo.
3. El conector fusiona los archivos de ambos lados y vigila los cambios.

Reglas:

- Lo que edites en el PC se sube al proyecto del teléfono.
- Lo que haga el agente aparece en la carpeta del PC.
- Si un archivo cambia en los dos lados entre dos vueltas, **gana la versión
  del teléfono**.
- Los archivos borrados en el teléfono también se quitan del PC.
- Se ignoran `.git`, `node_modules`, `dist`, `build`, etc., y los archivos de
  más de 8 MB.
- Si cierras el navegador, deja de sincronizar hasta que lo vuelvas a abrir.

> Esta pestaña necesita Chrome o Edge y haber abierto la página con el lanzador
> (`http://127.0.0.1:...`). Firefox y Safari no permiten elegir carpetas.

---

## 5. Uso diario

1. En el teléfono: abre AntiGem. El conector (MCP) se inicia solo.
2. En el PC: abre `Conectar-PC.bat`. También arranca solo el proxy VPN si hacía
   falta.
3. Escribe la clave en el navegador (la primera vez de cada 30 días).
4. Elige el proyecto y trabaja.

Si el teléfono cambia de IP (por ejemplo, al reiniciar el router), no hace falta
tocar nada: al abrir `Conectar-PC.bat` la busca sola en la Wi-Fi. Si prefieres
fijarla a mano:

```
Conectar-PC.bat -Ip 10.0.0.5
```

`telefono.txt` acepta varias direcciones (una por línea o separadas por
comas); el lanzador prueba todas hasta que una responda. Es útil cuando el
teléfono tiene Wi-Fi y VPN a la vez.

Para una vista rápida del estado sin conectar: **`Estado-PC.bat`**. Para
comprobar que los scripts y el parseo funcionan tras copiar la carpeta al PC:
**`smoke-tests.bat`**.

## 6. Con VPN y modelos

El conector esta pensado para funcionar con una VPN **en el telefono** o **en
el PC**, sin abrir puertos ni crear tuneles hacia Internet. Hay dos caminos:

- **VPN en el telefono** y la red local fuera de ella: los modelos salen por
  la VPN del telefono y el PC entra por la Wi-Fi.
- **Telefono sin VPN** y **modelos por la VPN del PC**: el telefono mantiene
  su Wi-Fi normal y las peticiones a los modelos salen por el proxy `:8888`
  del PC.

Los detalles, los ajustes de AdGuard VPN y el modo "modelos por la VPN del
PC" estan en **[docs/vpn.md](docs/vpn.md)**.

---

## Seguridad y problemas

La clave, el alcance del proxy, el bloqueo de intentos y las soluciones a los
fallos mas comunes estan en **[docs/problemas.md](docs/problemas.md)**.

---

## Calidad y pruebas

- `npm test` ejecuta las pruebas de `test/` con `node --test` (rutas seguras,
  árbol de archivos, caché de hashes y versión).
- `node --check` valida la sintaxis de todos los módulos.
- La integración continua (`.github/workflows/ci.yml`) corre lo anterior en
  Node 20, `shellcheck` sobre los scripts y los `smoke-tests.ps1` en Windows.
- La versión vive en un solo sitio (`version.mjs` + `package.json`); un test
  comprueba que coinciden.

---

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `server.mjs` | Conector en el teléfono: interfaz, archivos, repos y túnel de API. |
| `ui/` | Interfaz de escritorio (HTML, CSS y JavaScript). |
| `lib/rutas.mjs` | Rutas seguras: resuelve symlinks y rechaza escapes de la carpeta. |
| `lib/arbol.mjs` | Árbol de archivos asíncrono con caché de hashes por tamaño y fecha. |
| `version.mjs` | Versión única del proyecto (un test la compara con `package.json`). |
| `package.json` | Metadatos, `type: module` y scripts (`start`, `mcp`, `relay`, `test`). |
| `test/` | Pruebas con `node --test` (rutas, árbol, hashes y versión). |
| `docs/` | Guías ampliadas: `vpn.md` y `problemas.md`. |
| `.github/workflows/ci.yml` | Integración continua: Node, `shellcheck` y Windows. |
| `iniciar.sh` | Arranca el conector en segundo plano (con reinicio automático). |
| `instalar-mcp.sh` | Registra el conector como MCP de AntiGem (`--estado`, `--quitar`). |
| `autoarranque.sh` | Instala/quita el arranque automático en `~/.zprofile` (`--estado`, `--quitar`). |
| `mcp-conector.mjs` | Servidor MCP `antigem_pc_conector`: arranca el conector y el relay al abrir AntiGem. |
| `vigilar.sh` | Mantiene vivo el conector; lo reinicia si se cae. |
| `estado.sh` | Muestra IP, puerto, clave, salud, carpetas y repositorios. |
| `probar-vpn.sh` | Comprueba el conector con o sin VPN (direcciones, red local, GitHub, repos). |
| `probar-lan.sh` | Prueba la red local: ruta, ping al router y al otro equipo, y salud del conector. |
| `probar-modelo.sh` | Pide una respuesta mínima al modelo y avisa si el país lo bloquea. |
| `usar-proxy.sh` | Activa “modelos por la VPN del PC” (guarda el PC y pone `HTTPS_PROXY`). |
| `probar-proxy.sh` | Comprueba el relay, el PC y la IP de salida (con VPN). |
| `quitar-proxy.sh` | Desactiva el modo proxy; `--todo` quita también la variable. |
| `proxy-modelos.mjs` | Relay local `127.0.0.1:8898` hacia el proxy del PC (con vuelta directa). |
| `detener.sh` | Apaga el conector. |
| `config.json` | Se crea solo: puerto, clave, carpetas, repos, `proyectosRaiz` y `modelo`. **No compartir.** |
| `proxy-modelos.json` | Se crea con `usar-proxy.sh`: PC, puerto y clave del proxy. **No compartir.** |
| `pc-windows/Conectar-PC.bat` | Lanzador para Windows. |
| `pc-windows/Conectar-PC.ps1` | Busca el teléfono (auto-descubrimiento), arranca el túnel local y el proxy VPN si hace falta. |
| `pc-windows/Common.ps1` | Funciones compartidas: puertos, salud, proxy, direcciones, limpieza y descubrimiento LAN. |
| `pc-windows/Tunel-PC.ps1` | Túnel TCP `127.0.0.1` → teléfono (sin instalar nada), con log. |
| `pc-windows/Desconectar-PC.bat` | Cierra el túnel local. |
| `pc-windows/Iniciar-Proxy-VPN.bat` | Arranca el proxy de modelos por la VPN (Windows). |
| `pc-windows/Detener-Proxy-VPN.bat` | Para ese proxy. |
| `pc-windows/Comprobar-PIA-Proxy.bat` | Dice si el proxy sale por la VPN (sirve con PIA, AdGuard, etc.). |
| `pc-windows/Desactivar-SplitTunnel.bat` | Apaga (o enciende con `-Activar`) el Split Tunnel de PIA con `piactl`. |
| `pc-windows/Proxy-VPN.ps1` | Proxy HTTPS `CONNECT` en PowerShell puro: clave opcional con RNG criptográfico, tope de conexiones, timeouts, bloqueo por IP, lista `-Hosts` y log rotado. |
| `pc-windows/Descubrir-PC.bat` | Escanea la Wi-Fi y lista teléfonos con el conector activo (evita escribir IP). |
| `pc-windows/Estado-PC.bat` | Vista única de diagnóstico: túnel, conector, proxy, IP de salida. |
| `pc-windows/smoke-tests.bat` | Pruebas básicas de parseo, puertos y salud (validar tras copiar al PC). |
| `pc-windows/telefono.txt` | IP(s) guardadas (se crea en el PC; acepta varias). |
| `pc-windows/puerto.txt` | Puerto guardado (se crea en el PC). |

---

## Cómo funciona (para curiosos)

1. Busca en `/proc` el proceso `opencode serve` que AntiGem tiene corriendo y
   lee su puerto y su contraseña interna.
2. Escucha en `0.0.0.0:4096`, es decir, en toda la red local.
3. Muestra la pantalla de entrada. Si la clave es correcta, guarda una cookie
   `HttpOnly` de 30 días.
4. Sirve la interfaz propia desde `ui/` y expone `/__api/*` para estado,
   carpetas, archivos, repos y sincronización con el PC.
5. Pregunta en qué carpeta del teléfono trabajar. La guarda en una cookie de
   sesión (por eso se pregunta cada vez), la registra como proyecto de OpenCode
   y la recuerda en `config.json`.
6. Añade la autenticación que espera OpenCode y reenvía las peticiones. A las
   peticiones de sesión les pone la carpeta elegida, así los archivos se crean
   ahí.
7. Para GitHub usa `gh` y `git` del teléfono: crea el repositorio público, hace
   commit y push. Un vigilante revisa cada 8 s y sube los cambios ~6 s después
   de que terminen.
8. En el PC, `Tunel-PC.ps1` abre un puerto en `127.0.0.1` y lo reenvía al
   teléfono. Así Chrome considera la página “local seguro” y permite elegir una
   carpeta de Windows con la API de archivos.
9. No modifica ni reinicia OpenCode: solo lo publica en la LAN.
10. Si se activa el modo proxy, un relay en `127.0.0.1:8898` recibe el HTTPS del
    agente y lo reenvía con `CONNECT` al proxy del PC, que sale por su VPN. Si
    el PC no responde, el relay conecta directo.
11. El conector se registra como servidor MCP local (`antigem_pc_conector`):
    AntiGem lo arranca solo al abrir la app y él levanta el conector y el relay.
12. Si el lanzador del PC no tiene una IP guardada, escanea la Wi-Fi (gateway y
    rangos comunes) buscando el puerto `4096` con `__health`, y usa el primer
    teléfono que responda.

### ¿Por qué el túnel en el PC?

La API de carpetas de Chrome (`showDirectoryPicker`) solo existe en contextos
seguros: HTTPS o `localhost`/`127.0.0.1`. El teléfono sirve HTTP en la LAN, así
que el lanzador crea un puerto local que reenvía al teléfono. No hay que abrir
nada al exterior ni instalar programas: usa PowerShell, incluido en Windows.

### ¿Por qué no el modo “Conectar a PC” de AntiGem?

Ese modo está pensado para VS Code + SSH + un puente (`agy_ide_bridge`). Este
conector usa directamente el servidor web que OpenCode ya incluye, así que no
necesita nada de eso en el PC.

---

## Desinstalar

1. En el teléfono: `bash detener.sh`.
2. Quita el registro MCP: `bash instalar-mcp.sh --quitar`.
3. Quita el arranque automático: `bash autoarranque.sh --quitar`.
4. En el PC: abre `Desconectar-PC.bat`.
5. Borra la carpeta del conector en el teléfono y la carpeta `pc-windows` del
   PC.
6. Si quieres, borra la cookie del navegador para `http://IP:4096` y para
   `http://127.0.0.1:4096`.
