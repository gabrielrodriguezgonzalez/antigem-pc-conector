# Modelos por la VPN del PC (opcional)

Este modo hace que las peticiones a Internet que salen del teléfono pasen por
el **proxy del PC**, que a su vez sale por **su VPN**. Es útil cuando el
teléfono no tiene una VPN propia o cuando quieres que el tráfico de modelos use
la IP del PC.

Es **opt-in**, **por sesión o por comando** y **reversible**. Esta versión
**no modifica `~/.zprofile`** ni activa ningún proxy global: eso fue lo que en
la versión anterior bloqueaba peticiones cuando el PC no estaba disponible.

```
OpenCode / terminal  ──▶  relay 127.0.0.1:8899  ──▶  proxy del PC :8888  ──▶  VPN del PC
                              │
                              └── si el PC no responde: sale directo
```

## Qué necesitas en el PC

Un proxy HTTP/HTTPS escuchando en la red local, por ejemplo en el puerto
**8888**. El relay habla con él por `CONNECT`. Si el proxy pide autenticación,
usa usuario `antigem` y la clave que le pases al activar el modo.

La carpeta [`pc-windows/`](../pc-windows/) ya incluye ese proxy:

1. conecta la **VPN de escritorio** en Windows (PIA, AdGuard VPN, etc.);
2. abre **`Iniciar-Proxy-VPN.bat`** (o `Iniciar-Proxy-VPN.bat -Clave auto`);
3. deja la ventana `AntiGem - Proxy VPN` abierta.

El proxy escucha en `127.0.0.1` y en la IP local del PC. Comprueba la salida
con `Comprobar-PIA-Proxy.bat`: la IP debe ser la de la VPN.

El navegador del PC solo muestra la interfaz de OpenCode; las peticiones a los
modelos las hace el teléfono. Por eso el modo también se activa en el teléfono
con `usar-vpn-pc.sh`.

## Activar

```bash
cd /storage/emulated/0/Download/proyecto
bash usar-vpn-pc.sh 192.168.1.100
```

Opciones:

```bash
bash usar-vpn-pc.sh 192.168.1.100 8888
bash usar-vpn-pc.sh 192.168.1.100 8888 miClave
```

El comando:

1. guarda la configuración en `relay-modelos.json`;
2. comprueba si el proxy del PC responde (`/__proxyinfo`);
3. arranca el relay local en `127.0.0.1:8899` si no estaba;
4. muestra cómo usarlo sin tocar nada global.

### Usarlo en una sola terminal (reversible)

```bash
source proxy-env-on.sh      # exporta HTTP(S)_PROXY solo aquí
# ...trabajas...
source proxy-env-off.sh     # vuelve a salir directo
```

Cerrar esa terminal también lo revierte.

### Usarlo en un solo comando

```bash
bash con-proxy.sh curl -s https://api.ipify.org
bash con-proxy.sh node mi-script.js
```

No deja nada activado después.

### Usarlo en el propio OpenCode

OpenCode lee `HTTPS_PROXY` **al arrancar**. Para que sus peticiones de modelos
pasen por el PC:

1. activa el relay (`usar-vpn-pc.sh ...`);
2. abre una terminal, ejecuta `source proxy-env-on.sh` **en esa misma
   terminal** y desde ahí inicia AntiGem/OpenCode;
3. o reinicia AntiGem con esas variables en el entorno.

Es un paso aparte y opcional. Sin reiniciar, el modo solo afecta a los comandos
que lances tú con `con-proxy.sh` o en la sesión donde hiciste `source`.

> El conector web para el PC **no depende** de este modo. Puedes usar el PC
> desde el navegador aunque el relay esté apagado.

## Comprobar

```bash
bash estado-vpn.sh
bash diagnostico.sh
```

`estado-vpn.sh` muestra la configuración, el relay y el proxy de la sesión
actual. `diagnostico.sh` comprueba también el conector, el proceso de OpenCode,
la salida directa y el proxy del PC, y da un veredicto.

En el navegador: `http://IP:PUERTO/__panel`.

## Desactivar

```bash
bash quitar-vpn-pc.sh          # el relay sigue vivo, pero va directo
bash quitar-vpn-pc.sh --todo   # además para el relay
```

Si el OpenCode actual se inició con el proxy apuntando al relay, **no uses
`--todo` hasta reiniciar AntiGem**: ese proceso se quedaría sin salida. El
kill switch (`bash kill-switch.sh`) deja el relay vivo en directo por el mismo
motivo.

## Qué pasa si el PC falla

- Cada `CONNECT` intenta el PC durante **4 segundos**; si no responde, sale
  directo.
- Tras **3 fallos seguidos**, el relay se pone solo en modo directo
  (`autocorte`) y lo anota en `relay-modelos.json` y en el registro.
- Si lo desactivas tú (`quitar-vpn-pc.sh`, el panel o el kill switch), queda
  anotado como `manual` con el motivo, no como fallo.
- No se vuelve a activar solo: hay que ejecutar `usar-vpn-pc.sh` otra vez.

Así el PC nunca deja al agente sin Internet de forma permanente.

## Seguridad

- El relay escucha **solo en `127.0.0.1:8899`**: no se abre a la red.
- El proxy del PC sí debe ser accesible desde la LAN; protégelo con clave.
- No uses una Wi-Fi pública para esto.
- `relay-modelos.json` puede contener la clave del proxy del PC y está en
  `.gitignore`: no lo copies ni lo subas a GitHub.

## Si algo falla

```bash
tail -n 40 relay-modelos.log
bash diagnostico.sh
```

| Síntoma | Qué mirar |
| --- | --- |
| El relay no arranca | Puerto 8899 ocupado; `relay-modelos.log`. |
| `CONNECT` falla siempre | El proxy del PC no acepta la clave o no está en la LAN. |
| El agente dice «no tiene acceso a la URL» | `diagnostico.sh`: entorno, agente y salida por relay. |
| El modo se desactivó solo | `autocorte` en `relay-modelos.json`; el PC dejó de responder. |
| El modo aparece «desactivado a mano» | Campo `manual` en `relay-modelos.json`; lo apagaste tú o el kill switch. |

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `relay-modelos.mjs` | Relay local `127.0.0.1:8899` (HTTP y CONNECT). |
| `relay-modelos.json` | Configuración local. **No compartir.** |
| `relay-modelos.log` | Registro del relay. |
| `usar-vpn-pc.sh` | Activa el modo y arranca el relay. |
| `quitar-vpn-pc.sh` | Vuelve a directo (y opcionalmente para el relay). |
| `proxy-env-on.sh` / `proxy-env-off.sh` | Proxy solo en la sesión actual. |
| `con-proxy.sh` | Proxy para un único comando. |
| `estado-vpn.sh` | Estado del modo. |
| `diagnostico.sh` | Informe completo. |
| `kill-switch.sh` | Corta el conector y deja los modelos en directo. |
