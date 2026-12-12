# Diagnóstico y kill switch

El conector incluye un panel web y un informe por terminal para responder a la
pregunta más común: **«¿por qué el agente dice que no tiene acceso a la URL?»**.

## Panel web

Con la sesión ya iniciada en el PC:

```
http://IP:PUERTO/__panel
```

Muestra:

- estado del conector, OpenCode, supervisor, servidor y relay;
- si el modo «modelos por la VPN del PC» está activo;
- el diagnóstico completo con un veredicto y una acción por cada problema;
- los registros del conector, del relay y del MCP.

Botones:

| Botón | Qué hace |
| --- | --- |
| **Actualizar todo** | Relee estado, diagnóstico y registros. |
| **Modelos directos** | Quita el modo PC del relay sin cortar el conector. |
| **Kill switch** | Detiene el conector, deja los modelos en directo y mantiene el relay vivo. |

Nada de esto modifica `~/.zprofile`. El panel solo se sirve con la cookie de
sesión; no está abierto a la red sin clave.

## Terminal

```bash
bash diagnostico.sh           # informe legible
bash diagnostico.sh --json    # JSON (para scripts o el panel)
```

Comprueba:

1. el conector y OpenCode;
2. los procesos del supervisor y del servidor;
3. el relay local;
4. el proxy del terminal y del proceso de OpenCode;
5. restos de un bloque de proxy antiguo en `~/.zprofile` (solo avisa);
6. la salida directa del teléfono (DNS + TCP a `models.opencode.ai:443`);
7. un `CONNECT` real a través del relay;
8. el proxy del PC;
9. el último error del relay.

Códigos de salida: `0` correcto o avisos, `1` hay errores, `2` no se pudo
completar.

## API (para scripts)

Todas requieren la cookie de sesión del conector.

| Ruta | Método | Devuelve |
| --- | --- | --- |
| `/__api/estado` | GET | Resumen de conector, relay, procesos e IPs. |
| `/__api/diagnostico` | GET | Informe completo (`estado`, `resumen`, `comprobaciones`). |
| `/__api/logs?nombre=conector\|relay\|mcp\|todo&lineas=200` | GET | Últimas líneas de los registros. |
| `/__api/directo` | POST | Deja el relay en directo y lo mantiene escuchando. |
| `/__api/killswitch` | POST | Detiene el conector y deja los modelos en directo. |

## Kill switch por terminal

```bash
bash kill-switch.sh            # corta el conector y deja los modelos en directo
bash kill-switch.sh --directo  # solo modelos directos, no corta el conector
bash kill-switch.sh --relay    # además para el relay (reinicia AntiGem después)
```

Orden de actuación:

1. desactiva el modo «modelos por la VPN del PC»;
2. si el relay se estaba usando, lo mantiene vivo en modo directo (el OpenCode
   actual puede tener `HTTPS_PROXY` apuntando a él);
3. detiene el conector y deja la marca `.detenido`.

Para volver a arrancar el conector: `bash iniciar.sh`.

## Por qué el relay se queda vivo

Si OpenCode se inició con `HTTPS_PROXY=http://127.0.0.1:8899`, parar el relay
lo dejaría sin salida a Internet hasta reiniciar AntiGem. Por eso el kill
switch y «Modelos directos» **no** lo paran: solo lo pasan a directo. Usa
`--relay` únicamente si vas a reiniciar la app.
