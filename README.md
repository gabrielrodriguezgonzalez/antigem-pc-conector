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

---

## 6. Con VPN

El conector está pensado para funcionar con una VPN **en el teléfono** o **en
el PC**, sin abrir puertos ni crear túneles hacia Internet.

### VPN en el teléfono (servidor o cliente)

- El conector escucha en **todas** las interfaces, así que también responde en
  la dirección de la VPN.
- Al iniciar, y en `bash estado.sh`, verás cada dirección con su etiqueta:
  `wlan0` (Wi-Fi/LAN) y `tun0`/`wg0` **`(VPN)`**.
- Si el PC **no** está dentro de esa VPN, usa la dirección de la Wi-Fi. Si el
  PC **sí** está dentro (por ejemplo, ambos conectados a la misma VPN o al
  punto de acceso del teléfono), usa la dirección `(VPN)`.
- Un modelo gratuito puede dejar de estar disponible si la VPN cambia de país:
  elige **Big Pickle** en el selector (ver más abajo).

#### Si otro dispositivo no carga la página (VPN en el teléfono)

Algunas VPN de túnel completo (por ejemplo **AdGuard VPN**) meten también las
respuestas dirigidas a la red local dentro del túnel. El puerto escucha y la
Wi-Fi funciona, pero el otro dispositivo nunca recibe la respuesta. La propia
interfaz del conector muestra entonces un **aviso rojo** con la dirección y el
arreglo, y `bash estado.sh` lo resume así:

```
AVISO: la VPN desvia el trafico hacia 10.222.65.223 (wlan1).
```

Soluciones, de la más recomendable a la más simple:

1. **Quitar la puerta de enlace de las rutas VPN** (lo más rápido y mantiene
   la VPN activa para todo lo demás):
   - AdGuard VPN → engranaje → **General** → **Avanzado** → **Opciones de bajo
     nivel** → desactiva **Incluir puerta de enlace Wi-Fi en rutas VPN**.
   - Esa opción es la que mete también el tráfico de tu Wi-Fi (el router y los
     equipos vecinos) dentro del túnel. Desactivada, la VPN sigue saliendo a
     Internet pero la red local va directa.
2. **Excluir la red local de la VPN** si tu app lo permite:
   - AdGuard VPN → **Avanzado → Opciones de bajo nivel** → **Rangos de IPv4
     excluidos de la VPN** → añade `192.168.1.0/24` (o `192.168.0.0/16` para
     cualquier red doméstica).
   - Añade también **Rangos de IPv6 excluidos de la VPN** si usas IPv6.
3. **Excluir solo AntiGem** (AdGuard VPN → **Exclusiones** → **Aplicaciones** →
   **Añadir aplicación** → **AntiGem**). Ojo: AdGuard muestra *“Exclusiones no
   están disponibles en el modo Integrado”*. Si te sale ese mensaje, cambia en
   **Ajustes → Modo de funcionamiento** al **modo VPN**, que es el que permite
   exclusiones por aplicación.
4. **Desactivar la VPN** mientras usas el conector desde otros dispositivos.
   Si tienes activado **Bloquear conexiones sin VPN** (kill switch), también
   impide el acceso a la red local: desactívalo en Ajustes de Android → Red →
   VPN → AdGuard VPN.

Prueba rápida en el terminal del teléfono: `ping -c 1 192.168.1.1` (la puerta
de enlace de tu Wi-Fi). Si pierde el 100 %, la VPN está bloqueando la red
local y ningún otro equipo podrá entrar hasta excluir AntiGem o apagar la VPN.

La dirección que se usa en ese caso es siempre la de la **Wi-Fi o el punto de
acceso** (por ejemplo `http://10.222.65.185:4096`), nunca la `198.18.0.1` de
la VPN: esa solo la alcanzan equipos dentro de la misma VPN.

### VPN en el otro dispositivo y los modelos

La página se abre desde el otro dispositivo, pero **las peticiones a los
modelos las hace el teléfono**. El navegador solo envía el texto al conector;
quien llama al proveedor del modelo es OpenCode, dentro del teléfono. Por eso:

- La VPN del **otro dispositivo** no cambia nada de los modelos: el proveedor
  ve la IP del teléfono, no la del PC.
- Sin VPN en el teléfono, un modelo restringido por país responde
  `403 This model is not available in your country` aunque el otro equipo esté
  conectado y con su VPN encendida.

Para tener **las dos cosas a la vez** hay dos caminos:

1. **VPN encendida en el teléfono** y la red local fuera de ella. Es el camino
   recomendado y no necesita nada más: los modelos salen por la VPN del
   teléfono y el otro dispositivo entra por la Wi-Fi. Aplica el punto 1 o 2 de
   arriba (`Incluir puerta de enlace Wi-Fi en rutas VPN` desactivado, o
   `Rangos de IPv4 excluidos de la VPN` con `192.168.1.0/24`). Comprueba con
   `bash probar-lan.sh` (debe decir LISTO) y `bash probar-modelo.sh` (debe
   responder OK).
