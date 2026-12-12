# AntiGem - Carpeta `pc-windows`

Todo lo que se ejecuta en el **PC con Windows**. No instala nada: son scripts
de PowerShell y archivos `.bat`.

Hay **dos modos** que se pueden usar juntos:

1. **Túnel al teléfono** (`Conectar-PC.bat`): abre un puerto en
   `127.0.0.1` dentro del PC y lo reenvía al conector del teléfono. Sirve para
   trabajar desde Chrome/Edge y para que el navegador pueda vincular una
   carpeta real de Windows.
2. **Proxy VPN** (`Iniciar-Proxy-VPN.bat` o automático): escucha en el puerto
   `8888` y saca el tráfico de los modelos por la VPN del PC. Así el teléfono
   puede estar **sin VPN** y la Wi-Fi sigue funcionando.

`Conectar-PC.bat` hace las dos cosas: conecta el túnel y, si el proxy no estaba
activo, lo arranca solo.

```mermaid
flowchart LR
    subgraph PC["🖥️ PC con Windows"]
        Chrome["Chrome / Edge"]
        Tunnel["Túnel local<br/>127.0.0.1"]
        Folder["Carpeta del PC"]
        Proxy["Proxy VPN<br/>:8888"]
    end

    subgraph Phone["📱 Teléfono con AntiGem"]
        Connector["Conector<br/>:4096"]
        OpenCode["OpenCode"]
        Relay["Relay<br/>127.0.0.1:8898"]
    end

    VPN["🔒 VPN del PC"]
    Provider["Proveedor del modelo"]

    Chrome -->|"Wi-Fi + clave"| Tunnel
    Tunnel --> Connector
    Chrome <-->|"API de archivos"| Folder
    Connector --> OpenCode
    OpenCode --> Relay
    Relay -->|"HTTPS CONNECT"| Proxy
    Proxy --> VPN
    VPN --> Provider
```

## Requisitos

- Windows 10 u 11 con PowerShell (viene incluido).
- Teléfono y PC en la **misma Wi-Fi**.
- AntiGem abierto en el teléfono (el conector se inicia solo por MCP).
- Para los modelos por VPN: la **app de escritorio** de la VPN (PIA, AdGuard
  VPN, etc.), no la extensión del navegador.

## Primera vez

1. Copia **solo esta carpeta** (`pc-windows`) al PC. No copies `config.json`.
2. Doble clic en **`Conectar-PC.bat`**.
3. **Auto-descubrimiento:** el lanzador busca el teléfono solo en la Wi-Fi. Si lo
   encuentra, usa su IP automáticamente y no hace falta escribir nada.
   Si no lo encuentra, escribe la **IP del teléfono** (la muestra
   `bash estado.sh` en el teléfono). Se guarda en `telefono.txt`.
4. El lanzador comprueba el teléfono, arranca el proxy VPN si hace falta y abre
   el navegador.
5. Escribe la **clave de acceso** del teléfono. La sesión dura 30 días.

En el PC no hay que abrir nada más. Deja abierta la ventana
`AntiGem - Proxy VPN` mientras usas los modelos.

### Descubrir dispositivos antes de conectar

Si quieres ver qué teléfonos hay en la red antes de lanzar el conector:

```
Descubrir-PC.bat
```

Escanea la LAN en el puerto `4096` y lista los teléfonos con el conector activo.
Luego conectas con:

```
Conectar-PC.bat -Ip IP-ENCONTRADA
```

## Uso diario

1. Abre AntiGem en el teléfono (el conector arranca solo).
2. En el PC, abre **`Conectar-PC.bat`**.
3. Escribe la clave si la pide.
4. Elige el proyecto y trabaja.

Para ver cómo está todo: **`Estado-PC.bat`**.

Para cerrar la conexión local: **`Desconectar-PC.bat`**.
Para parar el proxy: **`Detener-Proxy-VPN.bat`** o cierra su ventana.

## Configuración

Se pasan al `.bat` y este las reenvía a PowerShell:

