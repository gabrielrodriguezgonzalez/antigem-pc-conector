/**
 * Diagnostico del conector y del relay de modelos (v2).
 *
 * Reune las piezas que pueden dejar al agente sin Internet: el entorno del
 * terminal, el proceso de OpenCode, el relay local, el proxy del PC y la
 * salida directa del telefono. Devuelve un informe con un veredicto claro.
 *
 * Regla de esta version: NO se modifica ~/.zprofile ni se pone un proxy
 * global. El modo "modelos por la VPN del PC" es opt-in y por sesion/comando.
 *
 * analizar() es puro (se puede probar sin red); comprobarSistema() hace las
 * comprobaciones reales.
 */

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import dns from "node:dns/promises";
import { fileURLToPath } from "node:url";

export const RELAY = { host: "127.0.0.1", puerto: 8899 };
export const RELAY_CONFIG = "relay-modelos.json";
export const RELAY_LOG = "relay-modelos.log";

// Marcas de versiones antiguas. Solo se detectan para avisar; no se edita el
// perfil desde aqui.
export const MARCA_INI = "# >>> AntiGem proxy de modelos >>>";
export const MARCA_FIN = "# <<< AntiGem proxy de modelos <<<";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* ------------------------------------------------------------------ */
/* Archivos                                                            */
/* ------------------------------------------------------------------ */

export function leerJson(ruta) {
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, "utf8"));
    return datos && typeof datos === "object" && !Array.isArray(datos)
      ? datos
      : null;
  } catch {
    return null;
  }
}

export function leerTexto(ruta) {
  try {
    return fs.readFileSync(ruta, "utf8");
  } catch {
    return "";
  }
}

