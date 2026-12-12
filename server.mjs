#!/usr/bin/env node
/**
 * AntiGem PC Connector v2
 *
 * Publica en la Wi-Fi el servidor web que OpenCode ya trae dentro de AntiGem,
 * para usarlo desde el navegador de un PC. Sin SSH, sin VS Code y sin instalar
 * nada en el PC.
 *
 * Principios de este conector:
 *   - Un solo proceso: este servidor. Nada de vigilantes duplicados.
 *   - Descubre solo el puerto y la clave de OpenCode (leyendo /proc).
 *   - Pide una clave propia una vez y guarda una cookie HttpOnly.
 *   - Reenvia HTTP normal, streaming (SSE) y WebSocket.
 *   - No toca OpenCode: solo lo publica en la red local.
 *   - Nada de proxy global ni cambios en el perfil del shell.
 *
 * Uso:
 *   node server.mjs                 (puerto de config.json, 4096 por defecto)
 *   node server.mjs --puerto 4097   (puerto alternativo, para probar)
 */

import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { comprobarSistema, colaArchivo, leerJson } from "./lib/diagnostico.mjs";
import { paginaPanel } from "./lib/panel.mjs";

export const VERSION = "2.0.0";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(DIR, "config.json");
const RELAY_CONFIG_PATH = path.join(DIR, "relay-modelos.json");
const RELAY_LOG_PATH = path.join(DIR, "relay-modelos.log");
const RELAY_PUERTO = 8899;

const BASH = fs.existsSync("/data/user/0/ai.antigem/files/usr/bin/bash")
  ? "/data/user/0/ai.antigem/files/usr/bin/bash"
  : "bash";

const REGISTROS = {
  conector: "pc-conector.log",
  relay: "relay-modelos.log",
  mcp: "mcp-conector.log",
};

const COOKIE_NAME = "antigem_pc2";
const COOKIE_DIAS = 30;
const COOKIE_SEMILLA = "sesion-lan-v2";

const PUERTO_DEFECTO = 4096;
const MAX_HTML = 8 * 1024 * 1024;
const INTENTOS_POR_MINUTO = 10;

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

function log(...partes) {
  console.log(`[${new Date().toISOString()}]`, ...partes);
}

// ---------------------------------------------------------------------------
// Configuracion (config.json junto a este archivo)
// ---------------------------------------------------------------------------

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function nuevaClave(largo = 8) {
  let salida = "";
  for (let i = 0; i < largo; i++) {
    salida += ALFABETO[crypto.randomInt(0, ALFABETO.length)];
  }
  return salida;
}

function leerConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    if (!cfg || typeof cfg !== "object") cfg = {};
  } catch (err) {
    if (err.code !== "ENOENT") {
      log("config.json no se pudo leer; se creara de nuevo.");
    }
  }

  let cambios = false;

  if (!Number.isInteger(cfg.puerto) || cfg.puerto < 1 || cfg.puerto > 65535) {
    cfg.puerto = PUERTO_DEFECTO;
    cambios = true;
  }

  const claveAntes = typeof cfg.clave === "string" ? cfg.clave : "";
  cfg.clave = claveAntes.trim().toUpperCase();
  if (cfg.clave.length < 4) {
    cfg.clave = nuevaClave();
    cambios = true;
  } else if (cfg.clave !== claveAntes) {
    cambios = true;
  }

  if (cambios) {
    try {
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", {
        mode: 0o600,
      });
    } catch (err) {
      log("No se pudo guardar config.json:", err.message);
    }
  }

  return cfg;
}

function puertoDeLinea(argv) {
  const i = argv.indexOf("--puerto");
  if (i >= 0 && /^\d+$/.test(argv[i + 1] || "")) return Number(argv[i + 1]);
  if (/^\d+$/.test(process.env.PUERTO_CONECTOR || "")) {
    return Number(process.env.PUERTO_CONECTOR);
  }
  return null;
}

const config = leerConfig();
const CLAVE = config.clave;
const PUERTO = puertoDeLinea(process.argv) ?? config.puerto;

// ---------------------------------------------------------------------------
// Cookie de sesion (HMAC de la clave: cambiarla cierra las sesiones)
// ---------------------------------------------------------------------------

const FIRMA = crypto
  .createHmac("sha256", CLAVE)
  .update(COOKIE_SEMILLA)
  .digest("hex");

