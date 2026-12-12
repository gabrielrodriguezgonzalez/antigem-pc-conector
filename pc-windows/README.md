# Conectar el PC (Windows)

Copia **solo esta carpeta** (`pc-windows`) al PC. No copies `config.json`:
contiene la clave y no se necesita aquí.

Hay dos piezas independientes:

1. **`Conectar-PC.bat`** — abre la interfaz de OpenCode del teléfono en el
   navegador del PC.
2. **`Iniciar-Proxy-VPN.bat`** — abre un proxy en el PC (`:8888`) para que las
   peticiones a los modelos salgan por la **VPN del PC**. Es opcional y solo
   hace falta si quieres usar la VPN del PC para los modelos.

> El navegador del PC solo muestra la interfaz: las peticiones a los modelos
> las hace OpenCode **en el teléfono**. Por eso el proxy del PC hay que
> activarlo también desde el teléfono (paso 3).

## 1. Abrir OpenCode desde el PC

1. En el teléfono, inicia el conector y deja AntiGem abierto:
   `cd /storage/emulated/0/Download/proyecto && bash iniciar.sh`
2. En el PC, abre **`Conectar-PC.bat`** con doble clic.
3. Escribe la clave que muestra el teléfono.

El lanzador:

- usa la IP guardada de la última vez, si sigue funcionando;
- si no, **busca el teléfono solo** en la Wi-Fi (escaneo rápido del /24);
- comprueba `/__health` antes de abrir el navegador;
- guarda la IP y el puerto en `telefono.txt` y `puerto.txt`.

Si Windows muestra el aviso de SmartScreen: **Más información → Ejecutar de
todas formas**. Son archivos de texto; puedes abrirlos con Notepad.

### Opciones

```bat
Conectar-PC.bat -Ip 192.168.1.50
Conectar-PC.bat -Ip 192.168.1.50 -Puerto 4097
```

## 2. Arrancar el proxy VPN en el PC

Requisitos:

- la **app de escritorio** de la VPN conectada en Windows (PIA, AdGuard VPN,
  etc.), no la extensión del navegador;
- PC y teléfono en la **misma Wi-Fi**;
- el firewall de Windows en red **privada**.

Doble clic en **`Iniciar-Proxy-VPN.bat`**. Deja esa ventana abierta: es el
proxy. Muestra la IP de salida; debe ser la de la VPN, no la de casa.

Con clave (recomendado en Wi-Fi compartida):

```bat
Iniciar-Proxy-VPN.bat -Clave auto
```

`-Clave auto` genera una clave, la guarda en `proxy-vpn-clave.txt` y la
muestra. Esa clave se pasa al teléfono en el paso 3.

Opciones útiles:

```bat
Iniciar-Proxy-VPN.bat -Puerto 8888
Iniciar-Proxy-VPN.bat -Hosts "api.openai.com,*.anthropic.com"
Detener-Proxy-VPN.bat
```

Por defecto escucha en `127.0.0.1` y en la IP local del PC (no en toda
Internet). No uses `-Escuchar 0.0.0.0` en una Wi-Fi compartida.

### Comprobar que sale por la VPN

```bat
Comprobar-PIA-Proxy.bat
```

Compara la IP de salida del proxy con la IP de casa. Deben ser distintas. Si la
primera vez te pide `-IpCasa`, pásale tu IP pública **sin VPN**
(`Comprobar-PIA-Proxy.bat -IpCasa 203.0.113.5`); se guarda en `ip-casa.txt`.

## 3. Decirle al teléfono que use ese proxy

En el teléfono:

```bash
cd /storage/emulated/0/Download/proyecto
bash usar-vpn-pc.sh 192.168.1.100 8888
# o con clave:
bash usar-vpn-pc.sh 192.168.1.100 8888 LA_CLAVE
```

Sustituye `192.168.1.100` por la IP del PC (la muestra el proxy al arrancar).
Después:

```bash
bash estado-vpn.sh        # debe decir "activo" y el PC configurado
bash diagnostico.sh       # comprueba el CONNECT a través del relay
```

Para que **OpenCode** use el proxy en sus peticiones a los modelos, hay que
iniciarlo con `HTTPS_PROXY` en el entorno:

```bash
cd /storage/emulated/0/Download/proyecto
source proxy-env-on.sh     # en la terminal desde la que abres AntiGem
# abre/reinicia AntiGem desde esa misma terminal
```

Para un solo comando, sin reiniciar nada:

```bash
bash con-proxy.sh curl -s https://api.ipify.org
```

Para volver a directo:

```bash
bash quitar-vpn-pc.sh          # el relay sigue vivo, pero sin el PC
bash quitar-vpn-pc.sh --todo   # además para el relay (reinicia AntiGem después)
```

Todo esto está explicado con más detalle en
[`../docs/modelos-vpn-pc.md`](../docs/modelos-vpn-pc.md).

## Si la IP del teléfono cambia

El lanzador lo detecta y vuelve a buscar. Para forzar la búsqueda, borra
`telefono.txt`.

## Si no conecta

- PC y teléfono en la **misma Wi-Fi** (no red de invitados).
- **AP isolation** del router desactivado.
- AntiGem abierto y el conector iniciado (`bash estado.sh`).
- Firewall del PC: permite el puerto `8888` en red privada.
- Si el proxy no responde desde el teléfono, revisa que la ventana
  `AntiGem - Proxy VPN` siga abierta y que la VPN esté conectada.
- Si los modelos dan error de país, abre `Comprobar-PIA-Proxy.bat`: la IP de
  salida no está siendo la de la VPN.

## Archivos que se crean solos (no versionar)

`telefono.txt`, `puerto.txt`, `proxy-vpn.pid`, `proxy-vpn.log`,
`proxy-vpn-clave.txt`, `ip-casa.txt`.