```
Conectar-PC.bat -Ip 192.168.1.50
Conectar-PC.bat -Ip 192.168.1.50:4096
Iniciar-Proxy-VPN.bat -Puerto 8888
Iniciar-Proxy-VPN.bat -Clave "algo"
Iniciar-Proxy-VPN.bat -Clave auto
Iniciar-Proxy-VPN.bat -Escuchar 192.168.1.102
Iniciar-Proxy-VPN.bat -Hosts "api.openai.com,*.anthropic.com"
Iniciar-Proxy-VPN.bat -Log no
```

- **`-Ip`**: IP del teléfono. También acepta `http://IP:PUERTO`.
- **`-Puerto`**: puerto del proxy en el PC (por defecto `8888`).
- **`-Clave`**: clave del proxy. `-Clave auto` genera una de 20 caracteres con
  el RNG criptográfico de Windows, la guarda en `proxy-vpn-clave.txt` y la
  muestra. Después hay que pasarla al teléfono:
  `bash usar-proxy.sh IP-DEL-PC 8888 CLAVE`. `Comprobar-PIA-Proxy.bat` lee esa
  clave sola para atravesar el proxy.
- **`-Escuchar`**: IP donde escucha el proxy. Por defecto escucha solo en
  `127.0.0.1` y en la IP de la red local. `-Escuchar 0.0.0.0` abre todas las
  interfaces (no recomendado en Wi-Fi compartida).
- **`-Hosts`**: lista separada por comas de dominios permitidos. Si se indica,
  el proxy solo deja pasar esos hosts y sus subdominios (`*.dominio.com`). Útil
  para limitar el proxy a las APIs de modelos.
- **`-Log`**: archivo de registro (por defecto `proxy-vpn.log`, rota a 2 MB).
  `-Log no` lo desactiva.

## Seguridad

- El proxy **ya no escucha en todas las interfaces** por defecto: solo en
  loopback y en la IP de la red local.
- Si arranca **sin clave**, muestra un aviso en rojo. En una Wi-Fi compartida
  usa `-Clave auto` (o una clave propia).
- Límites del proxy: **200 conexiones** a la vez, **15 s** para enviar la
  cabecera y bloqueo temporal de una IP tras **8 claves incorrectas**. Las
  conexiones que sobran reciben `503`.
- `/__proxyinfo` solo responde sin clave a procesos del **propio PC**
  (loopback); desde la LAN pide la clave del proxy.
- El túnel del PC escucha solo en `127.0.0.1`; ningún otro equipo puede usarlo.
- El firewall de Windows solo permite el puerto del proxy en redes privadas.

## Archivos que se crean solos (no versionar)

`telefono.txt`, `puerto.txt`, `tunel.pid`, `tunel.log`, `proxy-vpn.pid`,
`proxy-vpn.log`, `proxy-vpn-clave.txt`, `ip-casa.txt`.

## Pruebas básicas (solo PC)

`smoke-tests.bat` ejecuta pruebas rápidas de parseo de direcciones, puertos
locales y salud del conector/proxy. Sirve para validar que todo esta bien
despues de copiar la carpeta al PC.

## Solución de problemas

**"No se pudo conectar con el teléfono"**
- Comprueba la IP actual en el teléfono: `bash estado.sh`.
- Teléfono y PC en la misma Wi-Fi.
- AntiGem abierto y el conector activo (`bash iniciar.sh` si hace falta).

**"No se pudo abrir un puerto local"**
- Cierra programas que usen los puertos `4096` a `4110`.
- Mira las últimas líneas de `tunel.log` (el lanzador también las muestra).

**El proxy no responde o los modelos dan error de país**
- Abre `Iniciar-Proxy-VPN.bat` y mira la IP de salida: debe ser la de la VPN.
- Comprueba con `Comprobar-PIA-Proxy.bat -IpCasa TU-IP`.
- PIA: desactiva Split Tunnel o añade PowerShell. AdGuard VPN: modo VPN y que
  no excluya PowerShell.

**AdGuard VPN no deja entrar al puerto 8888**
- Añade la red local en **Exclusions → Subnet exclusions** (`192.168.1.0/24`).

**SmartScreen bloquea el `.bat`**
- **Más información → Ejecutar de todas formas**. Son scripts de texto; puedes
  abrirlos con Notepad.

## Versión

Paquete Windows `v1.2.0` (visible en el arranque del proxy).