/** Ultimas lineas de un registro, sin cargar el archivo entero. */
export function colaArchivo(ruta, lineas = 200, maxBytes = 256 * 1024) {
  try {
    const st = fs.statSync(ruta);
    const desde = Math.max(0, st.size - maxBytes);
    const fd = fs.openSync(ruta, "r");
    try {
      const buffer = Buffer.alloc(st.size - desde);
      fs.readSync(fd, buffer, 0, buffer.length, desde);
      const texto = buffer.toString("utf8");
      const corte = texto.split(/\r?\n/);
      if (desde > 0) corte.shift();
      return corte.slice(-Math.max(1, lineas)).join("\n");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

/** Dice si un PID sigue vivo y si su linea de comandos contiene `patron`. */
export function pidDe(archivo, patron) {
  try {
    const pid = Number(fs.readFileSync(archivo, "utf8").trim());
    if (!pid) return null;
    process.kill(pid, 0);
    if (patron) {
      const cmd = leerTexto(`/proc/${pid}/cmdline`).split("\0").join(" ");
      if (!cmd.includes(patron)) return null;
    }
    return pid;
  } catch {
    return null;
  }
}

/** Detecta un bloque de proxy antiguo en el perfil (solo informativo). */
export function leerBloqueProxy(texto) {
  const fuente = String(texto || "");
  const i = fuente.indexOf(MARCA_INI);
  const j = fuente.indexOf(MARCA_FIN);
  const presente = i >= 0 && j > i;
  const vars = {};
  if (presente) {
    const cuerpo = fuente.slice(i + MARCA_INI.length, j);
    for (const linea of cuerpo.split(/\r?\n/)) {
      const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!m) continue;
      vars[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return { presente, vars };
}

/* ------------------------------------------------------------------ */
/* Procesos del agente                                                 */
/* ------------------------------------------------------------------ */

/**
 * Busca procesos de OpenCode y mira si llevan proxy en el entorno.
 * Solo lee procesos del mismo usuario; no hace falta root.
 */
export function leerAgentes() {
  const pids = [];
  let usaProxy = false;
  let proxy = "";

  let entradas = [];
  try {
    entradas = fs.readdirSync("/proc");
  } catch {
    return { encontrado: false, pids, usaProxy, proxy };
  }

  for (const nombre of entradas) {
    if (!/^\d+$/.test(nombre)) continue;
    let args = [];
    try {
      args = fs
        .readFileSync(`/proc/${nombre}/cmdline`, "utf8")
        .split("\0")
        .filter(Boolean);
    } catch {
      continue;
    }
    if (args.length === 0) continue;

    // El binario de OpenCode puede lanzarse a traves del cargador glibc
    // (ld-linux ... /ruta/opencode serve), asi que se busca en todos los args.
    const esOpenCode = args.some((a) =>
      /(^|\/)opencode(?:\.exe)?$/i.test(String(a)),
    );
    if (!esOpenCode) continue;
    if (!args.includes("serve")) continue;

    pids.push(Number(nombre));
    try {
      const entorno = fs
        .readFileSync(`/proc/${nombre}/environ`, "utf8")
        .split("\0");
      for (const linea of entorno) {
        if (!/^(?:HTTPS?_PROXY|https?_proxy)=/.test(linea)) continue;
        const valor = linea.slice(linea.indexOf("=") + 1).trim();
        if (valor) {
          usaProxy = true;
          proxy = valor;
        }
      }
    } catch {}
  }

  return { encontrado: pids.length > 0, pids, usaProxy, proxy };
}

/* ------------------------------------------------------------------ */
/* Sondas de red                                                       */
/* ------------------------------------------------------------------ */

export function probarTcp(host, puerto, ms = 1800) {
  return new Promise((listo) => {
    const inicio = Date.now();
    const socket = net.connect({ host, port: puerto });
    let hecho = false;
    const terminar = (ok, error = "") => {
      if (hecho) return;
      hecho = true;
      socket.destroy();
      listo({ ok, error, ms: Date.now() - inicio });
    };
    const t = setTimeout(() => terminar(false, "tiempo agotado"), ms);
    socket.once("connect", () => {
      clearTimeout(t);
      terminar(true);
    });
    socket.once("error", (e) => {
      clearTimeout(t);
      terminar(false, e.code || e.message);
    });
  });
}

export function pedirJson(url, ms = 1500) {
  return new Promise((listo) => {
    let hecho = false;
    const fin = (valor) => {
      if (hecho) return;
      hecho = true;
      listo(valor);
    };
    let peticion;
    try {
      peticion = http.get(url, { timeout: ms }, (respuesta) => {
        let datos = "";
        respuesta.setEncoding("utf8");
        respuesta.on("data", (trozo) => (datos += trozo));
        respuesta.on("end", () => {
          try {
            fin(JSON.parse(datos));
          } catch {
            fin(null);
          }
        });
      });
      peticion.on("timeout", () => {
        peticion.destroy();
        fin(null);
      });
      peticion.on("error", () => fin(null));
    } catch {
      fin(null);
    }
  });
}

/** Abre un CONNECT a traves del relay, igual que hace OpenCode. */
export function probarPorRelay(host, puerto, ms = 7000) {
  return new Promise((listo) => {
    const inicio = Date.now();
    let hecho = false;
    const fin = (valor) => {
      if (hecho) return;
      hecho = true;
      listo({ ...valor, ms: Date.now() - inicio });
    };
    const peticion = http.request({
      host: RELAY.host,
      port: RELAY.puerto,
      method: "CONNECT",
      path: `${host}:${puerto}`,
      timeout: ms,
    });
    peticion.on("connect", (respuesta, socket) => {
      socket.destroy();
      const codigo = Number(respuesta.statusCode) || 0;
      fin(
        codigo >= 200 && codigo < 300
          ? { ok: true, codigo }
          : { ok: false, codigo, error: `el relay respondio ${codigo}` },
      );
    });
    peticion.on("timeout", () => {
      peticion.destroy();
      fin({ ok: false, error: "tiempo agotado" });
    });
    peticion.on("error", (e) => fin({ ok: false, error: e.code || e.message }));
    peticion.end();
  });
}

function partirPc(texto) {
  try {
    const u = new URL(String(texto || ""));
    return { host: u.hostname, puerto: Number(u.port || 80) };
  } catch {
    return null;
  }
}

function basic(clave) {
  return `Basic ${Buffer.from(`antigem:${clave}`, "utf8").toString("base64")}`;
}

/** Comprueba el proxy del PC: TCP y, si responde, /__proxyinfo. */
export async function probarPc(cfg, ms = 2000) {
  const pc = partirPc(cfg && cfg.pc);
  if (!pc || !pc.host) return { configurado: false };

  const tcp = await probarTcp(pc.host, pc.puerto, ms);
  if (!tcp.ok) return { configurado: true, host: pc.host, puerto: pc.puerto, tcp };

  const info = await new Promise((listo) => {
    let hecho = false;
    const fin = (valor) => {
      if (hecho) return;
      hecho = true;
      listo(valor);
    };
    const cabeceras = {};
    if (cfg.clave) cabeceras["proxy-authorization"] = basic(String(cfg.clave));
    let peticion;
    try {
      peticion = http.get(
        {
          host: pc.host,
          port: pc.puerto,
          path: "/__proxyinfo",
          headers: cabeceras,
          timeout: ms,
        },
        (respuesta) => {
          let datos = "";
          respuesta.setEncoding("utf8");
          respuesta.on("data", (t) => (datos += t));
          respuesta.on("end", () => {
            try {
              fin({ codigo: respuesta.statusCode, datos: JSON.parse(datos) });
            } catch {
              fin({ codigo: respuesta.statusCode, datos: null });
            }
          });
        },
      );
      peticion.on("timeout", () => {
        peticion.destroy();
        fin(null);
      });
      peticion.on("error", () => fin(null));
    } catch {
      fin(null);
    }
  });

  return { configurado: true, host: pc.host, puerto: pc.puerto, tcp, info };
}

/* ------------------------------------------------------------------ */
/* Ultimo error del relay                                              */
/* ------------------------------------------------------------------ */

export function ultimoErrorRelay(texto, ahora = Date.now()) {
  const lineas = String(texto || "").trim().split(/\r?\n/).reverse();
  for (const linea of lineas) {
    const m = linea.match(/^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+(.*)$/);
    if (!m) continue;
    if (!/ERROR|no disponible|AUTOCORTE|rechazo/i.test(m[2])) continue;
    const cuando = Date.parse(m[1]);
    if (Number.isFinite(cuando) && ahora - cuando > 10 * 60 * 1000) return "";
    return `${m[1]} ${m[2]}`;
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* Veredicto (puro)                                                    */
/* ------------------------------------------------------------------ */

const PESO = { ok: 0, aviso: 1, error: 2 };

function apuntaAlRelay(valor) {
  return /(?:127\.0\.0\.1|localhost|\[::1\]):8899/.test(String(valor || ""));
}

export function analizar(d = {}) {
  const comprobaciones = [];
  const add = (id, titulo, estado, detalle, accion = "") =>
    comprobaciones.push({ id, titulo, estado, detalle, accion });

  const relay = d.relay && d.relay.ok ? d.relay : null;
  const relayVivo = Boolean(relay);
  const configRelay = d.configRelay || null;
  const perfil = d.perfil || { presente: false, vars: {} };
  const entorno = d.entorno || {};
  const agente = d.agente || { encontrado: false };

  const proxyEntorno =
    entorno.https || entorno.http || entorno.HTTPS_PROXY || entorno.HTTP_PROXY || "";
  const entornoActivo = Boolean(proxyEntorno);
  const entornoAlRelay = apuntaAlRelay(proxyEntorno);

  // 1. Conector
  if (d.conector && d.conector.conector) {
    add(
      "conector",
      "Conector web para el PC · puerto",
      "ok",
      `Responde en el puerto ${d.conector.puerto || d.puerto || "?"} y OpenCode ${
        d.conector.opencode ? "esta activo" : "todavia no aparece"
      }.`,
      d.conector.opencode
        ? ""
        : "Abre OpenCode dentro de AntiGem para que el PC pueda usarlo.",
    );
  } else {
    add(
      "conector",
      "Conector web para el PC",
      "aviso",
      "No responde ahora mismo. Si ya lo cerraste, es normal; si deberia estar abierto, arrancalo con iniciar.sh.",
      "bash iniciar.sh",
    );
  }

  // 2. Procesos del conector
  const supervisor = d.supervisor || null;
  const servidor = d.servidor || null;
  if (supervisor || servidor) {
    add(
      "procesos",
      "Supervisor y servidor",
      "ok",
      [
        supervisor ? `supervisor PID ${supervisor}` : "sin supervisor",
        servidor ? `servidor PID ${servidor}` : "sin servidor",
      ].join(" · "),
    );
  } else {
    add(
      "procesos",
      "Supervisor y servidor",
      d.detenido ? "ok" : "aviso",
      d.detenido
        ? "Conector detenido a proposito (parada manual activa)."
        : "No se encontro el conector corriendo.",
      d.detenido ? "Ejecuta iniciar.sh para volver a levantarlo." : "bash iniciar.sh",
    );
  }

  // 3. Relay
  if (relayVivo) {
    const modo = relay.activo
      ? `por el proxy del PC (${relay.pc || "sin PC"})`
      : "directo (sin proxy del PC)";
    const extra = relay.autocorte
      ? ` Se desactivo solo el proxy del PC: ${relay.autocorte}.`
      : relay.manual
        ? ` Modo PC desactivado a mano: ${relay.manual}.`
        : "";
    add(
      "relay",
      "Relay de modelos · 127.0.0.1:8899",
      relay.autocorte ? "aviso" : "ok",
      `Responde; modo ${modo}.${extra}`,
      relay.autocorte
        ? "Revisa el PC o vuelve a activar «Modelos por la VPN del PC» con usar-vpn-pc.sh."
        : "",
    );
  } else if (configRelay && configRelay.activo) {
    add(
      "relay",
      "Relay de modelos · 127.0.0.1:8899",
      "error",
      "El modo VPN del PC esta activado en la configuracion, pero el relay no responde. Cualquier entorno que apunte a el se queda sin salida.",
      "Activa los modelos directos (quitar-vpn-pc.sh) y vuelve a arrancar el relay.",
    );
  } else {
    add(
      "relay",
      "Relay de modelos · 127.0.0.1:8899",
      "ok",
      "No se esta usando. Los modelos salen directo por la red del telefono.",
    );
  }

  // 4. Entorno del terminal que lanza OpenCode
  if (entornoActivo && entornoAlRelay) {
    if (relayVivo) {
      add(
        "entorno",
        "Proxy del terminal y del agente",
        "ok",
        `HTTP(S)_PROXY apunta al relay local (${proxyEntorno}).`,
      );
    } else {
      add(
        "entorno",
        "Proxy del terminal y del agente",
        "error",
        `HTTP(S)_PROXY apunta a ${proxyEntorno} y el relay esta caido: las peticiones fallaran con ECONNREFUSED.`,
        "Levanta el relay en directo con quitar-vpn-pc.sh o cierra esa terminal.",
      );
    }
  } else if (entornoActivo) {
    add(
      "entorno",
      "Proxy del terminal y del agente",
      "aviso",
      `HTTP(S)_PROXY apunta a ${proxyEntorno}, que no es el relay del conector.`,
      "Revisa de donde sale esa variable; el conector solo usa 127.0.0.1:8899.",
    );
  } else {
    add(
      "entorno",
      "Proxy del terminal y del agente",
      "ok",
      "Sin proxy en esta sesion: el telefono sale directo.",
    );
  }

  // 5. Proceso de OpenCode
  if (agente.encontrado) {
    if (agente.usaProxy && !relayVivo) {
      add(
        "agente",
        "Proceso de OpenCode",
        "error",
        `El agente (PID ${agente.pids.join(", ")}) lleva el proxy ${agente.proxy} y el relay no responde: se queda sin red hasta reiniciar AntiGem o levantar el relay.`,
        "Levanta el relay en directo; despues reinicia AntiGem si quieres que deje de usar el proxy.",
      );
    } else if (agente.usaProxy) {
      add(
        "agente",
        "Proceso de OpenCode",
        "ok",
        `Activo (PID ${agente.pids.join(", ")}) y usando el relay local (${agente.proxy}).`,
      );
    } else {
      add(
        "agente",
        "Proceso de OpenCode",
        "ok",
        `Activo (PID ${agente.pids.join(", ")}) sin proxy: sale directo.`,
      );
    }
  } else {
    add(
      "agente",
      "Proceso de OpenCode",
      "aviso",
      "No se encontro el proceso del agente. Si AntiGem esta abierto, puede tardar en arrancar.",
      "Abre o reinicia OpenCode dentro de AntiGem.",
    );
  }

  // 6. Perfil del shell (aqui no se toca, solo se avisa de restos antiguos)
  if (perfil.presente) {
    add(
      "perfil",
      "Perfil del shell · ~/.zprofile",
      "aviso",
      "Hay un bloque de proxy antiguo en ~/.zprofile. Esta version no lo crea ni lo modifica, pero ese bloque puede activar un proxy global al abrir terminales.",
      "Revisalo a mano y quita solo el bloque marcado si no lo quieres. Esta version no lo toca.",
    );
  } else {
    add(
      "perfil",
      "Perfil del shell · ~/.zprofile",
      "ok",
      "Sin bloques de proxy. Esta version no modifica el perfil (a proposito).",
    );
  }

  // 7. Salida directa del telefono
  if (d.directo) {
    if (d.directo.ok) {
      add(
        "directo",
        "Salida directa del telefono",
        "ok",
        `DNS y TCP a ${d.directo.host}:443 correctos (${d.directo.ms} ms).`,
      );
    } else {
      add(
        "directo",
        "Salida directa del telefono",
        "error",
        `No se pudo conectar a ${d.directo.host}:443 (${d.directo.error}).`,
        "Revisa la Wi-Fi o los datos moviles; sin salida directa el relay tampoco puede ir directo.",
      );
    }
  }

  // 8. Salida a traves del relay (la prueba que imita al agente)
  if (relayVivo && d.porRelay) {
    if (d.porRelay.ok) {
      add(
        "porRelay",
        "HTTPS a traves del relay",
        "ok",
        `CONNECT ${d.porRelay.host}:443 correcto en ${d.porRelay.ms} ms.`,
      );
    } else {
      add(
        "porRelay",
        "HTTPS a traves del relay",
        "error",
        `El relay no pudo abrir ${d.porRelay.host}:443 (${d.porRelay.error}). Esto es lo que ve el agente como «no tiene acceso a la URL».`,
        "Quita el modo PC para que el relay vaya directo; si sigue, revisa la red del telefono.",
      );
    }
  }

  // 9. Proxy del PC
  if (configRelay && configRelay.activo && configRelay.pc) {
    if (d.pc && d.pc.configurado && d.pc.tcp && d.pc.tcp.ok) {
      const salida = d.pc.info && d.pc.info.datos && d.pc.info.datos.salida;
      add(
        "pc",
        "Proxy del PC",
        "ok",
        `Responde en ${d.pc.host}:${d.pc.puerto}${salida ? `; salida ${salida}` : ""}.`,
      );
    } else {
      add(
        "pc",
        "Proxy del PC",
        "aviso",
        `El modo PC esta activo pero no responde ${
          d.pc ? `${d.pc.host}:${d.pc.puerto}` : configRelay.pc
        }. El relay espera 4 s y sale directo; si se repite, se desactiva solo.`,
        "Abre el proxy del PC o vuelve a los modelos directos.",
      );
    }
  } else {
    add(
      "pc",
      "Proxy del PC",
      "ok",
      "Modelos directos: no se usa el proxy del PC (no puede bloquear las peticiones).",
    );
  }

  // 10. Ultimo error del relay
  if (d.ultimoError) {
    add(
      "errores",
      "Ultimo error del relay",
      "aviso",
      d.ultimoError,
      "Mira los registros del relay en el panel.",
    );
  }

  const peor = comprobaciones.reduce(
    (max, c) => (PESO[c.estado] > PESO[max] ? c.estado : max),
    "ok",
  );
  const errores = comprobaciones.filter((c) => c.estado === "error");
  const avisos = comprobaciones.filter((c) => c.estado === "aviso");

  let resumen;
  if (peor === "error") {
    resumen =
      `Hay ${errores.length} problema${errores.length === 1 ? "" : "s"} que puede${errores.length === 1 ? "" : "n"} dejar al agente sin Internet. ` +
      "Empieza por los modelos directos o por el kill switch.";
  } else if (peor === "aviso") {
    resumen =
      `Todo funciona, con ${avisos.length} aviso${avisos.length === 1 ? "" : "s"}. ` +
      "Revisa los detalles si las peticiones van lentas o fallan a ratos.";
  } else {
    resumen =
      "Todo correcto: el conector responde, el agente puede salir y el proxy del PC no bloquea nada.";
  }

  return { estado: peor, resumen, comprobaciones };
}

/** Texto legible del informe para el terminal y las herramientas MCP. */
export function informeTexto(informe) {
  const icono = { ok: "[OK]   ", aviso: "[AVISO]", error: "[ERROR]" };
  const lineas = [
    "==============================================",
    "  AntiGem - Diagnostico del conector",
    "==============================================",
    "",
    `  Veredicto: ${String(informe.estado || "?").toUpperCase()}`,
    `  ${informe.resumen}`,
    "",
  ];
  for (const c of informe.comprobaciones || []) {
    lineas.push(`${icono[c.estado] || "[?]    "} ${c.titulo}`);
    lineas.push(`         ${c.detalle}`);
    if (c.accion) lineas.push(`         -> ${c.accion}`);
    lineas.push("");
  }
  lineas.push("==============================================");
  lineas.push("");
  return lineas.join("\n");
}

/* ------------------------------------------------------------------ */
/* Comprobacion completa                                               */
/* ------------------------------------------------------------------ */

export async function comprobarSistema(opciones = {}) {
  const dir = opciones.dir || RAIZ;
  const env = opciones.env || process.env;
  const perfilPath = opciones.perfil || path.join(env.HOME || "", ".zprofile");
  const config = leerJson(path.join(dir, "config.json")) || {};
  const configRelay = leerJson(path.join(dir, RELAY_CONFIG)) || {};
  const puerto = Number(config.puerto) || 4096;

  const [relay, conector, directo, pc] = await Promise.all([
    pedirJson(`http://${RELAY.host}:${RELAY.puerto}/__estado`, 1200),
    pedirJson(`http://127.0.0.1:${puerto}/__health`, 1200),
    (async () => {
      const host = "models.opencode.ai";
      let dnsOk = false;
      try {
        await dns.lookup(host);
        dnsOk = true;
      } catch {}
      const tcp = await probarTcp(host, 443, 2500);
      return {
        host,
        ok: dnsOk && tcp.ok,
        dns: dnsOk,
        error: dnsOk ? tcp.error : "DNS sin respuesta",
        ms: tcp.ms,
      };
    })(),
    probarPc(configRelay, 1800),
  ]);

  const porRelay =
    relay && relay.ok ? await probarPorRelay("models.opencode.ai", 443) : null;
  if (porRelay) porRelay.host = "models.opencode.ai";

  const perfilTexto = leerTexto(perfilPath);
  const supervisor = pidDe(path.join(dir, ".vigilante.pid"), "vigilar.sh");
  const servidor = pidDe(path.join(dir, "pc-conector.pid"), "server.mjs");
  const detenido = fs.existsSync(path.join(dir, ".detenido"));

  const informe = analizar({
    relay,
    conector,
    puerto,
    supervisor,
    servidor,
    detenido,
    entorno: {
      http: env.HTTP_PROXY || env.http_proxy || "",
      https: env.HTTPS_PROXY || env.https_proxy || "",
      noProxy: env.NO_PROXY || env.no_proxy || "",
    },
    configRelay,
    perfil: leerBloqueProxy(perfilTexto),
    agente: leerAgentes(),
    directo,
    porRelay,
    pc,
    ultimoError: ultimoErrorRelay(colaArchivo(path.join(dir, RELAY_LOG), 80)),
  });

  return {
    ...informe,
    cuando: new Date().toISOString(),
    datos: {
      relay,
      conector: conector ? { opencode: Boolean(conector.opencode) } : null,
      supervisor,
      servidor,
      detenido,
      entorno: {
        http: env.HTTP_PROXY || env.http_proxy || "",
        https: env.HTTPS_PROXY || env.https_proxy || "",
      },
      configRelay: {
        activo: Boolean(configRelay.activo),
        pc: String(configRelay.pc || ""),
        autocorte: configRelay.autocorte || "",
        manual: configRelay.manual || "",
      },
      pc,
      perfil: perfilPath,
    },
  };
}
