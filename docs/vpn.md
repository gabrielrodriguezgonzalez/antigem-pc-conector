# VPN y modelos

Esta pagina amplia la seccion 6 del README: como conviven la VPN del telefono, la del PC y el acceso desde otros equipos.

## Con VPN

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