2. **Teléfono sin VPN** y enviar el tráfico de los modelos a través de la VPN
   del otro dispositivo. Ese es el modo **Modelos por la VPN del PC**, ya
   incluido para Windows (ver justo abajo). Es la única forma de que el teléfono
   siga sin VPN y los modelos salgan por el país del PC.

### Modelos por la VPN del PC (Windows + PIA o AdGuard VPN)

Así el teléfono queda **sin VPN** (la Wi-Fi funciona normal) y las peticiones a
los modelos salen por la **VPN del PC**. El recorrido es:

```
PC (Chrome) --Wi-Fi--> Teléfono :4096 --> OpenCode --> relay 127.0.0.1:8898
                                                              |
                                                              v
                                          PC :8888 (proxy) --> VPN del PC --> proveedor
```

El relay del teléfono intenta el PC y, si no está encendido, **sale directo**
para no dejar al agente sin modelos.

Sirve cualquier VPN de escritorio para Windows: **PIA**, **AdGuard VPN**, etc.
Lo que no sirve es la **extensión del navegador**: solo protege al navegador, y
el proxy es otro programa.

#### En el PC (una vez)

1. Instala y **conecta** la app de escritorio de la VPN (PIA o AdGuard VPN, con
   tu cuenta).
2. Comprueba que usa **modo VPN**, no modo SOCKS5:
   - AdGuard VPN: **Settings → App settings → Advanced settings → Operating
     mode → VPN**. En modo SOCKS5 solo enruta las apps que apuntan a su proxy
     local, y el nuestro no lo hace.
3. Deja la **red local accesible**:
   - PIA: **Settings → Network → Allow LAN traffic**.
   - AdGuard VPN: si el teléfono no llega al puerto 8888, añade la red de casa
     en **Exclusions → Subnet exclusions** (`192.168.1.0/24`).
4. Que la VPN **no excluya a Windows PowerShell** (ahí corre el proxy):
   - PIA: **Split Tunnel desactivado** (Settings → Split Tunnel). Atajo:
     abre **`Desactivar-SplitTunnel.bat`** como administrador; usa `piactl`, la
     herramienta que ya trae PIA, y confirma el cambio. Con `-Estado` solo lo
     consulta y con `-Activar` lo vuelve a encender. Si prefieres mantenerlo,
     añade `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` a la
     lista de la VPN.
   - AdGuard VPN: **Exclusions → Apps** → que **no** esté Windows PowerShell, y
     modo **general** (VPN para todas las apps), no "solo las de la lista".
5. Copia la carpeta `pc-windows` (como en la sección del conector) y abre
   **`Conectar-PC.bat`**: arranca el proxy solo si no estaba, así que no hay
   que abrir dos programas. Si quieres probar el proxy suelto, abre
   **`Iniciar-Proxy-VPN.bat`**. Si SmartScreen avisa, **Más información →
   Ejecutar de todas formas**. La ventana del proxy muestra algo así:

   ```
   Proxy activo en el puerto 8888.
     Direccion:  http://192.168.1.100:8888
   Salida a Internet de este PC: 198.51.100.23
     (debe ser la IP de la VPN; comprueba que la VPN esta conectada)
   ```

   Apunta la **dirección**. Esa IP de salida tiene que ser **distinta** de la de
   tu casa: es la de la VPN. En una Wi-Fi compartida, arranca el proxy con
   clave: `Iniciar-Proxy-VPN.bat -Clave auto` (la genera, la guarda en
   `proxy-vpn-clave.txt` y la muestra; pásala luego al teléfono).
6. Comprueba con **`Comprobar-PIA-Proxy.bat -IpCasa TU-IP-DE-CASA`**. La primera
   vez guarda la IP de casa en `ip-casa.txt` y ya no hay que repetirla. Debe
   decir `RESULTADO: OK. El proxy sale por la VPN.`
7. Firewall: si el `.bat` se abrió como administrador, crea la regla solo. Si
   no, abre PowerShell como administrador una vez:

   ```powershell
   netsh advfirewall firewall add rule name="AntiGem Proxy VPN" dir=in action=allow protocol=TCP localport=8888 profile=private
   ```


Deja esa ventana abierta mientras uses los modelos. Para pararlo, ciérrala o
abre **`Detener-Proxy-VPN.bat`**.

Notas sobre la VPN elegida:

- **PIA** es de pago y deja elegir país (por ejemplo, uno donde el modelo esté
  disponible). Suele ir bien con `Allow LAN traffic` activado.
- **AdGuard VPN** también vale. Su plan gratuito da 3 GB al mes: sirve para
  probar, pero el uso normal de modelos lo agota. En modo VPN enruta todo el
  equipo, así que el proxy sale por él sin tocar nada más; solo hay que evitar
  que excluya Windows PowerShell y que bloquee la entrada al puerto 8888.