function cookieValida(req) {
  const crudo = req.headers.cookie;
  if (!crudo) return false;
  for (const parte of crudo.split(";")) {
    const corte = parte.indexOf("=");
    if (corte < 0) continue;
    if (parte.slice(0, corte).trim() !== COOKIE_NAME) continue;
    const valor = parte.slice(corte + 1).trim();
    const a = Buffer.from(valor);
    const b = Buffer.from(FIRMA);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return false;
}

function cookieDeSesion() {
  return (
    `${COOKIE_NAME}=${FIRMA}; Path=/; Max-Age=${COOKIE_DIAS * 86400}; ` +
    "HttpOnly; SameSite=Lax"
  );
}

function cookieBorrada() {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

// ---------------------------------------------------------------------------
// Limite de intentos de clave
// ---------------------------------------------------------------------------

const intentos = new Map();

function puedeIntentar(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip);
  if (!e || ahora > e.hasta) {
    intentos.set(ip, { n: 0, hasta: ahora + 60_000 });
    return true;
  }
  return e.n < INTENTOS_POR_MINUTO;
}

function anotarFallo(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip) || { n: 0, hasta: ahora + 60_000 };
  e.n += 1;
  intentos.set(ip, e);
}

// ---------------------------------------------------------------------------
// Descubrir el OpenCode que AntiGem tiene corriendo
// ---------------------------------------------------------------------------

let cache = null;

function leerArchivo(ruta) {
  try {
    return fs.readFileSync(ruta, "utf8");
  } catch {
    return "";
  }
}

function esLocal(host) {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function leerObjetivo(pid) {
  const cmd = leerArchivo(`/proc/${pid}/cmdline`).split("\0").filter(Boolean);
  if (cmd.length === 0) return null;

  const ejecutable = cmd[0] || "";
  const esOpenCode =
    path.basename(ejecutable) === "opencode" ||
    cmd.some((x) => x === "opencode" || x.endsWith("/opencode"));
  if (!esOpenCode) return null;
  if (!cmd.includes("serve")) return null;

  let puerto = NaN;
  const iPuerto = cmd.indexOf("--port");
  if (iPuerto >= 0) puerto = Number(cmd[iPuerto + 1]);
  if (!Number.isInteger(puerto)) {
    const conIgual = cmd.find((x) => x.startsWith("--port="));
    if (conIgual) puerto = Number(conIgual.slice("--port=".length));
  }
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) return null;

  let host = "127.0.0.1";
  const iHost = cmd.indexOf("--hostname");
  if (iHost >= 0) host = cmd[iHost + 1] || host;
  if (!esLocal(host)) return null;

  const env = leerArchivo(`/proc/${pid}/environ`).split("\0");
  const linea = env.find((x) => x.startsWith("OPENCODE_SERVER_PASSWORD="));
  if (!linea) return null;
  const pass = linea.slice("OPENCODE_SERVER_PASSWORD=".length);
  if (!pass) return null;

  return { pid: Number(pid), puerto, pass, host };
}

/**
 * Devuelve el servidor de OpenCode activo mas probable, o null.
 * Se cachea 3 s para no recorrer /proc en cada peticion.
 */
function objetivoActual() {
  const ahora = Date.now();
  if (cache && ahora - cache.cuando < 3000) return cache.datos;

  let candidatos = [];
  try {
    const pids = fs
      .readdirSync("/proc")
      .filter((p) => /^\d+$/.test(p))
      .map(Number);
    for (const pid of pids) {
      const datos = leerObjetivo(pid);
      if (datos) candidatos.push(datos);
    }
  } catch (err) {
    log("No se pudo revisar /proc:", err.message);
  }

  // Si hay varios, el de PID mas bajo suele ser el que abrio AntiGem.
  candidatos.sort((a, b) => a.pid - b.pid);
  const datos = candidatos[0] || null;
  cache = { cuando: ahora, datos };
  return datos;
}

function olvidarObjetivo() {
  cache = null;
}

function credenciales(target) {
  return (
    "Basic " +
    Buffer.from(`opencode:${target.pass}`, "utf8").toString("base64")
  );
}

// ---------------------------------------------------------------------------
// Paginas propias (todo incrustado: no depende de internet)
// ---------------------------------------------------------------------------

const ESTILOS = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: radial-gradient(120% 90% at 50% 0%, #16233b 0%, #0b1220 55%, #070b13 100%);
    color: #e6edf7; padding: 24px;
  }
  .tarjeta {
    width: 100%; max-width: 440px; background: rgba(20, 30, 48, .92);
    border: 1px solid #2a3b57; border-radius: 20px; padding: 30px;
    box-shadow: 0 30px 70px rgba(0,0,0,.55);
  }
  .marca { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
  .punto {
    width: 11px; height: 11px; border-radius: 50%; background: #38bdf8;
    box-shadow: 0 0 0 5px rgba(56,189,248,.14);
  }
  .marca b { font-size: 18px; letter-spacing: -.02em; }
  h1 { margin: 0 0 8px; font-size: 25px; letter-spacing: -.02em; }
  p { margin: 0 0 16px; color: #9db0c9; line-height: 1.55; font-size: 15px; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 20px 0 8px; color: #c3d2e6; }
  input {
    width: 100%; padding: 14px 16px; font-size: 21px; letter-spacing: .2em;
    text-transform: uppercase; border-radius: 12px; border: 1px solid #3a5070;
    background: #0a1220; color: #f4f9ff; outline: none; font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  input:focus { border-color: #38bdf8; box-shadow: 0 0 0 3px rgba(56,189,248,.16); }
  button {
    width: 100%; margin-top: 18px; padding: 14px 16px; font-size: 16px;
    font-weight: 700; border: 0; border-radius: 12px; cursor: pointer;
    background: #38bdf8; color: #04121f;
  }
  button:hover { background: #5ccafa; }
  button:active { transform: translateY(1px); }
  .error {
    margin-top: 16px; padding: 12px 14px; border-radius: 10px; font-size: 14px;
    background: #3a1620; color: #ffb8c2; border: 1px solid #67242f;
  }
  .pie { margin: 22px 0 0; font-size: 12.5px; color: #6f8098; line-height: 1.55; }
  code {
    background: #0a1220; padding: 2px 6px; border-radius: 6px;
    color: #8fd3ff; font-size: .92em;
  }
  .nota {
    margin-top: 16px; padding: 12px 14px; border-radius: 10px; font-size: 13.5px;
    background: rgba(56,189,248,.08); border: 1px solid rgba(56,189,248,.22); color: #b9d9ee;
  }
`;

function pagina(titulo, contenido) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
<style>${ESTILOS}</style>
</head>
<body>
  <main class="tarjeta">
    <div class="marca"><span class="punto"></span><b>AntiGem</b></div>
    ${contenido}
    <p class="pie">AntiGem PC Connector · solo red local, sin internet.</p>
  </main>
</body>
</html>`;
}

function paginaLogin({ error = "", destino = "/", nota = "" } = {}) {
  return pagina(
    "Entrar · AntiGem",
    `<h1>Entrar a AntiGem</h1>
     <p>Escribe la clave del conector. La muestra el teléfono al iniciar
     (<code>bash estado.sh</code>).</p>
     <form method="post" action="/__login">
       <input type="hidden" name="destino" value="${escaparAtributo(destino)}">
       <label for="clave">Clave de acceso</label>
       <input id="clave" name="clave" autocomplete="off" autocapitalize="characters"
              spellcheck="false" autofocus required maxlength="32"
              placeholder="ABCD2345">
       <button type="submit">Conectar</button>
     </form>
     ${error ? `<div class="error">${error}</div>` : ""}
     ${nota ? `<div class="nota">${nota}</div>` : ""}`,
  );
}

function paginaError(titulo, detalle) {
  return pagina(
    titulo,
    `<h1>${titulo}</h1>
     <p>${detalle}</p>
     <p class="pie">Comprueba en el teléfono con <code>bash estado.sh</code>
     o reinicia con <code>bash detener.sh &amp;&amp; bash iniciar.sh</code>.</p>`,
  );
}

function escaparHtml(texto) {
  return String(texto)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escaparAtributo(texto) {
  return escaparHtml(texto).replace(/'/g, "&#39;");
}

function responderPagina(res, estado, html, extra = {}) {
  res.writeHead(estado, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    ...extra,
  });
  res.end(html);
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function leerCuerpo(req, limite = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let datos = "";
    let tam = 0;
    req.setEncoding("utf8");
    req.on("data", (trozo) => {
      tam += Buffer.byteLength(trozo);
      if (tam > limite) {
        reject(new Error("Cuerpo demasiado grande"));
        req.destroy();
        return;
      }
      datos += trozo;
    });
    req.on("end", () => resolve(datos));
    req.on("error", reject);
  });
}

function destinoSeguro(valor) {
  if (typeof valor !== "string" || !valor.startsWith("/")) return "/";
  if (valor.length > 2000) return "/";
  // Evita redirecciones a otro sitio: //host, /\host y caracteres de control.
  if (valor.startsWith("//") || valor.includes("\\")) return "/";
  if (/[\u0000-\u001f]/.test(valor)) return "/";
  if (valor.startsWith("/__")) return "/";
  return valor;
}

function claveCorrecta(candidata) {
  const a = Buffer.from(candidata);
  const b = Buffer.from(CLAVE);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function manejarLogin(req, res) {
  const ip = req.socket.remoteAddress || "?";
  if (!puedeIntentar(ip)) {
    responderPagina(
      res,
      429,
      paginaError(
        "Demasiados intentos",
        "Espera un minuto antes de volver a probar la clave.",
      ),
    );
    return;
  }

  let cuerpo = "";
  try {
    cuerpo = await leerCuerpo(req);
  } catch {
    responderPagina(res, 413, paginaError("Solicitud grande", "Inténtalo de nuevo."));
    return;
  }

  const params = new URLSearchParams(cuerpo);
  const clave = (params.get("clave") || "").trim().toUpperCase();
  const destino = destinoSeguro(params.get("destino"));

  if (!claveCorrecta(clave)) {
    anotarFallo(ip);
    responderPagina(
      res,
      401,
      paginaLogin({
        error: "La clave no es correcta. Revísala en el teléfono.",
        destino,
      }),
    );
    return;
  }

  intentos.delete(ip);
  res.writeHead(303, {
    "set-cookie": cookieDeSesion(),
    location: destino,
    "cache-control": "no-store",
  });
  res.end();
}

// ---------------------------------------------------------------------------
// Compatibilidad para http://IP (sin HTTPS): crypto.randomUUID
// ---------------------------------------------------------------------------

const COMPAT_JS = `(function () {
  var g = typeof globalThis !== "undefined" ? globalThis : self;
  var c = g.crypto || g.msCrypto;
  if (!c || typeof c.randomUUID === "function") return;
  function uuid() {
    var b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = "";
    for (var i = 0; i < 16; i++) h += (b[i] + 256).toString(16).slice(1);
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) +
      "-" + h.slice(16, 20) + "-" + h.slice(20);
  }
  try {
    Object.defineProperty(c, "randomUUID", { value: uuid, configurable: true });
  } catch (e) {
    try { c.randomUUID = uuid; } catch (e2) {}
  }
})();`;

function inyectarCompat(html) {
  const etiqueta = '<script src="/__compat.js?v=2"></script>';
  const apertura = html.search(/<head[^>]*>/i);
  if (apertura >= 0) {
    const fin = html.indexOf(">", apertura) + 1;
    return html.slice(0, fin) + etiqueta + html.slice(fin);
  }
  const cierre = html.search(/<\/head\s*>/i);
  if (cierre >= 0) return html.slice(0, cierre) + etiqueta + html.slice(cierre);
  return etiqueta + html;
}

// ---------------------------------------------------------------------------
// Proxy hacia OpenCode
// ---------------------------------------------------------------------------

const CABECERAS_DE_CLIENTE = new Set([
  "authorization",
  "cookie",
  "accept-encoding",
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
]);

function cabecerasHaciaOpenCode(req, target) {
  const salida = {};
  for (const [nombre, valor] of Object.entries(req.headers)) {
    if (CABECERAS_DE_CLIENTE.has(nombre.toLowerCase())) continue;
    salida[nombre] = valor;
  }

  salida.host = `${target.host}:${target.puerto}`;
  salida.authorization = credenciales(target);
  salida["accept-encoding"] = "identity";
  salida["x-forwarded-for"] = req.socket.remoteAddress || "";
  salida["x-forwarded-proto"] = "http";
  if (req.headers.host) salida["x-forwarded-host"] = req.headers.host;

  // Sin 304 en HTML: el navegador guardaria una copia sin nuestro polyfill.
  const quiereHtml =
    String(req.headers.accept || "").includes("text/html") ||
    req.headers["sec-fetch-dest"] === "document";
  if (quiereHtml) {
    delete salida["if-none-match"];
    delete salida["if-modified-since"];
  }

  return salida;
}

function responderHtml(respuesta, res) {
  const partes = [];
  let total = 0;
  let grande = false;

  const cabeceras = { ...respuesta.headers };
  delete cabeceras["content-encoding"];
  delete cabeceras["content-length"];
  delete cabeceras["etag"];
  delete cabeceras["last-modified"];
  cabeceras["cache-control"] = "no-store";
  cabeceras["x-content-type-options"] = "nosniff";

  respuesta.on("data", (trozo) => {
    if (grande) return;
    total += trozo.length;
    if (total > MAX_HTML) {
      grande = true;
      res.writeHead(respuesta.statusCode || 200, cabeceras);
      for (const parte of partes) res.write(parte);
      partes.length = 0;
      res.write(trozo);
      respuesta.pipe(res);
      return;
    }
    partes.push(trozo);
  });

  respuesta.on("end", () => {
    if (grande) return;
    const html = Buffer.concat(partes).toString("utf8");
    const salida = Buffer.from(inyectarCompat(html), "utf8");
    cabeceras["content-length"] = String(salida.length);
    res.writeHead(respuesta.statusCode || 200, cabeceras);
    res.end(salida);
  });

  respuesta.on("error", () => res.destroy());
}

function responderSimple(req, res, respuesta) {
  const tipo = String(respuesta.headers["content-type"] || "");
  const cabeceras = { ...respuesta.headers };

  if (tipo.includes("text/html") && req.method !== "HEAD") {
    responderHtml(respuesta, res);
    return;
  }

  if (tipo.includes("text/event-stream")) {
    cabeceras["cache-control"] = "no-store";
    cabeceras["x-accel-buffering"] = "no";
  }

  res.writeHead(respuesta.statusCode || 502, cabeceras);
  res.flushHeaders?.();
  respuesta.pipe(res);

  respuesta.on("error", () => res.destroy());
  res.on("close", () => {
    if (!res.writableEnded) respuesta.destroy();
  });
}

function responderSinOpenCode(res, detalle = "") {
  responderPagina(
    res,
    503,
    paginaError(
      "OpenCode no está disponible",
      `No se encontró el servidor de OpenCode dentro de AntiGem. ${escaparHtml(detalle)}<br><br>
       Abre OpenCode desde AntiGem, deja la app abierta y vuelve a cargar esta página.`,
    ),
  );
}

/**
 * Reenvia una peticion HTTP normal. Si la conexion con OpenCode falla en un
 * GET/HEAD, se redescubre el servidor y se reintenta una sola vez (AntiGem
 * puede reiniciar OpenCode en otro puerto).
 */
function reenviar(req, res, reintentar = true) {
  const target = objetivoActual();
  if (!target) {
    responderSinOpenCode(res);
    return;
  }

  const peticion = http.request(
    {
      host: "127.0.0.1",
      port: target.puerto,
      method: req.method,
      path: req.url,
      headers: cabecerasHaciaOpenCode(req, target),
    },
    (respuesta) => responderSimple(req, res, respuesta),
  );

  peticion.on("error", (err) => {
    olvidarObjetivo();
    const puedeReintentar =
      reintentar && (req.method === "GET" || req.method === "HEAD");
    if (puedeReintentar) {
      setTimeout(() => reenviar(req, res, false), 300);
      return;
    }
    if (!res.headersSent) {
      responderSinOpenCode(res, `(${err.code || err.message})`);
    } else {
      res.destroy();
    }
  });

  req.on("error", () => peticion.destroy());
  req.pipe(peticion);
}

/**
 * Reenvia un WebSocket: se conecta al OpenCode real y reescribe la peticion
 * de upgrade anadiendo su autenticacion.
 */
function reenviarWebSocket(req, socket, cabeza) {
  const target = objetivoActual();
  if (!target) {
    socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    return;
  }

  const destino = net.connect(target.puerto, "127.0.0.1", () => {
    let bruto = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (const [nombre, valor] of Object.entries(req.headers)) {
      const bajo = nombre.toLowerCase();
      if (bajo === "authorization" || bajo === "host") continue;
      const texto = Array.isArray(valor) ? valor.join(", ") : valor;
      bruto += `${nombre}: ${texto}\r\n`;
    }
    bruto += `host: ${target.host}:${target.puerto}\r\n`;
    bruto += `authorization: ${credenciales(target)}\r\n`;
    bruto += "\r\n";

    destino.write(bruto);
    if (cabeza && cabeza.length) destino.write(cabeza);
    socket.pipe(destino);
    destino.pipe(socket);
  });

  destino.on("error", () => socket.destroy());
  socket.on("error", () => destino.destroy());
  socket.on("close", () => destino.destroy());
}

// ---------------------------------------------------------------------------
// Red local
// ---------------------------------------------------------------------------

const CABECERAS_DE_RED = /^(wlan|eth|ap|rndis|usb)/i;
const REDES_VIRTUALES = /^(tun|tap|rmnet|dummy|p2p|ip6tnl|lo)/i;

function ipsLocales() {
  const todas = [];
  for (const [nombre, lista] of Object.entries(os.networkInterfaces())) {
    for (const iface of lista || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        todas.push({ nombre, ip: iface.address });
      }
    }
  }

  const principales = todas.filter((x) => CABECERAS_DE_RED.test(x.nombre));
  const utiles = principales.length
    ? principales
    : todas.filter((x) => !REDES_VIRTUALES.test(x.nombre));
  const base = utiles.length ? utiles : todas;

  const prioridad = (nombre) => {
    const m = nombre.match(CABECERAS_DE_RED);
    return m ? ["wlan", "eth", "ap", "rndis", "usb"].indexOf(m[1].toLowerCase()) : 9;
  };

  return base.sort(
    (a, b) =>
      prioridad(a.nombre) - prioridad(b.nombre) ||
      a.nombre.localeCompare(b.nombre) ||
      a.ip.localeCompare(b.ip),
  );
}

function ipsDeSalud() {
  const lista = [];
  for (const [nombre, ifaces] of Object.entries(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        const virtual = REDES_VIRTUALES.test(nombre);
        lista.push({ nombre, ip: iface.address, tipo: virtual ? "vpn" : "red" });
      }
    }
  }
  return lista.sort(
    (a, b) =>
      (a.tipo === b.tipo ? 0 : a.tipo === "red" ? -1 : 1) ||
      a.nombre.localeCompare(b.nombre),
  );
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

function responderSalud(res) {
  const target = objetivoActual();
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(
    JSON.stringify({
      conector: true,
      opencode: Boolean(target),
      version: 2,
      appVersion: VERSION,
      puerto: PUERTO,
      ips: ipsDeSalud(),
    }),
  );
}

// ---------------------------------------------------------------------------
// Panel, diagnostico y kill switch (API /__api/*)
// ---------------------------------------------------------------------------

function enviarJson(res, estado, datos) {
  res.writeHead(estado, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(datos));
}

function responderPanel(res) {
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
      "connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'",
  });
  res.end(paginaPanel({ version: VERSION, puerto: PUERTO }));
}

function pedirJsonRemoto(url, ms = 1500) {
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

function leerPid(archivo, patron) {
  try {
    const pid = Number(fs.readFileSync(archivo, "utf8").trim());
    if (!pid) return null;
    process.kill(pid, 0);
    if (patron) {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
      if (!cmd.includes(patron)) return null;
    }
    return pid;
  } catch {
    return null;
  }
}

function esperar(ms) {
  return new Promise((listo) => setTimeout(listo, ms));
}

function relayActual() {
  return pedirJsonRemoto(`http://127.0.0.1:${RELAY_PUERTO}/__estado`, 1200);
}

/**
 * Deja el relay en modo directo sin pararlo: el OpenCode actual puede tener
 * HTTPS_PROXY apuntando a el y quedaria sin salida si desaparece.
 */
function marcarRelayDirecto(motivo) {
  const actual = leerJson(RELAY_CONFIG_PATH);
  if (!actual) return { configurado: false };

  actual.activo = false;
  delete actual.autocorte;
  actual.manual = { cuando: new Date().toISOString(), motivo };
  try {
    fs.writeFileSync(
      RELAY_CONFIG_PATH + ".tmp",
      JSON.stringify(actual, null, 2) + "\n",
    );
    fs.renameSync(RELAY_CONFIG_PATH + ".tmp", RELAY_CONFIG_PATH);
    return { configurado: true };
  } catch (err) {
    log("No se pudo dejar el relay en directo:", err.message);
    return { configurado: false, error: err.message };
  }
}

async function asegurarRelayDirecto() {
  if (await relayActual()) return true;
  if (!fs.existsSync(RELAY_CONFIG_PATH)) return false;

  let salida = "ignore";
  try {
    salida = fs.openSync(RELAY_LOG_PATH, "a");
  } catch {
    salida = "ignore";
  }

  try {
    const hijo = spawn(process.execPath, [path.join(DIR, "relay-modelos.mjs")], {
      cwd: DIR,
      detached: true,
      stdio: ["ignore", salida, salida],
    });
    hijo.unref();
  } catch (err) {
    log("No se pudo arrancar el relay:", err.message);
    return false;
  } finally {
    if (typeof salida === "number") {
      try {
        fs.closeSync(salida);
      } catch {}
    }
  }

  for (let i = 0; i < 20; i++) {
    await esperar(150);
    if (await relayActual()) return true;
  }
  return false;
}

async function estadoResumen() {
  const target = objetivoActual();
  const relay = await relayActual();
  const rc = leerJson(RELAY_CONFIG_PATH) || {};

  return {
    ok: true,
    conector: {
      conector: true,
      opencode: Boolean(target),
      puerto: PUERTO,
      version: 2,
      appVersion: VERSION,
      ips: ipsDeSalud(),
    },
    relay,
    relayConfig: {
      activo: Boolean(rc.activo),
      pc: String(rc.pc || ""),
      autocorte:
        rc.autocorte && typeof rc.autocorte === "object" ? rc.autocorte : "",
      manual: rc.manual && typeof rc.manual === "object" ? rc.manual : "",
    },
    supervisor: leerPid(path.join(DIR, ".vigilante.pid"), "vigilar.sh"),
    servidor: leerPid(path.join(DIR, "pc-conector.pid"), "server.mjs"),
    detenido: fs.existsSync(path.join(DIR, ".detenido")),
    puerto: PUERTO,
    version: VERSION,
  };
}

async function manejarApi(req, res, url) {
  const ruta = url.pathname;
  const metodo = req.method || "GET";

  try {
    if (ruta === "/__api/estado" && (metodo === "GET" || metodo === "HEAD")) {
      enviarJson(res, 200, await estadoResumen());
      return;
    }

    if (ruta === "/__api/diagnostico" && (metodo === "GET" || metodo === "HEAD")) {
      const informe = await comprobarSistema({ dir: DIR });
      enviarJson(res, 200, { ok: true, ...informe });
      return;
    }

    if (ruta === "/__api/logs" && (metodo === "GET" || metodo === "HEAD")) {
      const nombre = String(url.searchParams.get("nombre") || "conector");
      const lineas = Math.min(
        800,
        Math.max(20, Number(url.searchParams.get("lineas")) || 200),
      );

      if (nombre === "todo") {
        const partes = [];
        for (const [clave, archivo] of Object.entries(REGISTROS)) {
          partes.push(`===== ${clave} (${archivo}) =====`);
          partes.push(
            colaArchivo(path.join(DIR, archivo), Math.min(lineas, 200)) || "(vacio)",
          );
        }
        enviarJson(res, 200, { ok: true, nombre, texto: partes.join("\n") });
        return;
      }

      const archivo = REGISTROS[nombre];
      if (!archivo) {
        enviarJson(res, 400, { ok: false, error: "Registro desconocido" });
        return;
      }

      enviarJson(res, 200, {
        ok: true,
        nombre,
        lineas,
        texto: colaArchivo(path.join(DIR, archivo), lineas),
      });
      return;
    }

    // El boton "Modelos directos": deja el relay sin depender del PC y se
    // asegura de que siga escuchando (si no, el agente se queda sin salida).
    if (ruta === "/__api/directo" && metodo === "POST") {
      const proxy = marcarRelayDirecto("panel: modelos directos");
      const relay = await asegurarRelayDirecto();
      enviarJson(res, 200, {
        ok: true,
        proxy,
        relay,
        mensaje: relay
          ? "Modelos en directo: el relay sigue escuchando y ya no depende del PC."
          : "Modo directo guardado, pero el relay no respondio. Usa el kill switch desde el terminal.",
      });
      return;
    }

    // Kill switch: corta el conector, deja los modelos en directo y mantiene
    // el relay vivo para no dejar sin Internet al OpenCode actual.
    if (ruta === "/__api/killswitch" && metodo === "POST") {
      const proxy = marcarRelayDirecto("kill switch desde el panel");
      const relay = await asegurarRelayDirecto();
      enviarJson(res, 200, {
        ok: true,
        proxy,
        relay,
        detenido: true,
        mensaje:
          "Kill switch activado: conector detenido, modelos en directo y " +
          "~/.zprofile sin tocar. " +
          (relay
            ? "El relay sigue vivo para que este AntiGem no pierda la conexion."
            : "El relay no respondio; revisa relay-modelos.log."),
      });

      // Se responde primero y se para despues, para que el navegador reciba
      // el mensaje aunque el conector desaparezca.
      setTimeout(() => {
        try {
          const hijo = spawn(BASH, [path.join(DIR, "detener.sh")], {
            cwd: DIR,
            detached: true,
            stdio: "ignore",
          });
          hijo.unref();
        } catch (err) {
          log("No se pudo ejecutar detener.sh:", err.message);
        }
      }, 1200);
      return;
    }

    enviarJson(res, 404, { ok: false, error: "Ruta de API desconocida" });
  } catch (err) {
    log("Error en la API:", err.message);
    if (!res.headersSent) {
      enviarJson(res, 500, { ok: false, error: err.message });
    } else {
      res.destroy();
    }
  }
}

const servidor = http.createServer(async (req, res) => {
  let url;
  let ruta;
  try {
    url = new URL(req.url || "/", "http://localhost");
    ruta = url.pathname;
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    res.end("Solicitud invalida");
    return;
  }

  // Sin clave: salud (para el lanzador del PC) y el polyfill.
  if (ruta === "/__health") {
    responderSalud(res);
    return;
  }

  if (ruta === "/__compat.js") {
    res.writeHead(200, {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
    });
    res.end(COMPAT_JS);
    return;
  }

  if (ruta === "/__login") {
    if (req.method === "POST") {
      await manejarLogin(req, res);
    } else {
      res.writeHead(303, { location: "/" });
      res.end();
    }
    return;
  }

  if (ruta === "/__logout" || ruta === "/__salir") {
    res.writeHead(303, {
      "set-cookie": cookieBorrada(),
      location: "/",
      "cache-control": "no-store",
    });
    res.end();
    return;
  }

  if (!cookieValida(req)) {
    const quiereHtml =
      req.method === "GET" ||
      req.method === "HEAD" ||
      String(req.headers.accept || "").includes("text/html");
    if (quiereHtml) {
      const destino = req.url && req.url !== "/" ? req.url : "/";
      const nota = objetivoActual()
        ? ""
        : "OpenCode no está activo ahora mismo. Puedes entrar igual y se conectará cuando lo abras.";
      responderPagina(res, 401, paginaLogin({ destino, nota }));
    } else {
      res.writeHead(401, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: "Clave requerida" }));
    }
    return;
  }

  // Panel y API propia: se sirven aqui, nunca se reenvian a OpenCode.
  if (ruta === "/__panel" || ruta === "/__panel/") {
    responderPanel(res);
    return;
  }

  if (ruta.startsWith("/__api/")) {
    await manejarApi(req, res, url);
    return;
  }

  reenviar(req, res);
});

servidor.on("upgrade", (req, socket, cabeza) => {
  if (!cookieValida(req)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    return;
  }
  reenviarWebSocket(req, socket, cabeza);
});

servidor.on("clientError", (err, socket) => {
  if (err.code === "ECONNRESET" || !socket.writable) return;
  socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

servidor.on("error", async (err) => {
  if (err.code === "EADDRINUSE") {
    // Puede ser este mismo conector ya corriendo: no entrar en bucle.
    const yaEsConector = await new Promise((resolve) => {
      const prueba = http.get(
        `http://127.0.0.1:${PUERTO}/__health`,
        { timeout: 1500 },
        (r) => {
          let datos = "";
          r.setEncoding("utf8");
          r.on("data", (t) => (datos += t));
          r.on("end", () => {
            try {
              resolve(JSON.parse(datos).conector === true);
            } catch {
              resolve(false);
            }
          });
        },
      );
      prueba.on("error", () => resolve(false));
      prueba.on("timeout", () => {
        prueba.destroy();
        resolve(false);
      });
    });

    if (yaEsConector) {
      log(`El puerto ${PUERTO} ya lo usa un conector activo. No se inicia otro.`);
      process.exit(0);
    }

    log(`El puerto ${PUERTO} esta ocupado por otro programa.`);
    log('Cambia "puerto" en config.json o cierra el otro programa.');
    process.exit(1);
  }

  log("Error del conector:", err.message);
  process.exit(1);
});

servidor.listen(PUERTO, "0.0.0.0", () => {
  const ips = ipsLocales();
  log("");
  log("==============================================");
  log(`  AntiGem PC Connector v${VERSION}`);
  log("==============================================");
  log("");
  if (ips.length === 0) {
    log("  No hay Wi-Fi activa. Conecta el telefono a la red del PC.");
  } else {
    for (const { nombre, ip } of ips) {
      log(`  PC:    http://${ip}:${PUERTO}   (${nombre})`);
    }
  }
  log("");
  log(`  Clave: ${CLAVE}`);
  log("");
  log("  Deja AntiGem abierto. Apagar: bash detener.sh");
  log("==============================================");
  log("");

  // Comprobacion temprana: si OpenCode no aparece, avisar (no es un error).
  setTimeout(() => {
    if (!objetivoActual()) {
      log("Aviso: OpenCode no esta corriendo todavia. En cuanto lo abras, el conector lo usara.");
    } else {
      const t = objetivoActual();
      log(`OpenCode detectado en 127.0.0.1:${t.puerto} (PID ${t.pid}).`);
    }
  }, 800);
});

for (const senal of ["SIGINT", "SIGTERM"]) {
  process.on(senal, () => {
    log("Conector detenido.");
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