- En ambos casos, lo que decide es la **IP de salida del proxy**
  (`Comprobar-PIA-Proxy.bat` y luego `bash probar-proxy.sh` en el teléfono).

#### En el teléfono (una vez)

```bash
cd "/storage/emulated/0/Download/AntiGem/PC conector"
bash usar-proxy.sh 192.168.1.100 8888
```

Cambia la IP por la que mostró el PC. Si pusiste clave al proxy
(`Iniciar-Proxy-VPN.bat -Clave "algo"`), añádela al final:
`bash usar-proxy.sh 192.168.1.100 8888 algo`.

El comando:

- guarda el PC en `proxy-modelos.json` (el relay lo relee solo, sin reiniciar);
- añade `HTTPS_PROXY` a `~/.zprofile` para que OpenCode use el relay local;
- arranca el relay si no estaba.

Como OpenCode lee esa variable **al arrancar**, la primera vez hay que **cerrar
AntiGem del todo y volver a abrirlo**. Después:

```bash
bash probar-proxy.sh
bash probar-modelo.sh
```

`probar-proxy.sh` debe terminar en **OK** y mostrar la IP pública del PC. Si
dice que el relay sale directo, el proxy del PC no está respondiendo (ventana
cerrada, firewall o PIA bloqueando la LAN).

#### Uso diario y apagado

- Abre primero `Conectar-PC.bat` en el PC: arranca el proxy solo si no estaba.
- Si el PC está apagado, el relay sale directo solo: no hay que tocar nada, pero
  un modelo restringido por país puede volver a dar `403`. Además recuerda 30 s
  que el PC no responde para no esperar en cada petición.
- El relay arranca solo con el conector (MCP) al abrir AntiGem, o con el bloque
  de `~/.zprofile` si abres un terminal: el agente nunca se queda sin salida al
  reiniciar la app.
- Para dejar de usar el proxy **ya mismo**: `bash quitar-proxy.sh` (el relay sale
  directo al instante).
- Para quitarlo del todo (variable incluida): `bash quitar-proxy.sh --todo` y
  reinicia AntiGem una vez. El conector puede seguir arrancado.
- Si cambia la IP del PC, repite `bash usar-proxy.sh IP-NUEVA 8888`.

> El proxy del PC **no se abre a Internet**: solo escucha en tu Wi-Fi. Aun así,
> si la Wi-Fi es compartida, ponle clave. El relay del teléfono escucha solo en
> `127.0.0.1`, así que ningún otro equipo puede usarlo.

### VPN en el PC (cliente)

- Si la VPN del PC es de **túnel completo**, puede enviar también el tráfico a
  la red local y el PC dejará de ver al teléfono. Activa el **acceso a la red
  local** / **split tunneling** en la VPN o apágala mientras usas el conector.
- La página abierta en `http://127.0.0.1:4096` (el túnel del lanzador) no se
  ve afectada por la VPN, pero el túnel necesita llegar al teléfono por la
  Wi-Fi.
- Si la VPN del PC y la del teléfono son la misma red, pasa la IP de la VPN:
  `Conectar-PC.bat -Ip 10.0.0.5`.

### Comprobar todo

En el teléfono:

```
bash probar-vpn.sh
```

Prueba el conector en local, cada dirección (Wi-Fi y VPN), la salida a GitHub,
la sesión de `gh` y los repositorios de los proyectos. Al final indica qué
revisar si algo falla.

En el PC:

```
Estado-PC.bat
smoke-tests.bat
```

`Estado-PC.bat` muestra en una sola vista el túnel, el conector, el proxy y la
IP de salida. `smoke-tests.bat` valida el parseo de direcciones, los puertos y
la salud del conector/proxy.

---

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
- Si hay **VPN**, mira la sección [Con VPN](#6-con-vpn): el teléfono y el PC
  deben poder verse (misma Wi-Fi o misma VPN), y la VPN del PC no debe
  bloquear la red local.
- Si hay **VPN en el teléfono**, comprueba que no esté desviando las respuestas
  a la red local: `bash estado.sh` lo avisa, y la sección
  [Con VPN](#6-con-vpn) explica cómo excluir AntiGem de la VPN.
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
local fuera de ella, como explica la sección [Con VPN](#6-con-vpn); o, si
prefieres el teléfono sin VPN, activa **Modelos por la VPN del PC** (misma
sección). También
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

---

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `server.mjs` | Conector en el teléfono: interfaz, archivos, repos y túnel de API. |
| `ui/` | Interfaz de escritorio (HTML, CSS y JavaScript). |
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
| `pc-windows/Proxy-VPN.ps1` | Proxy HTTPS `CONNECT` en PowerShell puro, con clave opcional, escucha en LAN y log. |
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
